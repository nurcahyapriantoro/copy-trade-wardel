'use client';

import React, { useEffect, useMemo, useState } from 'react';
import type { CopySettings, EngineStateSnapshot, PortfolioSnapshot, Side } from '@shared/types';
import {
  ALLOC_COLORS,
  OTHER_COLOR,
  fmtPct,
  fmtSignedUsd,
  fmtUsd,
  pnlColor,
} from '@/lib/format';
import { useBybitTickers } from '@/lib/useBybitTickers';
import { AllocationArcChart, type AllocSlice } from './AllocationArcChart';
import { CoinNewsPanel } from './CoinNewsPanel';
import { CopyRollerPanel } from './CopyRollerPanel';
import { ExecutionLogPanel } from './ExecutionLogPanel';
import { MasterComparisonPanel } from './MasterComparisonPanel';
import {
  Banner,
  EmptyState,
  IdrApprox,
  LiveDotLogo,
  Meter,
  Panel,
  Row,
} from './Panel';
import { PositionsTable, type LivePosition } from './PositionsTable';
import { SettingsModal } from './SettingsModal';

function computeViewModel(
  portfolio: PortfolioSnapshot | null,
  spotPrices: Record<string, number>,
  futuresPrices: Record<string, number>
) {
  if (!portfolio) return null;

  const positions: LivePosition[] = (portfolio.positions ?? []).map((p) => {
    const liveMark = futuresPrices[p.symbol] ?? p.markPrice;
    const livePnl =
      futuresPrices[p.symbol] !== undefined
        ? (p.side === 'LONG' ? 1 : -1) * p.size * (liveMark - p.entryPrice)
        : p.unrealizedProfit;
    const roePct = p.initialMargin > 0 ? (livePnl / p.initialMargin) * 100 : null;
    return { ...p, liveMark, livePnl, roePct };
  });

  const settleDelta = new Map<string, number>();
  for (const p of positions) {
    settleDelta.set(
      p.settleCoin,
      (settleDelta.get(p.settleCoin) ?? 0) + (p.livePnl - p.unrealizedProfit)
    );
  }

  const coins = (portfolio.wallet?.coins ?? []).map((c) => {
    const liveSpot = c.liveSymbol ? spotPrices[c.liveSymbol] : undefined;
    const livePrice =
      liveSpot !== undefined ? liveSpot * (portfolio.wallet?.usdtUsd ?? 1) : c.priceUsd;
    const eq = c.equity + (settleDelta.get(c.asset) ?? 0);
    return {
      ...c,
      livePrice,
      liveValue: livePrice === null ? null : livePrice * eq,
    };
  });
  coins.sort((a, b) => (b.liveValue ?? -1) - (a.liveValue ?? -1));

  const rawUpnl = (portfolio.positions ?? []).reduce((s, p) => s + p.unrealizedProfit, 0);
  const upnl = portfolio.positions ? positions.reduce((s, p) => s + p.livePnl, 0) : null;
  const realized = portfolio.positions ? positions.reduce((s, p) => s + p.realizedPnl, 0) : null;
  const rawCoinsVal = (portfolio.wallet?.coins ?? []).reduce((s, c) => s + (c.valueUsd ?? 0), 0);
  const liveCoinsVal = coins.reduce((s, c) => s + (c.liveValue ?? 0), 0);

  const equity = portfolio.wallet ? portfolio.wallet.totalEquity + (liveCoinsVal - rawCoinsVal) : null;
  const walletValue = equity === null ? null : equity - (upnl ?? 0);
  const net = upnl !== null && realized !== null ? upnl + realized : null;
  const initialMargin = positions.reduce((s, p) => s + p.initialMargin, 0);
  const marginBalance = portfolio.wallet ? portfolio.wallet.marginBalance + ((upnl ?? 0) - rawUpnl) : null;
  const marginUsage = marginBalance && marginBalance > 0 ? (initialMargin / marginBalance) * 100 : null;
  const maintenance =
    portfolio.wallet && marginBalance && marginBalance > 0 && portfolio.wallet.maintenanceMargin > 0
      ? (portfolio.wallet.maintenanceMargin / marginBalance) * 100
      : null;
  const roe = initialMargin > 0 && upnl !== null ? (upnl / initialMargin) * 100 : null;
  const notional = positions.reduce((s, p) => s + p.size * p.liveMark, 0);

  const valuedCoins = coins.filter((c) => (c.liveValue ?? 0) > 0);
  const totalValued = valuedCoins.reduce((s, c) => s + (c.liveValue ?? 0), 0);
  const slices: AllocSlice[] = valuedCoins.slice(0, ALLOC_COLORS.length).map((c, idx) => ({
    key: c.asset,
    label: c.asset,
    value: c.liveValue ?? 0,
    share: totalValued > 0 ? (c.liveValue ?? 0) / totalValued : 0,
    color: ALLOC_COLORS[idx],
  }));
  const otherVal = valuedCoins.slice(ALLOC_COLORS.length).reduce((s, c) => s + (c.liveValue ?? 0), 0);
  if (otherVal > 0 && totalValued > 0) {
    slices.push({
      key: '__other',
      label: 'Other',
      value: otherVal,
      share: otherVal / totalValued,
      color: OTHER_COLOR,
    });
  }
  const colorOf = new Map(slices.map((s) => [s.key, s.color]));

  return {
    coins,
    positions,
    equity,
    walletValue,
    upnl,
    realized,
    net,
    initialMargin,
    marginBalance,
    marginUsage,
    maintenance,
    roe,
    notional,
    slices,
    totalValued,
    colorOf,
  };
}

