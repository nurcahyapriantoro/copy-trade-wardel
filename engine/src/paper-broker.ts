import type { MarginType, PortfolioSnapshot, Position, Side } from '../../shared/types.ts';
import type {
  BrokerConnectionResult,
  IBroker,
  InstrumentInfo,
  OrderExecutionResult,
  PlaceOrderParams,
} from './broker.ts';
import type { Store } from './db.ts';
import { floorToStep, roundToStep } from './risk-sizer.ts';

const TAKER_FEE_RATE = 0.00055; // 0.055% Bybit standard VIP0 taker fee

function inferTickSize(price: number): number {
  if (!Number.isFinite(price) || price <= 0) return 0.01;
  if (price >= 1000) return 0.01;
  if (price >= 10) return 0.01;
  if (price >= 1) return 0.001;
  if (price >= 0.01) return 0.00001;
  return 0.000001;
}

function inferQtyStep(price: number): number {
  if (!Number.isFinite(price) || price <= 0) return 0.01;
  if (price >= 10000) return 0.001;
  if (price >= 100) return 0.01;
  if (price >= 1) return 0.1;
  return 1;
}

function calcLiquidationPrice(entry: number, leverage: number, side: Side, mmr = 0.005): number {
  const lev = Math.max(1, leverage);
  if (side === 'LONG') {
    return Math.max(0, entry * (1 - 1 / lev + mmr));
  }
  return entry * (1 + 1 / lev - mmr);
}

export class PaperBroker implements IBroker {
  readonly mode = 'PAPER' as const;
  private store: Store;
  private startingBalance: number;
  private markPrices = new Map<string, number>();
  private instruments = new Map<string, InstrumentInfo>();
  private pendingLevMargin = new Map<string, { leverage: number; marginType: MarginType }>();

  constructor(store: Store, startingBalance: number) {
    this.store = store;
    this.startingBalance = startingBalance;
    this.store.getPaperAccount(startingBalance);
  }

  setStartingBalance(startingBalance: number): void {
    this.startingBalance = startingBalance;
    this.store.getPaperAccount(startingBalance);
  }

  updateMarketPricesFromMaster(master: PortfolioSnapshot): void {
    for (const pos of master.positions ?? []) {
      if (Number.isFinite(pos.markPrice) && pos.markPrice > 0) {
        this.markPrices.set(pos.symbol, pos.markPrice);
        if (!this.instruments.has(pos.symbol)) {
          this.instruments.set(pos.symbol, {
            symbol: pos.symbol,
            tickSize: inferTickSize(pos.markPrice),
            qtyStep: inferQtyStep(pos.markPrice),
            minOrderQty: inferQtyStep(pos.markPrice),
            maxOrderQty: 1_000_000,
            minNotionalValue: 5,
            maxLeverage: Math.max(25, pos.leverage || 10),
            maintenanceMarginRate: 0.005,
          });
        }
      }
    }
    this.evaluateMarkTriggers();
  }

  updateTickerPrice(symbol: string, price: number): void {
    if (Number.isFinite(price) && price > 0) {
      this.markPrices.set(symbol, price);
      this.evaluateMarkTriggers();
    }
  }

  private evaluateMarkTriggers(): void {
    const positions = this.store.getPaperPositions();
    for (const pos of positions) {
      const mark = this.markPrices.get(pos.symbol) ?? pos.markPrice;
      let triggerReason: 'TP' | 'SL' | null = null;
      let fillPrice = mark;

      if (pos.takeProfit != null) {
        const hitTp = pos.side === 'LONG' ? mark >= pos.takeProfit : mark <= pos.takeProfit;
        if (hitTp) {
          triggerReason = 'TP';
          fillPrice = pos.takeProfit;
        }
      }
      if (!triggerReason && pos.stopLoss != null) {
        const hitSl = pos.side === 'LONG' ? mark <= pos.stopLoss : mark >= pos.stopLoss;
        if (hitSl) {
          triggerReason = 'SL';
          fillPrice = pos.stopLoss;
        }
      }

      if (triggerReason) {
        this.closePaperPositionInternal(pos, pos.size, fillPrice);
      } else if (mark !== pos.markPrice) {
        this.store.upsertPaperPosition({
          ...pos,
          markPrice: mark,
          notional: pos.size * mark,
          unrealizedProfit: (pos.side === 'LONG' ? 1 : -1) * pos.size * (mark - pos.entryPrice),
        });
      }
    }
  }

