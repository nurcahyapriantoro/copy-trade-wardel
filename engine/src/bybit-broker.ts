import crypto from 'node:crypto';
import { fetch as undiciFetch, type Dispatcher } from 'undici';
import type { MarginType, PortfolioSnapshot, Position, Side } from '../../shared/types.ts';
import type {
  BrokerConnectionResult,
  IBroker,
  InstrumentInfo,
  OrderExecutionResult,
  PlaceOrderParams,
} from './broker.ts';
import { createDispatcher } from './env.ts';
import { floorToStep, roundToStep } from './risk-sizer.ts';

interface BybitResponse<T> {
  retCode: number;
  retMsg: string;
  result: T;
  time: number;
}

interface BybitCoinRow {
  coin: string;
  walletBalance?: string;
  equity?: string;
  locked?: string;
  usdValue?: string;
  totalPositionIM?: string;
  totalOrderIM?: string;
  borrowAmount?: string;
  availableToWithdraw?: string;
}

interface BybitWalletAccount {
  totalEquity?: string;
  totalWalletBalance?: string;
  totalMarginBalance?: string;
  totalMaintenanceMargin?: string;
  totalAvailableBalance?: string;
  coin?: BybitCoinRow[];
}

export function extractUsdtOnlyBalances(acc?: BybitWalletAccount): {
  marginBalance: number;
  availableBalance: number;
  totalWalletBalance: number;
} {
  const usdt = acc?.coin?.find((c) => c.coin === 'USDT');
  const usdtWalletBalance = Number(usdt?.walletBalance || 0);
  const usdtEquity = Number(usdt?.equity || usdtWalletBalance || 0);
  const usdtPositionIM = Number(usdt?.totalPositionIM || 0);
  const usdtOrderIM = Number(usdt?.totalOrderIM || 0);
  const usdtLocked = Number(usdt?.locked || 0);
  const usdtBorrow = Number(usdt?.borrowAmount || 0);

  // Strictly use remaining USDT only (never borrow or count BTC/altcoin collateral)
  const usdtComputedFree = Math.max(
    0,
    usdtEquity - usdtPositionIM - usdtOrderIM - usdtLocked - usdtBorrow
  );

  let availableBalance = usdtComputedFree;
  if (usdt?.availableToWithdraw !== undefined && usdt.availableToWithdraw !== '') {
    const classicAvail = Number(usdt.availableToWithdraw);
    if (Number.isFinite(classicAvail)) {
      availableBalance = Math.min(availableBalance, Math.max(0, classicAvail));
    }
  }
  if (acc?.totalAvailableBalance !== undefined && acc.totalAvailableBalance !== '') {
    const acctAvail = Number(acc.totalAvailableBalance);
    if (Number.isFinite(acctAvail)) {
      availableBalance = Math.min(availableBalance, Math.max(0, acctAvail));
    }
  }

  return {
    marginBalance: Math.max(0, usdtEquity),
    availableBalance,
    totalWalletBalance: Math.max(0, usdtWalletBalance),
  };
}

export class BybitBroker implements IBroker {
  readonly mode = 'LIVE' as const;
  private apiKey: string;
  private apiSecret: string;
  private baseUrl: string;
  private dispatcher?: Dispatcher;
  private instrumentCache = new Map<string, { fetchedAt: number; info: InstrumentInfo }>();
  private cachedPositionMode: 'ONE_WAY' | 'HEDGE' | null = null;
  private cachedAccountType: 'UTA' | 'CLASSIC' | null = null;
  private cachedWalletType: 'UNIFIED' | 'CONTRACT' = 'UNIFIED';

  constructor(opts: {
    apiKey: string;
    apiSecret: string;
    baseUrl: string;
    httpsProxy?: string;
  }) {
    this.apiKey = opts.apiKey;
    this.apiSecret = opts.apiSecret;
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.dispatcher = createDispatcher(opts.httpsProxy);
  }

  hasCredentials(): boolean {
    return Boolean(this.apiKey && this.apiSecret);
  }