export function DashboardClient() {
  const [state, setState] = useState<EngineStateSnapshot | null>(null);
  const [connError, setConnError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [viewMode, setViewMode] = useState<'OURS' | 'MASTER'>('OURS');
  const [showAllCoins, setShowAllCoins] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalTab, setModalTab] = useState<'risk' | 'api'>('risk');

  useEffect(() => {
    let es: EventSource | null = null;
    let closed = false;

    const loadInitial = async () => {
      try {
        const res = await fetch('/api/engine/state', { cache: 'no-store' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as EngineStateSnapshot;
        if (!closed) {
          setState(data);
          setConnError(null);
        }
      } catch {
        if (!closed) {
          setConnError('Tidak bisa terhubung ke Copy-Trade Engine (:4001). Pastikan engine sedang berjalan.');
        }
      }
    };

    void loadInitial();
    es = new EventSource('/api/engine/stream');
    es.onmessage = (ev) => {
      try {
        const parsed = JSON.parse(ev.data) as EngineStateSnapshot;
        setState(parsed);
        setConnError(null);
      } catch {
        // ignore parse errors
      }
    };
    es.onerror = () => {
      if (!closed) {
        setConnError('Koneksi stream ke Copy-Trade Engine terputus — mencoba reconnect otomatis…');
      }
    };

    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      closed = true;
      es?.close();
      clearInterval(tick);
    };
  }, []);

  const activePortfolio =
    viewMode === 'MASTER' ? state?.masterPortfolio ?? null : state?.userPortfolio ?? null;

  const spotSymbols = useMemo(
    () => (activePortfolio?.wallet?.coins ?? []).map((c) => c.liveSymbol).filter((s): s is string => !!s),
    [activePortfolio?.wallet?.coins]
  );
  const futuresSymbols = useMemo(
    () => (activePortfolio?.positions ?? []).map((p) => p.symbol),
    [activePortfolio?.positions]
  );

  // Live Bybit public WebSocket streams (gracefully falls back if ISP blocks Bybit WS)
  const spotTickers = useBybitTickers('wss://stream.bybit.com/v5/public/spot', spotSymbols, 'lastPrice');
  const futuresTickers = useBybitTickers(
    'wss://stream.bybit.com/v5/public/linear',
    futuresSymbols,
    'markPrice'
  );

  const vm = useMemo(
    () => computeViewModel(activePortfolio, spotTickers.prices, futuresTickers.prices),
    [activePortfolio, spotTickers.prices, futuresTickers.prices]
  );

  const usdIdr = activePortfolio?.usdIdr ?? state?.masterPortfolio?.usdIdr ?? null;
  const staleMs = activePortfolio ? Math.max(0, now - activePortfolio.fetchedAt) : null;

  const apiPost = async (path: string, body: unknown) => {
    const res = await fetch(`/api/engine/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
    return json;
  };

  const handleToggleEnabled = async () => {
    if (!state) return;
    await apiPost('actions/toggle', { enabled: !state.settings.enabled });
  };

  const handleSwitchMode = async (mode: 'PAPER' | 'LIVE') => {
    await apiPost('actions/toggle', { mode });
  };

  const handleSaveSettings = async (patch: Partial<CopySettings>) => {
    const res = await fetch('/api/engine/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
  };

  const handleSaveCredentials = async (payload: {
    apiKey: string;
    apiSecret: string;
    testnet: boolean;
    baseUrl: string;
    httpsProxy: string;
  }) => {
    const res = await apiPost('credentials', payload);
    return {
      ok: Boolean(res.ok),
      message: res.connection?.message || (res.ok ? 'Connected to Bybit' : 'Connection failed'),
    };
  };

  const handleTestCredentials = async () => {
    const res = await apiPost('credentials/test', {});
    return {
      ok: Boolean(res.ok),
      message: res.connection?.message || (res.ok ? 'Connected to Bybit' : 'Connection failed'),
    };
  };

  const handleForceSync = async (symbol: string, side: Side) => {
    await apiPost('actions/sync-position', { symbol, side, ignoreDeviationGuard: true });
  };

  const handleClosePosition = async (symbol: string, side: Side) => {
    await apiPost('actions/close-position', { symbol, side });
  };

  const handleEmergencyStop = async () => {
    const closeAll = window.confirm(
      'Emergency Stop: Klik OK untuk PAUSE & TUTUP SEMUA POSISI terbuka, atau Cancel untuk hanya PAUSE.'
    );
    await apiPost('actions/emergency-stop', { closeAll });
  };

  const handleResetPaper = async () => {
    if (!window.confirm('Reset saldo Paper Trading & bersihkan posisi simulasi?')) return;
    await apiPost('actions/reset-paper', {});
  };

  const handleRefreshNews = async () => {
    await apiPost('news/refresh', {});
  };

  const smallCoin = (v: number | null) => v !== null && v < 1;
  const hiddenCount = vm ? vm.coins.filter((c) => smallCoin(c.liveValue)).length : 0;
  const visibleCoins = vm ? (showAllCoins ? vm.coins : vm.coins.filter((c) => !smallCoin(c.liveValue))) : [];

  return (
    <div className="flex flex-1 flex-col">
      <main className="mx-auto w-full max-w-[1600px] flex-1 px-3 py-4 sm:px-5 sm:py-5">
        {/* Top Header */}
        <header className="mb-3 flex flex-wrap items-center justify-between gap-3 border border-border bg-surface/80 px-4 py-2.5">
          <div className="flex items-center gap-3">
            <span className="tag flex items-center gap-2 text-foreground">
              <LiveDotLogo active={state?.health.watcherStatus === 'CONNECTED'} /> Portfolio
            </span>
            {state && (
              <span
                className={`tag border px-1.5 py-0.5 ${
                  state.settings.mode === 'LIVE'
                    ? 'border-good/50 bg-good/10 text-good'
                    : 'border-accent/50 bg-accent/10 text-foreground'
                }`}
              >
                {state.settings.mode} · {state.settings.enabled ? 'AUTO COPY ON' : 'PAUSED'}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Portfolio View Switcher */}
            <div className="flex border border-border">
              <button
                type="button"
                onClick={() => setViewMode('OURS')}
                className={`tag px-2.5 py-1.5 ${
                  viewMode === 'OURS' ? 'bg-foreground text-background' : 'text-muted hover:text-foreground'
                }`}
              >
                Your Account
              </button>
              <button
                type="button"
                onClick={() => setViewMode('MASTER')}
                className={`tag px-2.5 py-1.5 ${
                  viewMode === 'MASTER'
                    ? 'bg-foreground text-background'
                    : 'text-muted hover:text-foreground'
                }`}
              >
                Wardell (Master)
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                setModalTab('risk');
                setModalOpen(true);
              }}
              className="tag border border-border px-2.5 py-1.5 transition-colors hover:border-border-strong hover:text-foreground"
            >
              Settings & Risk
            </button>

            <button
              type="button"
              onClick={() => {
                setModalTab('api');
                setModalOpen(true);
              }}
              className={`tag border px-2.5 py-1.5 transition-colors ${
                state?.health.hasBybitCredentials
                  ? 'border-good/50 text-good hover:border-good'
                  : 'border-accent/50 text-foreground hover:border-accent'
              }`}
            >
              {state?.health.hasBybitCredentials ? 'Bybit API Connected' : 'Bybit API Key'}
            </button>

            <button
              type="button"
              onClick={handleEmergencyStop}
              className="tag border border-bad/50 bg-bad/10 px-2.5 py-1.5 text-bad hover:bg-bad/20"
            >
              Emergency Stop
            </button>
          </div>
        </header>

        {/* Status / Warning Banners */}
        {(connError ||
          state?.health.watcherLastError ||
          state?.health.killSwitchTriggered ||
          (staleMs !== null && staleMs > 60_000)) && (
          <Banner tone="bad">
            {connError ??
              state?.health.killSwitchReason ??
              state?.health.watcherLastError ??
              'The data has not updated for over a minute, so the numbers below may be out of date.'}
          </Banner>
        )}

        {viewMode === 'MASTER' && (
          <Banner tone="accent">
            Anda sedang melihat tampilan live portfolio Master (Wardell) dari{' '}
            <strong>trade.syahbintang.site</strong>. Klik <strong>Your Account</strong> di kanan atas untuk
            kembali ke portfolio Anda.
          </Banner>
        )}

        {vm && state ? (
          <>
            {/* Exact 3-Column Portfolio Grid */}
            <div className="grid gap-3 lg:grid-cols-[300px_minmax(0,1fr)_300px] xl:grid-cols-[330px_minmax(0,1fr)_330px]">
              {/* Left Column: Total equity + Futures */}
              <div className="flex flex-col gap-3">
                <Panel title="Total equity" error={activePortfolio?.errors.wallet}>
                  <div className="px-5 pb-5 pt-3">
                    <p className="num display text-[46px] sm:text-[52px]">{fmtUsd(vm.equity)}</p>
                    <IdrApprox value={vm.equity} rate={usdIdr} className="mt-2.5" />
                  </div>
                  <dl className="border-t border-border px-5 py-3">
                    <Row label="Wallet balance">{fmtUsd(vm.walletValue)}</Row>
                    <Row label="Futures PnL">
                      <span className={vm.upnl === null ? '' : pnlColor(vm.upnl)}>
                        {vm.upnl === null ? '-' : fmtSignedUsd(vm.upnl)}
                      </span>
                    </Row>
                  </dl>
                </Panel>

                <Panel title="Futures" badge="Leverage">
                  <p className="border-b border-border px-5 py-3 text-[13px] leading-relaxed text-muted">
                    Futures positions use leverage. Margin balance is the collateral behind them, and
                    margin used is how much of it the open positions take.
                  </p>
                  <div className="space-y-4 border-b border-border px-5 py-4">
                    <Meter label="Margin used" value={vm.marginUsage} warnAt={50} />
                    <Meter
                      label="Maintenance margin"
                      value={vm.maintenance}
                      warnAt={50}
                      hint="Positions get liquidated when this reaches 100%."
                    />
                  </div>
                  <dl className="px-5 py-3">
                    <Row label="Margin balance">{fmtUsd(vm.marginBalance)}</Row>
                    <Row label="Unrealized PnL">
                      <span className={vm.upnl === null ? '' : pnlColor(vm.upnl)}>
                        {vm.upnl === null ? '-' : fmtSignedUsd(vm.upnl)}
                      </span>
                    </Row>
                    <Row label="Total ROE">
                      <span className={vm.roe === null ? '' : pnlColor(vm.roe)}>{fmtPct(vm.roe)}</span>
                    </Row>
                    <Row label="Position margin">{fmtUsd(vm.initialMargin)}</Row>
                    <Row label="Maintenance margin">
                      {activePortfolio?.wallet ? fmtUsd(activePortfolio.wallet.maintenanceMargin) : '-'}
                    </Row>
                    <Row label="Position value">{vm.notional > 0 ? fmtUsd(vm.notional) : '-'}</Row>
                    <Row label="Available balance">
                      {activePortfolio?.wallet ? fmtUsd(activePortfolio.wallet.availableBalance) : '-'}
                    </Row>
                    {viewMode === 'OURS' && (
                      <Row label="Collateral Rule">
                        <span className="tag text-good">USDT Only (100% Free)</span>
                      </Row>
                    )}
                    <Row label="Open positions">
                      {activePortfolio?.positions ? vm.positions.length : '-'}
                    </Row>
                    <Row label="Updated">
                      {activePortfolio
                        ? new Date(activePortfolio.fetchedAt).toLocaleTimeString('en-GB', {
                            hour12: false,
                          })
                        : '-'}
                    </Row>
                  </dl>
                </Panel>
              </div>

              {/* Center Column: Overview + Semicircle Allocation Chart */}
              <Panel title="Overview" error={activePortfolio?.errors.positions}>
                <div className="flex h-full flex-col px-5 pb-5 pt-4 sm:px-7">
                  <div className="flex flex-col gap-6 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <p className="tag flex items-center gap-2">
                        <span className="size-1.5 bg-faint" aria-hidden="true" /> Unrealized PnL
                      </p>
                      <p
                        className={`num cursor font-display mt-4 text-[52px] font-normal leading-none tracking-[-0.045em] sm:text-[68px] ${
                          vm.upnl === null ? '' : pnlColor(vm.upnl)
                        }`}
                      >
                        {vm.upnl === null ? '-' : fmtSignedUsd(vm.upnl)}
                      </p>
                      <IdrApprox value={vm.upnl} rate={usdIdr} signed className="mt-3 text-[12px]" />
                      <p className="tag mt-4">
                        {vm.positions.length === 0
                          ? 'No open positions'
                          : `From ${vm.positions.length} open futures position${
                              vm.positions.length === 1 ? '' : 's'
                            }`}
                      </p>

                      {vm.positions.length > 0 && (
                        <div className="mt-6 max-w-[320px] border-t border-border pt-3">
                          <dl>
                            <Row label="Unrealized PnL">
                              <span className={vm.upnl === null ? '' : pnlColor(vm.upnl)}>
                                {vm.upnl === null ? '-' : fmtSignedUsd(vm.upnl)}
                              </span>
                            </Row>
                            <Row label="Realized PnL">
                              <span className={vm.realized === null ? '' : pnlColor(vm.realized)}>
                                {vm.realized === null ? '-' : fmtSignedUsd(vm.realized)}
                              </span>
                            </Row>
                          </dl>
                          <div className="mt-2 border-t border-border pt-3">
                            <div className="flex items-baseline justify-between gap-4">
                              <span className="tag text-foreground">Net profit</span>
                              <span
                                className={`num font-display text-[26px] leading-none ${
                                  vm.net === null ? '' : pnlColor(vm.net)
                                }`}
                              >
                                {vm.net === null ? '-' : fmtSignedUsd(vm.net)}
                              </span>
                            </div>
                            <IdrApprox
                              value={vm.net}
                              rate={usdIdr}
                              signed
                              className="mt-1.5 text-right"
                            />
                            <p className="mt-2 text-[12px] text-muted">
                              Realized PnL is the opening fees and funding of the open positions so far.
                              It changes with every funding.
                            </p>
                          </div>
                        </div>
                      )}
                    </div>

                    <figure className="mx-auto w-[260px] shrink-0 border border-border bg-surface-2/40 p-4 sm:mx-0">
                      <div className="flex items-center justify-between border-b border-border pb-2">
                        <span className="tag">Mirror Target</span>
                        <span className="tag text-good">
                          {state.health.watcherStatus === 'CONNECTED' ? 'LIVE' : state.health.watcherStatus}
                        </span>
                      </div>
                      <dl className="mt-2 text-[12px]">
                        <Row label="Master Margin">
                          {fmtUsd(state.masterPortfolio?.wallet?.marginBalance)}
                        </Row>
                        <Row label="Master Open">
                          {state.masterPortfolio?.positions?.length ?? 0} pos
                        </Row>
                        <Row label="Daily Drawdown">
                          <span className={state.health.dailyDrawdownPct > 5 ? 'text-bad' : 'text-foreground'}>
                            {state.health.dailyDrawdownPct.toFixed(2)}%
                          </span>
                        </Row>
                      </dl>
                      <figcaption className="mt-3 border-t border-border pt-3 text-center">
                        <blockquote className="text-[12px] italic leading-relaxed text-muted">
                          “The first rule of an investment is don’t lose. The second rule of an investment
                          is don’t forget the first rule.”
                        </blockquote>
                        <p className="tag mt-2 text-foreground">Warren Buffett</p>
                      </figcaption>
                    </figure>
                  </div>

                  <AllocationArcChart slices={vm.slices} total={vm.totalValued} rate={usdIdr} />
                </div>
              </Panel>

              {/* Right Column: Assets + Copy Engine Roller */}
              <Panel
                title="Assets"
                badge={`${vm.coins.length} asset${vm.coins.length === 1 ? '' : 's'}`}
                error={activePortfolio?.errors.wallet}
              >
                <div className="flex h-full flex-col">
                  {activePortfolio?.wallet &&
                    (vm.coins.length === 0 ? (
                      <EmptyState>The wallet is empty.</EmptyState>
                    ) : (
                      <div>
                        <ul>
                          {visibleCoins.map((c) => {
                            const share =
                              vm.totalValued > 0 && c.liveValue ? c.liveValue / vm.totalValued : 0;
                            const color = vm.colorOf.get(c.asset) ?? OTHER_COLOR;
                            return (
                              <li
                                key={c.asset}
                                className="border-b border-border px-5 py-3.5 last:border-0"
                              >
                                <div className="flex items-baseline justify-between gap-3">
                                  <span className="flex items-center gap-2 text-[15px] font-normal">
                                    <span
                                      className="size-2 rounded-full"
                                      style={{ background: color }}
                                      aria-hidden="true"
                                    />
                                    {c.asset}
                                  </span>
                                  <span className="num text-[14px]">
                                    {c.liveValue === null ? 'No price' : fmtUsd(c.liveValue)}
                                  </span>
                                </div>
                                <div className="mt-1 flex justify-end">
                                  <IdrApprox value={c.liveValue} rate={usdIdr} />
                                </div>
                                <div className="mt-2.5 flex items-center gap-3">
                                  <div className="h-[2px] flex-1 bg-surface-2">
                                    <div
                                      className="h-full"
                                      style={{ width: `${100 * share}%`, background: color }}
                                    />
                                  </div>
                                  <span className="num w-12 text-right text-[12px] text-muted">
                                    {(100 * share).toFixed(1)}%
                                  </span>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                        {hiddenCount > 0 && (
                          <button
                            type="button"
                            onClick={() => setShowAllCoins((v) => !v)}
                            className="tag w-full border-t border-border px-5 py-3 text-left hover:text-foreground"
                          >
                            {showAllCoins
                              ? 'Hide assets under $1'
                              : `Show ${hiddenCount} asset${hiddenCount === 1 ? '' : 's'} under $1`}
                          </button>
                        )}
                      </div>
                    ))}

                  <CopyRollerPanel
                    settings={state.settings}
                    health={state.health}
                    onToggleEnabled={handleToggleEnabled}
                    onSwitchMode={handleSwitchMode}
                    onResetPaper={handleResetPaper}
                    onOpenSettings={() => {
                      setModalTab('risk');
                      setModalOpen(true);
                    }}
                  />
                </div>
              </Panel>
            </div>

            {/* Full-width Futures Positions Table */}
            <div className="mt-3">
              <Panel
                title={viewMode === 'MASTER' ? 'Master Futures positions (Wardell)' : 'Futures positions'}
                badge={activePortfolio?.positions ? `${vm.positions.length} open` : undefined}
              >
                {activePortfolio?.positions &&
                  (vm.positions.length === 0 ? (
                    <EmptyState>No open futures positions yet.</EmptyState>
                  ) : (
                    <PositionsTable
                      positions={vm.positions}
                      now={now}
                      readOnly={viewMode === 'MASTER'}
                      onClosePosition={handleClosePosition}
                    />
                  ))}
              </Panel>
            </div>

            {/* 1:1 Master Comparison & Coin News Reader */}
            <div className="mt-3">
              <MasterComparisonPanel rows={state.comparisonRows} onForceSync={handleForceSync} />
            </div>

            <div className="mt-3">
              <CoinNewsPanel news={state.news} now={now} onRefresh={handleRefreshNews} />
            </div>

            <div className="mt-3">
              <ExecutionLogPanel logs={state.recentLogs} />
            </div>

            <SettingsModal
              key={`${modalTab}-${modalOpen ? 'open' : 'closed'}`}
              open={modalOpen}
              initialTab={modalTab}
              settings={state.settings}
              health={state.health}
              onClose={() => setModalOpen(false)}
              onSaveSettings={handleSaveSettings}
              onSaveCredentials={handleSaveCredentials}
              onTestCredentials={handleTestCredentials}
            />
          </>
        ) : (
          <p className="tag mt-24 text-center">Loading data…</p>
        )}
      </main>
    </div>
  );
}