  async testConnection(): Promise<BrokerConnectionResult> {
    const bal = await this.getUsdtFuturesBalance();
    return {
      ok: true,
      message: 'Paper Trading Simulator aktif dan terhubung dengan harga mark realtime',
      accountType: 'PAPER',
      positionMode: 'ONE_WAY',
      usdtEquity: bal.marginBalance,
    };
  }

  async getInstrumentInfo(symbol: string): Promise<InstrumentInfo> {
    const cached = this.instruments.get(symbol);
    if (cached) return cached;
    const mark = this.markPrices.get(symbol) ?? 100;
    const info: InstrumentInfo = {
      symbol,
      tickSize: inferTickSize(mark),
      qtyStep: inferQtyStep(mark),
      minOrderQty: inferQtyStep(mark),
      maxOrderQty: 1_000_000,
      minNotionalValue: 5,
      maxLeverage: 50,
      maintenanceMarginRate: 0.005,
    };
    this.instruments.set(symbol, info);
    return info;
  }

  async getMarketPrice(symbol: string): Promise<number | null> {
    return this.markPrices.get(symbol) ?? null;
  }

  async getOpenPositions(): Promise<Position[]> {
    return this.store.getPaperPositions();
  }

  async getUsdtFuturesBalance(): Promise<{
    marginBalance: number;
    availableBalance: number;
    totalWalletBalance: number;
  }> {
    const acc = this.store.getPaperAccount(this.startingBalance);
    const positions = this.store.getPaperPositions();
    const totalUpnl = positions.reduce((sum, p) => sum + p.unrealizedProfit, 0);
    const totalInitialMargin = positions.reduce((sum, p) => sum + p.initialMargin, 0);
    const marginBalance = Math.max(0, acc.walletBalance + totalUpnl);
    const availableBalance = Math.max(0, marginBalance - totalInitialMargin);
    return {
      marginBalance,
      availableBalance,
      totalWalletBalance: acc.walletBalance,
    };
  }

  async getPortfolioSnapshot(usdIdr: number | null): Promise<PortfolioSnapshot> {
    const positions = await this.getOpenPositions();
    const bal = await this.getUsdtFuturesBalance();
    const totalUpnl = positions.reduce((s, p) => s + p.unrealizedProfit, 0);
    const maintenanceMargin = positions.reduce((s, p) => s + p.notional * 0.005, 0);

    return {
      fetchedAt: Date.now(),
      usdIdr,
      wallet: {
        totalEquity: bal.marginBalance,
        usdtUsd: 1,
        totalWalletBalance: bal.totalWalletBalance,
        marginBalance: bal.marginBalance,
        maintenanceMargin,
        availableBalance: bal.availableBalance,
        coins: [
          {
            asset: 'USDT',
            walletBalance: bal.totalWalletBalance,
            equity: bal.marginBalance,
            locked: Math.max(0, bal.marginBalance - bal.availableBalance),
            priceUsd: 1,
            valueUsd: bal.marginBalance,
            liveSymbol: null,
          },
        ],
      },
      positions,
      errors: {},
    };
  }

  async ensureLeverageAndMargin(symbol: string, leverage: number, marginType: MarginType): Promise<void> {
    this.pendingLevMargin.set(symbol, { leverage, marginType });
    const existing = this.store.getPaperPositions().find((p) => p.symbol === symbol);
    if (existing) {
      this.store.upsertPaperPosition({
        ...existing,
        leverage,
        marginType,
        initialMargin: (existing.size * existing.entryPrice) / leverage,
        liquidationPrice: calcLiquidationPrice(existing.entryPrice, leverage, existing.side),
      });
    }
  }