  updateConfig(opts: {
    apiKey: string;
    apiSecret: string;
    baseUrl: string;
    httpsProxy?: string;
  }): void {
    this.apiKey = opts.apiKey;
    this.apiSecret = opts.apiSecret;
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.dispatcher = createDispatcher(opts.httpsProxy);
    this.cachedPositionMode = null;
    this.cachedAccountType = null;
    this.instrumentCache.clear();
  }

  private async request<T>(
    method: 'GET' | 'POST',
    endpoint: string,
    params: Record<string, string | number | boolean | undefined> = {},
    signed = true,
    allowCodes: number[] = []
  ): Promise<BybitResponse<T>> {
    const cleanParams: Record<string, string | number | boolean> = {};
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined) cleanParams[k] = v;
    }

    let url = `${this.baseUrl}${endpoint}`;
    let payloadStr = '';
    let bodyStr: string | undefined;

    if (method === 'GET') {
      const qs = new URLSearchParams(
        Object.entries(cleanParams).map(([k, v]) => [k, String(v)])
      ).toString();
      if (qs) url += `?${qs}`;
      payloadStr = qs;
    } else {
      bodyStr = JSON.stringify(cleanParams);
      payloadStr = bodyStr;
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };

    if (signed) {
      if (!this.hasCredentials()) {
        throw new Error('Bybit API Key / Secret belum dikonfigurasi');
      }
      const timestamp = String(Date.now());
      const recvWindow = '5000';
      const signPayload = `${timestamp}${this.apiKey}${recvWindow}${payloadStr}`;
      const sign = crypto.createHmac('sha256', this.apiSecret).update(signPayload).digest('hex');
      headers['X-BAPI-API-KEY'] = this.apiKey;
      headers['X-BAPI-TIMESTAMP'] = timestamp;
      headers['X-BAPI-RECV-WINDOW'] = recvWindow;
      headers['X-BAPI-SIGN'] = sign;
    }

    const res = await undiciFetch(url, {
      method,
      headers,
      body: bodyStr,
      dispatcher: this.dispatcher,
      signal: AbortSignal.timeout(10_000),
    });

    const json = (await res.json()) as BybitResponse<T>;
    if (json.retCode !== 0 && !allowCodes.includes(json.retCode)) {
      throw new Error(`Bybit API [${endpoint}] (${json.retCode}): ${json.retMsg}`);
    }
    return json;
  }

  async testConnection(): Promise<BrokerConnectionResult> {
    if (!this.hasCredentials()) {
      return { ok: false, message: 'Bybit API Key belum diisi' };
    }
    try {
      const infoRes = await this.request<{ unifiedMarginStatus?: number }>(
        'GET',
        '/v5/account/info',
        {},
        true
      );
      const status = Number(infoRes.result?.unifiedMarginStatus ?? 1);
      const isUta = status >= 3;
      this.cachedAccountType = isUta ? 'UTA' : 'CLASSIC';
      this.cachedWalletType = isUta ? 'UNIFIED' : 'CONTRACT';

      const bal = await this.getUsdtFuturesBalance();
      const posRes = await this.request<{ list?: Array<{ positionIdx: number }> }>(
        'GET',
        '/v5/position/list',
        { category: 'linear', settleCoin: 'USDT' },
        true
      );
      const firstIdx = posRes.result?.list?.[0]?.positionIdx ?? 0;
      this.cachedPositionMode = firstIdx === 0 ? 'ONE_WAY' : 'HEDGE';

      const permissions: string[] = [];
      try {
        const keyInfo = await this.request<{
          permissions?: Record<string, string[]>;
        }>('GET', '/v5/user/query-api', {}, true);
        for (const [group, list] of Object.entries(keyInfo.result?.permissions ?? {})) {
          if (Array.isArray(list) && list.length > 0) {
            permissions.push(`${group}:${list.join(',')}`);
          }
        }
      } catch {
        // optional endpoint
      }

      return {
        ok: true,
        message: `Terhubung ke Bybit (${this.cachedAccountType}, ${this.cachedPositionMode}) · USDT Tersisa: $${bal.availableBalance.toFixed(2)}`,
        accountType: this.cachedAccountType,
        positionMode: this.cachedPositionMode,
        usdtEquity: bal.marginBalance,
        usdtAvailable: bal.availableBalance,
        permissions,
      };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private async getPositionIdx(side: Side): Promise<0 | 1 | 2> {
    if (!this.cachedPositionMode) {
      const res = await this.request<{ list?: Array<{ positionIdx: number }> }>(
        'GET',
        '/v5/position/list',
        { category: 'linear', settleCoin: 'USDT' },
        true
      );
      const idx = res.result?.list?.[0]?.positionIdx ?? 0;
      this.cachedPositionMode = idx === 0 ? 'ONE_WAY' : 'HEDGE';
    }
    if (this.cachedPositionMode === 'ONE_WAY') return 0;
    return side === 'LONG' ? 1 : 2;
  }

  async getInstrumentInfo(symbol: string): Promise<InstrumentInfo> {
    const cached = this.instrumentCache.get(symbol);
    if (cached && Date.now() - cached.fetchedAt < 30 * 60_000) {
      return cached.info;
    }

    const res = await this.request<{
      list?: Array<{
        symbol: string;
        priceFilter?: { tickSize?: string };
        lotSizeFilter?: {
          qtyStep?: string;
          minOrderQty?: string;
          maxOrderQty?: string;
          minNotionalValue?: string;
        };
        leverageFilter?: { maxLeverage?: string };
      }>;
    }>('GET', '/v5/market/instruments-info', { category: 'linear', symbol }, false);

    const item = res.result?.list?.[0];
    if (!item) {
      throw new Error(`Instrumen ${symbol} tidak ditemukan di Bybit Linear`);
    }

    const info: InstrumentInfo = {
      symbol,
      tickSize: Number(item.priceFilter?.tickSize || 0.01),
      qtyStep: Number(item.lotSizeFilter?.qtyStep || 0.01),
      minOrderQty: Number(item.lotSizeFilter?.minOrderQty || 0.01),
      maxOrderQty: Number(item.lotSizeFilter?.maxOrderQty || 1_000_000),
      minNotionalValue: Number(item.lotSizeFilter?.minNotionalValue || 5),
      maxLeverage: Number(item.leverageFilter?.maxLeverage || 50),
      maintenanceMarginRate: 0.005,
    };
    this.instrumentCache.set(symbol, { fetchedAt: Date.now(), info });
    return info;
  }

  async getMarketPrice(symbol: string): Promise<number | null> {
    const res = await this.request<{ list?: Array<{ markPrice?: string; lastPrice?: string }> }>(
      'GET',
      '/v5/market/tickers',
      { category: 'linear', symbol },
      false
    );
    const t = res.result?.list?.[0];
    const p = Number(t?.markPrice || t?.lastPrice);
    return Number.isFinite(p) && p > 0 ? p : null;
  }

  async getUsdtFuturesBalance(): Promise<{
    marginBalance: number;
    availableBalance: number;
    totalWalletBalance: number;
  }> {
    const res = await this.request<{ list?: BybitWalletAccount[] }>(
      'GET',
      '/v5/account/wallet-balance',
      { accountType: this.cachedWalletType },
      true
    );

    const acc = res.result?.list?.[0];
    return extractUsdtOnlyBalances(acc);
  }

  async getPortfolioSnapshot(usdIdr: number | null): Promise<PortfolioSnapshot> {
    const [walletRes, positions] = await Promise.all([
      this.request<{ list?: BybitWalletAccount[] }>(
        'GET',
        '/v5/account/wallet-balance',
        { accountType: this.cachedWalletType },
        true
      ),
      this.getOpenPositions(),
    ]);

    const acc = walletRes.result?.list?.[0];
    const usdtOnly = extractUsdtOnlyBalances(acc);
    const coins = (acc?.coin ?? [])
      .map((c) => {
        const walletBalance = Number(c.walletBalance || 0);
        const equity = Number(c.equity || 0);
        const valueUsd = Number(c.usdValue || 0);
        const priceUsd = equity > 0 ? valueUsd / equity : c.coin === 'USDT' ? 1 : null;
        return {
          asset: c.coin,
          walletBalance,
          equity,
          locked: Number(c.locked || 0),
          priceUsd,
          valueUsd,
          liveSymbol: c.coin === 'USDT' || c.coin === 'USDC' ? null : `${c.coin}USDT`,
        };
      })
      .filter((c) => c.equity > 0 || c.walletBalance > 0);

    return {
      fetchedAt: Date.now(),
      usdIdr,
      wallet: {
        totalEquity: Number(acc?.totalEquity || 0),
        usdtUsd: 1,
        totalWalletBalance: usdtOnly.totalWalletBalance,
        marginBalance: usdtOnly.marginBalance,
        maintenanceMargin: Number(acc?.totalMaintenanceMargin || 0),
        availableBalance: usdtOnly.availableBalance,
        coins,
      },
      positions,
      errors: {},
    };
  }

  async getAnnouncements(limit = 50): Promise<
    Array<{
      title: string;
      description: string;
      url: string;
      publishTime: number;
      tags: string[];
      typeTitle: string;
    }>
  > {
    const res = await this.request<{
      list?: Array<{
        title?: string;
        description?: string;
        url?: string;
        publishTime?: number;
        tags?: string[];
        type?: { title?: string };
      }>;
    }>('GET', '/v5/announcements/index', { locale: 'en-US', limit }, false);

    return (res.result?.list ?? []).map((a) => ({
      title: String(a.title || ''),
      description: String(a.description || ''),
      url: String(a.url || 'https://www.bybit.com/en/announcement/'),
      publishTime: Number(a.publishTime || Date.now()),
      tags: Array.isArray(a.tags) ? a.tags : [],
      typeTitle: String(a.type?.title || 'Bybit'),
    }));
  }

  async getOpenPositions(): Promise<Position[]> {
    const res = await this.request<{
      list?: Array<{
        symbol: string;
        side: 'Buy' | 'Sell' | '';
        size: string;
        avgPrice: string;
        markPrice: string;
        unrealisedPnl: string;
        curRealisedPnl: string;
        positionIM: string;
        positionValue: string;
        leverage: string;
        tradeMode: number;
        liqPrice: string;
        createdTime: string;
        takeProfit: string;
        stopLoss: string;
      }>;
    }>('GET', '/v5/position/list', { category: 'linear', settleCoin: 'USDT' }, true);

    return (res.result?.list ?? [])
      .filter((p) => Number(p.size) > 0 && (p.side === 'Buy' || p.side === 'Sell'))
      .map((p) => ({
        symbol: p.symbol,
        side: p.side === 'Buy' ? ('LONG' as const) : ('SHORT' as const),
        size: Number(p.size),
        entryPrice: Number(p.avgPrice),
        markPrice: Number(p.markPrice),
        unrealizedProfit: Number(p.unrealisedPnl || 0),
        realizedPnl: Number(p.curRealisedPnl || 0),
        initialMargin: Number(p.positionIM || 0),
        notional: Number(p.positionValue || 0),
        leverage: Number(p.leverage || 1),
        marginType: p.tradeMode === 1 ? ('ISOLATED' as const) : ('CROSS' as const),
        liquidationPrice: Number(p.liqPrice || 0),
        settleCoin: 'USDT',
        openedAt: p.createdTime ? Number(p.createdTime) : null,
        takeProfit: Number(p.takeProfit) > 0 ? Number(p.takeProfit) : null,
        stopLoss: Number(p.stopLoss) > 0 ? Number(p.stopLoss) : null,
      }));
  }

  async ensureLeverageAndMargin(symbol: string, leverage: number, marginType: MarginType): Promise<void> {
    const levStr = String(leverage);
    // For UTA accounts, cross/isolated per-symbol switch only applies if classic/isolated supported; 110026 = already same
    if (this.cachedAccountType !== 'UTA') {
      await this.request(
        'POST',
        '/v5/position/switch-isolated',
        {
          category: 'linear',
          symbol,
          tradeMode: marginType === 'ISOLATED' ? 1 : 0,
          buyLeverage: levStr,
          sellLeverage: levStr,
        },
        true,
        [110026, 110043]
      );
    }

    await this.request(
      'POST',
      '/v5/position/set-leverage',
      {
        category: 'linear',
        symbol,
        buyLeverage: levStr,
        sellLeverage: levStr,
      },
      true,
      [110043]
    );
  }

  async placeOrder(params: PlaceOrderParams): Promise<OrderExecutionResult> {
    const inst = await this.getInstrumentInfo(params.symbol);
    const qty = floorToStep(params.qty, inst.qtyStep);
    const orderSide = params.reduceOnly
      ? params.side === 'LONG'
        ? 'Sell'
        : 'Buy'
      : params.side === 'LONG'
        ? 'Buy'
        : 'Sell';

    const positionIdx = await this.getPositionIdx(params.side);
    const body: Record<string, string | number | boolean | undefined> = {
      category: 'linear',
      symbol: params.symbol,
      side: orderSide,
      orderType: params.orderType,
      qty: String(qty),
      positionIdx,
      reduceOnly: params.reduceOnly ?? false,
      timeInForce: params.orderType === 'Limit' ? 'GTC' : 'IOC',
      orderLinkId: params.orderLinkId,
    };

    if (params.orderType === 'Limit' && params.price) {
      body.price = String(roundToStep(params.price, inst.tickSize));
    }
    if (!params.reduceOnly && params.takeProfit != null) {
      body.takeProfit = String(roundToStep(params.takeProfit, inst.tickSize));
      body.tpTriggerBy = 'MarkPrice';
    }
    if (!params.reduceOnly && params.stopLoss != null) {
      body.stopLoss = String(roundToStep(params.stopLoss, inst.tickSize));
      body.slTriggerBy = 'MarkPrice';
    }

    const res = await this.request<{ orderId: string }>('POST', '/v5/order/create', body, true);
    const orderId = res.result.orderId;

    // Fetch actual filled price for accurate reporting
    let avgPrice = params.price ?? (await this.getMarketPrice(params.symbol)) ?? 0;
    try {
      const hist = await this.request<{
        list?: Array<{ avgPrice?: string; cumExecQty?: string; orderStatus?: string }>;
      }>('GET', '/v5/order/realtime', { category: 'linear', symbol: params.symbol, orderId }, true);
      const ord = hist.result?.list?.[0];
      if (ord?.avgPrice && Number(ord.avgPrice) > 0) {
        avgPrice = Number(ord.avgPrice);
      }
    } catch {
      // fallback to market price
    }

    return {
      orderId,
      executedQty: qty,
      avgPrice,
      status: params.orderType === 'Market' ? 'FILLED' : 'PLACED',
    };
  }

  async setTradingStop(
    symbol: string,
    side: Side,
    takeProfit: number | null,
    stopLoss: number | null
  ): Promise<void> {
    const inst = await this.getInstrumentInfo(symbol);
    const positionIdx = await this.getPositionIdx(side);

    await this.request(
      'POST',
      '/v5/position/trading-stop',
      {
        category: 'linear',
        symbol,
        positionIdx,
        tpslMode: 'Full',
        takeProfit: takeProfit != null ? String(roundToStep(takeProfit, inst.tickSize)) : '0',
        stopLoss: stopLoss != null ? String(roundToStep(stopLoss, inst.tickSize)) : '0',
        tpTriggerBy: 'MarkPrice',
        slTriggerBy: 'MarkPrice',
      },
      true,
      [34040]
    );
  }
}
