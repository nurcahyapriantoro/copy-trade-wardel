import type {
  ComparisonRow,
  CopySettings,
  EngineHealth,
  EngineStateSnapshot,
  ExecutionAction,
  ExecutionLogEntry,
  MirroredPositionRecord,
  NewsSnapshot,
  PortfolioSnapshot,
  Position,
  Side,
} from '../../shared/types.ts';
import type { IBroker } from './broker.ts';
import type { BybitBroker } from './bybit-broker.ts';
import type { Store } from './db.ts';
import type { CoinNewsService } from './news-service.ts';
import type { PaperBroker } from './paper-broker.ts';
import {
  calculateOrderSizing,
  floorToStep,
  pricesMatch,
  resolveTargetTpSl,
} from './risk-sizer.ts';

function posKey(symbol: string, side: Side): string {
  return `${symbol}:${side}`;
}

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export class CopyEngine {
  private store: Store;
  private paperBroker: PaperBroker;
  private bybitBroker: BybitBroker;
  private newsService?: CoinNewsService;
  private settings: CopySettings;
  private health: EngineHealth;
  private masterSnapshot: PortfolioSnapshot | null = null;
  private userSnapshot: PortfolioSnapshot;
  private comparisonRows: ComparisonRow[] = [];
  private hasSeenInitialSnapshot = false;
  private listeners = new Set<(state: EngineStateSnapshot) => void>();
  private reconcileLock: Promise<void> | null = null;

  constructor(opts: {
    store: Store;
    paperBroker: PaperBroker;
    bybitBroker: BybitBroker;
    newsService?: CoinNewsService;
    initialSettings: CopySettings;
    bybitBaseUrl: string;
    bybitTestnet: boolean;
    hasProxy: boolean;
  }) {
    this.store = opts.store;
    this.paperBroker = opts.paperBroker;
    this.bybitBroker = opts.bybitBroker;
    this.newsService = opts.newsService;
    this.settings = opts.initialSettings;

    this.health = {
      watcherStatus: 'IDLE',
      watcherLastSuccessAt: null,
      watcherLastError: null,
      watcherLatencyMs: null,
      brokerStatus: this.settings.mode === 'PAPER' ? 'READY' : this.bybitBroker.hasCredentials() ? 'READY' : 'NO_KEY',
      brokerLastError: null,
      hasBybitCredentials: this.bybitBroker.hasCredentials(),
      bybitBaseUrl: opts.bybitBaseUrl,
      bybitTestnet: opts.bybitTestnet,
      hasProxy: opts.hasProxy,
      usdtOnlyMode: true,
      usdtAvailableBalance: null,
      usdtMarginBalance: null,
      apiPermissions: [],
      killSwitchTriggered: false,
      killSwitchReason: null,
      dailyStartEquity: null,
      dailyDrawdownPct: 0,
    };

    this.userSnapshot = {
      fetchedAt: Date.now(),
      usdIdr: null,
      wallet: null,
      positions: [],
      errors: {},
    };
  }

  subscribe(fn: (state: EngineStateSnapshot) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    const snap = this.getStateSnapshot();
    for (const fn of this.listeners) {
      try {
        fn(snap);
      } catch {
        // ignore listener errors
      }
    }
  }

  getSettings(): CopySettings {
    return this.settings;
  }

  getActiveBroker(): IBroker {
    return this.settings.mode === 'LIVE' ? this.bybitBroker : this.paperBroker;
  }

  getStateSnapshot(): EngineStateSnapshot {
    const emptyNews: NewsSnapshot = {
      lastFetchedAt: null,
      activeSymbols: [],
      statuses: [],
      items: [],
    };
    return {
      updatedAt: Date.now(),
      settings: this.settings,
      health: { ...this.health },
      userPortfolio: this.userSnapshot,
      masterPortfolio: this.masterSnapshot,
      comparisonRows: this.comparisonRows,
      recentLogs: this.store.getRecentLogs(60),
      news: this.newsService ? this.newsService.getSnapshot() : emptyNews,
    };
  }

  emitState(): void {
    this.emit();
  }

  setApiPermissions(permissions: string[]): void {
    this.health.apiPermissions = permissions;
    this.emit();
  }

  setWatcherStatus(status: EngineHealth['watcherStatus'], latencyMs?: number | null, error?: string | null): void {
    this.health.watcherStatus = status;
    if (status === 'CONNECTED') {
      this.health.watcherLastSuccessAt = Date.now();
      this.health.watcherLastError = null;
      if (latencyMs !== undefined) this.health.watcherLatencyMs = latencyMs;
    } else if (error !== undefined) {
      this.health.watcherLastError = error;
    }
    this.emit();
  }

  updateCredentialsMeta(opts: { bybitBaseUrl: string; bybitTestnet: boolean; hasProxy: boolean }): void {
    this.health.hasBybitCredentials = this.bybitBroker.hasCredentials();
    this.health.bybitBaseUrl = opts.bybitBaseUrl;
    this.health.bybitTestnet = opts.bybitTestnet;
    this.health.hasProxy = opts.hasProxy;
    this.health.brokerStatus =
      this.settings.mode === 'PAPER' ? 'READY' : this.bybitBroker.hasCredentials() ? 'READY' : 'NO_KEY';
    this.emit();
  }

  async updateSettings(patch: Partial<CopySettings>): Promise<CopySettings> {
    const prevMode = this.settings.mode;
    const prevPaperBal = this.settings.paperStartingBalance;
    this.settings = this.store.saveSettings({ ...this.settings, ...patch });
    this.paperBroker.setStartingBalance(this.settings.paperStartingBalance);

    if (this.settings.mode === 'LIVE' && !this.bybitBroker.hasCredentials()) {
      this.health.brokerStatus = 'NO_KEY';
    } else {
      this.health.brokerStatus = 'READY';
      this.health.brokerLastError = null;
    }

    if (patch.enabled === true && this.health.killSwitchTriggered) {
      this.health.killSwitchTriggered = false;
      this.health.killSwitchReason = null;
    }

    if (prevMode !== this.settings.mode) {
      this.log('STARTUP_SYNC', '-', '-', 'OK', `Mode trading diganti ke ${this.settings.mode}`);
    } else if (prevPaperBal !== this.settings.paperStartingBalance && this.settings.mode === 'PAPER') {
      this.log('STARTUP_SYNC', '-', '-', 'OK', `Saldo target Paper diupdate ke $${this.settings.paperStartingBalance}`);
    }

    await this.refreshUserSnapshot();
    this.emit();
    return this.settings;
  }

  async resetPaperAccount(): Promise<void> {
    this.store.resetPaperAccount(this.settings.paperStartingBalance);
    this.log('STARTUP_SYNC', '-', '-', 'OK', `Akun Paper di-reset ke $${this.settings.paperStartingBalance} USDT`);
    if (this.masterSnapshot) {
      await this.reconcile(this.masterSnapshot);
    } else {
      await this.refreshUserSnapshot();
      this.emit();
    }
  }

  private log(
    action: ExecutionAction,
    symbol: string,
    side: Side | '-',
    status: ExecutionLogEntry['status'],
    message: string,
    latencyMs: number | null = null,
    details?: Record<string, unknown>
  ): void {
    this.store.appendLog({
      timestamp: Date.now(),
      mode: this.settings.mode,
      action,
      symbol,
      side,
      status,
      message,
      latencyMs,
      details,
    });
  }

  async refreshUserSnapshot(): Promise<void> {
    const usdIdr = this.masterSnapshot?.usdIdr ?? this.userSnapshot.usdIdr;
    if (this.settings.mode === 'LIVE' && !this.bybitBroker.hasCredentials()) {
      this.health.brokerStatus = 'NO_KEY';
      this.userSnapshot = {
        fetchedAt: Date.now(),
        usdIdr,
        wallet: null,
        positions: [],
        errors: {
          wallet: 'Bybit API Key belum diisi. Klik "Bybit API Key" di header untuk menghubungkan akun Anda.',
        },
      };
      this.buildComparisonRows();
      return;
    }

    try {
      this.userSnapshot =
        this.settings.mode === 'LIVE'
          ? await this.bybitBroker.getPortfolioSnapshot(usdIdr)
          : await this.paperBroker.getPortfolioSnapshot(usdIdr);
      this.health.brokerStatus = 'READY';
      this.health.brokerLastError = null;
      this.health.usdtAvailableBalance = this.userSnapshot.wallet?.availableBalance ?? null;
      this.health.usdtMarginBalance = this.userSnapshot.wallet?.marginBalance ?? null;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.health.brokerStatus = 'ERROR';
      this.health.brokerLastError = msg;
      this.userSnapshot = {
        ...this.userSnapshot,
        fetchedAt: Date.now(),
        usdIdr,
        errors: { wallet: msg, positions: msg },
      };
    }
    this.buildComparisonRows();
  }

  async reconcile(master: PortfolioSnapshot): Promise<void> {
    if (this.reconcileLock) {
      await this.reconcileLock;
    }
    this.reconcileLock = this.reconcileInternal(master);
    try {
      await this.reconcileLock;
    } finally {
      this.reconcileLock = null;
    }
  }

  private async reconcileInternal(master: PortfolioSnapshot): Promise<void> {
    this.masterSnapshot = master;

    if (this.newsService) {
      const activeSyms = [
        ...(master.positions ?? []).map((p) => p.symbol),
        ...(this.userSnapshot.positions ?? []).map((p) => p.symbol),
      ];
      this.newsService.setActiveSymbols(activeSyms);
    }

    if (this.settings.mode === 'PAPER') {
      this.paperBroker.updateMarketPricesFromMaster(master);
    }

    await this.refreshUserSnapshot();

    if (this.settings.mode === 'LIVE' && !this.bybitBroker.hasCredentials()) {
      this.hasSeenInitialSnapshot = true;
      this.emit();
      return;
    }

    if (this.health.brokerStatus === 'ERROR') {
      this.emit();
      return;
    }

    // Daily Drawdown Check
    const currentMarginBal = this.userSnapshot.wallet?.marginBalance ?? 0;
    if (currentMarginBal > 0) {
      const startEq = this.store.getOrSetDailyStartEquity(todayKey(), this.settings.mode, currentMarginBal);
      this.health.dailyStartEquity = startEq;
      const ddPct = startEq > 0 ? Math.max(0, ((startEq - currentMarginBal) / startEq) * 100) : 0;
      this.health.dailyDrawdownPct = ddPct;
      if (this.settings.enabled && ddPct >= this.settings.dailyMaxDrawdownPct && !this.health.killSwitchTriggered) {
        this.health.killSwitchTriggered = true;
        this.health.killSwitchReason = `Drawdown harian (${ddPct.toFixed(2)}%) mencapai batas ${this.settings.dailyMaxDrawdownPct}%`;
        this.settings = this.store.saveSettings({ ...this.settings, enabled: false });
        this.log('EMERGENCY_STOP', '-', '-', 'FAILED', this.health.killSwitchReason);
      }
    }

    const masterPositions = master.positions ?? [];
    const ourPositions = this.userSnapshot.positions ?? [];
    const masterMap = new Map(masterPositions.map((p) => [posKey(p.symbol, p.side), p]));
    const ourMap = new Map(ourPositions.map((p) => [posKey(p.symbol, p.side), p]));
    const mirrorMap = new Map(
      this.store.getMirroredPositions(this.settings.mode).map((m) => [m.key, m])
    );

    const broker = this.getActiveBroker();
    const isStartupTick = !this.hasSeenInitialSnapshot;
    const masterMarginBal = master.wallet?.marginBalance ?? 0;

    // 1. Evaluate master positions (Open / Modify TP-SL / Scale-in / Partial Close)
    for (const masterPos of masterPositions) {
      const key = posKey(masterPos.symbol, masterPos.side);
      const ourPos = ourMap.get(key);
      const prevMirror = mirrorMap.get(key);

      if (!ourPos) {
        if (!this.settings.enabled) continue;

        if (isStartupTick && !this.settings.syncExistingOnStart) {
          this.saveMirrorRecord(masterPos, null, 'SKIPPED_RISK_CAP', 'Posisi sudah terbuka sebelum bot dijalankan');
          continue;
        }

        // Prevent re-opening if we already closed this exact master trade (e.g. SL/TP hit on our side)
        if (
          prevMirror &&
          prevMirror.status === 'CLOSED' &&
          Math.abs(prevMirror.masterEntryPrice - masterPos.entryPrice) <= 1e-9 &&
          Math.abs(prevMirror.masterSize - masterPos.size) <= 1e-9
        ) {
          continue;
        }

        const actionLabel: ExecutionAction = isStartupTick ? 'STARTUP_SYNC' : 'OPEN';
        await this.executeOpenForMaster(masterPos, masterMarginBal, actionLabel, prevMirror?.status);
        continue;
      }

      // Position exists on both sides -> check exact TP/SL match continuously
      if (this.settings.enabled) {
        await this.reconcileTpSl(broker, masterPos, ourPos);
      }

      // Check scale-in or partial-close vs last known master size
      if (this.settings.enabled && prevMirror && prevMirror.status === 'SYNCED' && prevMirror.masterSize > 0) {
        const sizeChangeRatio = (masterPos.size - prevMirror.masterSize) / prevMirror.masterSize;
        if (sizeChangeRatio >= 0.02) {
          await this.executeScaleIn(broker, masterPos, ourPos, sizeChangeRatio, masterMarginBal);
        } else if (sizeChangeRatio <= -0.02) {
          await this.executePartialClose(broker, masterPos, ourPos, Math.abs(sizeChangeRatio));
        } else {
          // Keep mirror tracking updated
          this.saveMirrorRecord(masterPos, ourPos, 'SYNCED', null);
        }
      } else {
        this.saveMirrorRecord(masterPos, ourPos, 'SYNCED', null);
      }
    }

    // 2. Close positions on our side that Wardell has completely closed
    if (this.settings.enabled) {
      for (const ourPos of ourPositions) {
        const key = posKey(ourPos.symbol, ourPos.side);
        if (!masterMap.has(key)) {
          const prevMirror = mirrorMap.get(key);
          if (prevMirror && prevMirror.status === 'SYNCED') {
            await this.executeFullClose(broker, ourPos, 'Master menutup posisi sepenuhnya');
          }
        }
      }
    }

    // Clean up stale non-open mirror records if master closed them
    for (const rec of mirrorMap.values()) {
      if (!masterMap.has(rec.key) && !ourMap.has(rec.key) && rec.status !== 'CLOSED') {
        this.store.upsertMirroredPosition({
          ...rec,
          status: 'CLOSED',
          updatedAt: Date.now(),
        });
      }
    }

    this.hasSeenInitialSnapshot = true;
    await this.refreshUserSnapshot();
    this.emit();
  }

  private async executeOpenForMaster(
    masterPos: Position,
    masterMarginBal: number,
    action: ExecutionAction,
    prevStatus?: MirroredPositionRecord['status'],
    ignoreDeviationGuard = false
  ): Promise<void> {
    const t0 = Date.now();
    const broker = this.getActiveBroker();
    try {
      const [inst, bal, currentPositions, livePrice] = await Promise.all([
        broker.getInstrumentInfo(masterPos.symbol),
        broker.getUsdtFuturesBalance(),
        broker.getOpenPositions(),
        broker.getMarketPrice(masterPos.symbol),
      ]);

      const currentMarketPrice = livePrice ?? masterPos.markPrice;
      const usedMargin = currentPositions.reduce((s, p) => s + p.initialMargin, 0);

      const decision = calculateOrderSizing({
        master: masterPos,
        masterMarginBalance: masterMarginBal,
        userMarginBalance: bal.marginBalance,
        userAvailableBalance: bal.availableBalance,
        userCurrentUsedMargin: usedMargin,
        currentMarketPrice,
        instrument: inst,
        settings: this.settings,
        ignoreDeviationGuard,
      });

      if (!decision.allowed) {
        this.saveMirrorRecord(masterPos, null, decision.status, decision.reason);
        // Avoid spamming logs every 2.5s if it was already skipped for the same reason
        if (prevStatus !== decision.status) {
          this.log('SKIP', masterPos.symbol, masterPos.side, 'SKIPPED', decision.reason, Date.now() - t0);
        }
        return;
      }

      await broker.ensureLeverageAndMargin(masterPos.symbol, decision.leverage, decision.marginType);

      const orderType = this.settings.entryMode === 'EXACT_LIMIT' ? 'Limit' : 'Market';
      const orderLinkId = `cw-${masterPos.symbol}-${masterPos.side}-${Date.now()}`.slice(0, 36);
      const res = await broker.placeOrder({
        symbol: masterPos.symbol,
        side: masterPos.side,
        orderType,
        qty: decision.qty,
        price: orderType === 'Limit' ? decision.execPrice : undefined,
        takeProfit: decision.takeProfit,
        stopLoss: decision.stopLoss,
        orderLinkId,
      });

      // Double-ensure exact TP & SL via trading-stop endpoint for 100% parity
      if (res.status === 'FILLED' && (decision.takeProfit != null || decision.stopLoss != null)) {
        await broker.setTradingStop(masterPos.symbol, masterPos.side, decision.takeProfit, decision.stopLoss);
      }

      const freshPositions = await broker.getOpenPositions();
      const openedPos = freshPositions.find((p) => p.symbol === masterPos.symbol && p.side === masterPos.side) ?? null;

      this.saveMirrorRecord(
        masterPos,
        openedPos ?? {
          ...masterPos,
          size: res.executedQty,
          entryPrice: res.avgPrice,
          initialMargin: decision.targetMarginUsdt,
          leverage: decision.leverage,
          marginType: decision.marginType,
          takeProfit: decision.takeProfit,
          stopLoss: decision.stopLoss,
        },
        res.status === 'PLACED' ? 'PENDING_LIMIT' : 'SYNCED',
        null
      );

      this.log(
        action,
        masterPos.symbol,
        masterPos.side,
        'OK',
        `${orderType} ${res.executedQty} @ ${res.avgPrice} (${decision.leverage}x ${decision.marginType}, Margin ~$${decision.targetMarginUsdt.toFixed(2)}, TP: ${decision.takeProfit ?? '-'}, SL: ${decision.stopLoss ?? '-'})${decision.usedMinQtyFallback ? ' [Min-Order Fallback]' : ''}`,
        Date.now() - t0,
        {
          orderId: res.orderId,
          qty: res.executedQty,
          avgPrice: res.avgPrice,
          masterEntry: masterPos.entryPrice,
          takeProfit: decision.takeProfit,
          stopLoss: decision.stopLoss,
        }
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.saveMirrorRecord(masterPos, null, 'ERROR', msg);
      this.log(action, masterPos.symbol, masterPos.side, 'FAILED', msg, Date.now() - t0);
    }
  }

  private async reconcileTpSl(broker: IBroker, masterPos: Position, ourPos: Position): Promise<void> {
    const t0 = Date.now();
    try {
      const inst = await broker.getInstrumentInfo(masterPos.symbol);
      const { takeProfit, stopLoss } = resolveTargetTpSl(masterPos, ourPos.entryPrice, inst, this.settings);

      const tpDiff = !pricesMatch(ourPos.takeProfit, takeProfit, inst.tickSize);
      const slDiff = !pricesMatch(ourPos.stopLoss, stopLoss, inst.tickSize);

      if (tpDiff || slDiff) {
        await broker.setTradingStop(masterPos.symbol, masterPos.side, takeProfit, stopLoss);
        this.log(
          'MODIFY_TPSL',
          masterPos.symbol,
          masterPos.side,
          'OK',
          `Sinkron TP/SL exact: TP ${ourPos.takeProfit ?? '-'} → ${takeProfit ?? '-'} | SL ${ourPos.stopLoss ?? '-'} → ${stopLoss ?? '-'}`,
          Date.now() - t0
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.log('MODIFY_TPSL', masterPos.symbol, masterPos.side, 'FAILED', msg, Date.now() - t0);
    }
  }

  private async executeScaleIn(
    broker: IBroker,
    masterPos: Position,
    ourPos: Position,
    increaseRatio: number,
    masterMarginBal: number
  ): Promise<void> {
    const t0 = Date.now();
    try {
      const [inst, bal, currentPositions, livePrice] = await Promise.all([
        broker.getInstrumentInfo(masterPos.symbol),
        broker.getUsdtFuturesBalance(),
        broker.getOpenPositions(),
        broker.getMarketPrice(masterPos.symbol),
      ]);
      const marketPrice = livePrice ?? masterPos.markPrice;
      const usedMargin = currentPositions.reduce((s, p) => s + p.initialMargin, 0);

      // Respect max total & per-trade margin caps
      const totalRoom = Math.max(0, bal.marginBalance * (this.settings.maxTotalMarginUsagePct / 100) - usedMargin);
      const perTradeRoom = Math.max(
        0,
        bal.marginBalance * (this.settings.maxMarginPerTradePct / 100) - ourPos.initialMargin
      );
      const maxAddMargin = Math.min(totalRoom, perTradeRoom, bal.availableBalance * 0.95);
      const desiredAddQty = floorToStep(ourPos.size * increaseRatio, inst.qtyStep);
      const maxAddQty = floorToStep((maxAddMargin * ourPos.leverage) / marketPrice, inst.qtyStep);
      const addQty = Math.min(desiredAddQty, maxAddQty);

      if (addQty < inst.minOrderQty || addQty * marketPrice < inst.minNotionalValue) {
        this.saveMirrorRecord(masterPos, ourPos, 'SYNCED', null);
        return;
      }

      const { takeProfit, stopLoss } = resolveTargetTpSl(masterPos, marketPrice, inst, this.settings);
      const res = await broker.placeOrder({
        symbol: masterPos.symbol,
        side: masterPos.side,
        orderType: 'Market',
        qty: addQty,
        takeProfit,
        stopLoss,
      });

      this.saveMirrorRecord(masterPos, { ...ourPos, size: ourPos.size + res.executedQty }, 'SYNCED', null);
      this.log(
        'SCALE_IN',
        masterPos.symbol,
        masterPos.side,
        'OK',
        `Scale-in +${res.executedQty} @ ${res.avgPrice} (mengikuti penambahan size master ${(increaseRatio * 100).toFixed(1)}%, masterMarginBal=$${masterMarginBal.toFixed(0)})`,
        Date.now() - t0
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.log('SCALE_IN', masterPos.symbol, masterPos.side, 'FAILED', msg, Date.now() - t0);
    }
  }

  private async executePartialClose(
    broker: IBroker,
    masterPos: Position,
    ourPos: Position,
    decreaseRatio: number
  ): Promise<void> {
    const t0 = Date.now();
    try {
      const inst = await broker.getInstrumentInfo(masterPos.symbol);
      const closeQty = Math.min(ourPos.size, floorToStep(ourPos.size * decreaseRatio, inst.qtyStep));
      if (closeQty < inst.minOrderQty) {
        this.saveMirrorRecord(masterPos, ourPos, 'SYNCED', null);
        return;
      }

      const res = await broker.placeOrder({
        symbol: masterPos.symbol,
        side: masterPos.side,
        orderType: 'Market',
        qty: closeQty,
        reduceOnly: true,
      });

      const remaining = Math.max(0, ourPos.size - res.executedQty);
      this.saveMirrorRecord(masterPos, { ...ourPos, size: remaining }, 'SYNCED', null);
      this.log(
        'PARTIAL_CLOSE',
        masterPos.symbol,
        masterPos.side,
        'OK',
        `Partial TP/Close -${res.executedQty} @ ${res.avgPrice} (${(decreaseRatio * 100).toFixed(1)}% dari posisi)`,
        Date.now() - t0
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.log('PARTIAL_CLOSE', masterPos.symbol, masterPos.side, 'FAILED', msg, Date.now() - t0);
    }
  }

  private async executeFullClose(broker: IBroker, ourPos: Position, reason: string): Promise<void> {
    const t0 = Date.now();
    try {
      const res = await broker.placeOrder({
        symbol: ourPos.symbol,
        side: ourPos.side,
        orderType: 'Market',
        qty: ourPos.size,
        reduceOnly: true,
      });
      this.store.upsertMirroredPosition({
        key: posKey(ourPos.symbol, ourPos.side),
        symbol: ourPos.symbol,
        side: ourPos.side,
        mode: this.settings.mode,
        status: 'CLOSED',
        skipReason: null,
        masterSize: 0,
        masterEntryPrice: 0,
        masterInitialMargin: 0,
        masterTakeProfit: null,
        masterStopLoss: null,
        ourSize: 0,
        ourEntryPrice: ourPos.entryPrice,
        ourInitialMargin: 0,
        ourTakeProfit: ourPos.takeProfit,
        ourStopLoss: ourPos.stopLoss,
        updatedAt: Date.now(),
      });
      this.log(
        'CLOSE',
        ourPos.symbol,
        ourPos.side,
        'OK',
        `Tutup penuh ${res.executedQty} @ ${res.avgPrice} (${reason})`,
        Date.now() - t0
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.log('CLOSE', ourPos.symbol, ourPos.side, 'FAILED', msg, Date.now() - t0);
    }
  }

  async manualSyncPosition(symbol: string, side: Side, ignoreDeviationGuard = true): Promise<void> {
    const masterPos = this.masterSnapshot?.positions?.find((p) => p.symbol === symbol && p.side === side);
    if (!masterPos) {
      throw new Error(`Posisi ${symbol} ${side} tidak ditemukan di portfolio Wardell`);
    }
    const masterMarginBal = this.masterSnapshot?.wallet?.marginBalance ?? 0;
    await this.executeOpenForMaster(masterPos, masterMarginBal, 'MANUAL_SYNC', undefined, ignoreDeviationGuard);
    await this.refreshUserSnapshot();
    this.emit();
  }

  async manualClosePosition(symbol: string, side: Side): Promise<void> {
    const broker = this.getActiveBroker();
    const positions = await broker.getOpenPositions();
    const target = positions.find((p) => p.symbol === symbol && p.side === side);
    if (!target) {
      throw new Error(`Posisi ${symbol} ${side} tidak ditemukan di akun Anda`);
    }
    await this.executeFullClose(broker, target, 'Manual Close dari Dashboard');
    await this.refreshUserSnapshot();
    this.emit();
  }

  async emergencyStop(closeAll: boolean): Promise<void> {
    this.settings = this.store.saveSettings({ ...this.settings, enabled: false });
    this.health.killSwitchTriggered = true;
    this.health.killSwitchReason = closeAll
      ? 'Emergency Stop + Close All Positions diaktifkan oleh user'
      : 'Copy-Trade di-pause oleh user (Emergency Stop)';
    this.log('EMERGENCY_STOP', '-', '-', 'OK', this.health.killSwitchReason);

    if (closeAll) {
      const broker = this.getActiveBroker();
      const positions = await broker.getOpenPositions();
      for (const pos of positions) {
        await this.executeFullClose(broker, pos, 'Emergency Close All');
      }
    }

    await this.refreshUserSnapshot();
    this.emit();
  }

  private saveMirrorRecord(
    masterPos: Position,
    ourPos: Position | null,
    status: MirroredPositionRecord['status'],
    skipReason: string | null
  ): void {
    this.store.upsertMirroredPosition({
      key: posKey(masterPos.symbol, masterPos.side),
      symbol: masterPos.symbol,
      side: masterPos.side,
      mode: this.settings.mode,
      status,
      skipReason,
      masterSize: masterPos.size,
      masterEntryPrice: masterPos.entryPrice,
      masterInitialMargin: masterPos.initialMargin,
      masterTakeProfit: masterPos.takeProfit,
      masterStopLoss: masterPos.stopLoss,
      ourSize: ourPos?.size ?? 0,
      ourEntryPrice: ourPos?.entryPrice ?? 0,
      ourInitialMargin: ourPos?.initialMargin ?? 0,
      ourTakeProfit: ourPos?.takeProfit ?? null,
      ourStopLoss: ourPos?.stopLoss ?? null,
      updatedAt: Date.now(),
    });
  }

  private buildComparisonRows(): void {
    const masterPositions = this.masterSnapshot?.positions ?? [];
    const ourPositions = this.userSnapshot.positions ?? [];
    const masterMarginBal = this.masterSnapshot?.wallet?.marginBalance ?? 0;
    const ourMarginBal = this.userSnapshot.wallet?.marginBalance ?? 0;
    const mirrors = new Map(
      this.store.getMirroredPositions(this.settings.mode).map((m) => [m.key, m])
    );

    const keys = new Set<string>([
      ...masterPositions.map((p) => posKey(p.symbol, p.side)),
      ...ourPositions.map((p) => posKey(p.symbol, p.side)),
    ]);

    const rows: ComparisonRow[] = [];
    for (const key of keys) {
      const master = masterPositions.find((p) => posKey(p.symbol, p.side) === key) ?? null;
      const ours = ourPositions.find((p) => posKey(p.symbol, p.side) === key) ?? null;
      const mirror = mirrors.get(key) ?? null;
      const ref = master ?? ours!;

      const masterMarginPct =
        master && masterMarginBal > 0 ? (master.initialMargin / masterMarginBal) * 100 : null;
      const ourMarginPct = ours && ourMarginBal > 0 ? (ours.initialMargin / ourMarginBal) * 100 : null;
      const entryDeviationPct =
        master && ours && master.entryPrice > 0
          ? ((ours.entryPrice - master.entryPrice) / master.entryPrice) * 100
          : null;

      const tpExactMatch = Boolean(
        master &&
          ours &&
          ((master.takeProfit == null && ours.takeProfit == null) ||
            (master.takeProfit != null &&
              ours.takeProfit != null &&
              Math.abs(master.takeProfit - ours.takeProfit) / Math.max(1e-8, master.takeProfit) < 0.0002))
      );
      const slExactMatch = Boolean(
        master &&
          ours &&
          ((master.stopLoss == null && ours.stopLoss == null) ||
            (master.stopLoss != null &&
              ours.stopLoss != null &&
              Math.abs(master.stopLoss - ours.stopLoss) / Math.max(1e-8, master.stopLoss) < 0.0002))
      );

      rows.push({
        key,
        symbol: ref.symbol,
        side: ref.side,
        master,
        ours,
        masterMarginPct,
        ourMarginPct,
        entryDeviationPct,
        tpExactMatch,
        slExactMatch,
        mirror,
      });
    }

    this.comparisonRows = rows;
  }
}