  async placeOrder(params: PlaceOrderParams): Promise<OrderExecutionResult> {
    const inst = await this.getInstrumentInfo(params.symbol);
    const mark = this.markPrices.get(params.symbol) ?? params.price;
    if (!mark || !Number.isFinite(mark)) {
      throw new Error(`PaperBroker: harga market untuk ${params.symbol} belum tersedia`);
    }

    const fillPrice = roundToStep(
      params.orderType === 'Limit' && params.price ? params.price : mark,
      inst.tickSize
    );
    const qty = floorToStep(params.qty, inst.qtyStep);
    const positions = this.store.getPaperPositions();
    const existing = positions.find((p) => p.symbol === params.symbol && p.side === params.side);

    if (params.reduceOnly) {
      if (!existing) {
        return {
          orderId: `paper-noop-${Date.now()}`,
          executedQty: 0,
          avgPrice: fillPrice,
          status: 'FILLED',
        };
      }
      const closeQty = Math.min(qty, existing.size);
      this.closePaperPositionInternal(existing, closeQty, fillPrice);
      return {
        orderId: `paper-close-${Date.now()}`,
        executedQty: closeQty,
        avgPrice: fillPrice,
        status: 'FILLED',
      };
    }

    const levMargin = this.pendingLevMargin.get(params.symbol) ?? {
      leverage: existing?.leverage ?? 10,
      marginType: existing?.marginType ?? ('CROSS' as MarginType),
    };

    const fee = qty * fillPrice * TAKER_FEE_RATE;
    const acc = this.store.getPaperAccount(this.startingBalance);
    this.store.savePaperAccount(acc.walletBalance - fee, acc.realizedPnlTotal - fee);

    if (existing) {
      const newSize = floorToStep(existing.size + qty, inst.qtyStep);
      const newEntry =
        (existing.entryPrice * existing.size + fillPrice * qty) / (existing.size + qty);
      const newMargin = (newSize * newEntry) / levMargin.leverage;
      this.store.upsertPaperPosition({
        ...existing,
        size: newSize,
        entryPrice: newEntry,
        markPrice: mark,
        notional: newSize * mark,
        initialMargin: newMargin,
        realizedPnl: existing.realizedPnl - fee,
        leverage: levMargin.leverage,
        marginType: levMargin.marginType,
        liquidationPrice: calcLiquidationPrice(newEntry, levMargin.leverage, params.side),
        takeProfit: params.takeProfit ?? existing.takeProfit,
        stopLoss: params.stopLoss ?? existing.stopLoss,
      });
    } else {
      const initialMargin = (qty * fillPrice) / levMargin.leverage;
      this.store.upsertPaperPosition({
        symbol: params.symbol,
        side: params.side,
        size: qty,
        entryPrice: fillPrice,
        markPrice: mark,
        unrealizedProfit: (params.side === 'LONG' ? 1 : -1) * qty * (mark - fillPrice),
        realizedPnl: -fee,
        initialMargin,
        notional: qty * mark,
        leverage: levMargin.leverage,
        marginType: levMargin.marginType,
        liquidationPrice: calcLiquidationPrice(fillPrice, levMargin.leverage, params.side),
        settleCoin: 'USDT',
        openedAt: Date.now(),
        takeProfit: params.takeProfit ?? null,
        stopLoss: params.stopLoss ?? null,
      });
    }

    return {
      orderId: `paper-open-${Date.now()}`,
      executedQty: qty,
      avgPrice: fillPrice,
      status: 'FILLED',
    };
  }

  private closePaperPositionInternal(existing: Position, closeQty: number, fillPrice: number): void {
    const dir = existing.side === 'LONG' ? 1 : -1;
    const grossPnl = dir * closeQty * (fillPrice - existing.entryPrice);
    const fee = closeQty * fillPrice * TAKER_FEE_RATE;
    const netDelta = grossPnl - fee;

    const acc = this.store.getPaperAccount(this.startingBalance);
    this.store.savePaperAccount(acc.walletBalance + netDelta, acc.realizedPnlTotal + netDelta);

    const remaining = existing.size - closeQty;
    if (remaining <= 1e-9) {
      this.store.deletePaperPosition(existing.symbol, existing.side);
    } else {
      const newMargin = (remaining * existing.entryPrice) / existing.leverage;
      this.store.upsertPaperPosition({
        ...existing,
        size: remaining,
        initialMargin: newMargin,
        notional: remaining * existing.markPrice,
        realizedPnl: existing.realizedPnl - fee,
      });
    }
  }

  async setTradingStop(
    symbol: string,
    side: 'LONG' | 'SHORT',
    takeProfit: number | null,
    stopLoss: number | null
  ): Promise<void> {
    const pos = this.store.getPaperPositions().find((p) => p.symbol === symbol && p.side === side);
    if (!pos) return;
    this.store.upsertPaperPosition({
      ...pos,
      takeProfit,
      stopLoss,
    });
  }
}
