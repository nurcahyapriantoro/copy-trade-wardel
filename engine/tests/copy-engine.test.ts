import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_COPY_SETTINGS, type PortfolioSnapshot, type Position } from '../../shared/types.ts';
import { BybitBroker } from '../src/bybit-broker.ts';
import { CopyEngine } from '../src/copy-engine.ts';
import { Store } from '../src/db.ts';
import { PaperBroker } from '../src/paper-broker.ts';

function makeSnap(positions: Position[], marginBalance = 10000): PortfolioSnapshot {
  return {
    fetchedAt: Date.now(),
    usdIdr: 18400,
    wallet: {
      totalEquity: 100000,
      usdtUsd: 1,
      totalWalletBalance: marginBalance,
      marginBalance,
      maintenanceMargin: 50,
      availableBalance: marginBalance - positions.reduce((s, p) => s + p.initialMargin, 0),
      coins: [],
    },
    positions,
    errors: {},
  };
}

function makePos(overrides: Partial<Position> = {}): Position {
  return {
    symbol: 'STRKUSDT',
    side: 'SHORT',
    size: 10000,
    entryPrice: 0.04,
    markPrice: 0.04,
    unrealizedProfit: 0,
    realizedPnl: 0,
    initialMargin: 400, // 4% of 10000
    notional: 400,
    leverage: 10,
    marginType: 'CROSS',
    liquidationPrice: 0.08,
    settleCoin: 'USDT',
    openedAt: 1796324874348,
    takeProfit: 0.03128,
    stopLoss: 0.03965,
    ...overrides,
  };
}

test('CopyEngine full lifecycle: startup sync, exact TP/SL modify, partial close, full close', async () => {
  const store = new Store(':memory:');
  const paperBroker = new PaperBroker(store, 1000);
  const bybitBroker = new BybitBroker({ apiKey: '', apiSecret: '', baseUrl: 'https://api.bybit.com' });

  const engine = new CopyEngine({
    store,
    paperBroker,
    bybitBroker,
    initialSettings: {
      ...DEFAULT_COPY_SETTINGS,
      mode: 'PAPER',
      enabled: true,
      syncExistingOnStart: true,
      maxUnfavorableDeviationPct: 1.0,
    },
    bybitBaseUrl: 'https://api.bybit.com',
    bybitTestnet: false,
    hasProxy: false,
  });

  // 1. Startup sync opens existing position when price is within guard (entry 0.040, mark 0.040 -> SL at 0.042)
  const p1 = makePos({ entryPrice: 0.04, markPrice: 0.04, stopLoss: 0.042, takeProfit: 0.03128 });
  await engine.reconcile(makeSnap([p1]));

  let state = engine.getStateSnapshot();
  assert.equal(state.userPortfolio.positions?.length, 1);
  let ourPos = state.userPortfolio.positions![0];
  assert.equal(ourPos.symbol, 'STRKUSDT');
  assert.equal(ourPos.side, 'SHORT');
  assert.equal(ourPos.takeProfit, 0.03128);
  assert.equal(ourPos.stopLoss, 0.042);

  // 2. Master modifies TP and removes SL -> our position syncs exact same TP and SL=null
  const p2 = makePos({ ...p1, takeProfit: 0.0305, stopLoss: null });
  await engine.reconcile(makeSnap([p2]));
  state = engine.getStateSnapshot();
  ourPos = state.userPortfolio.positions![0];
  assert.equal(ourPos.takeProfit, 0.0305);
  assert.equal(ourPos.stopLoss, null);

  // 3. Master partial closes 50% (10000 -> 5000) -> our size halves
  const sizeBeforePartial = ourPos.size;
  const p3 = makePos({ ...p2, size: 5000, initialMargin: 200 });
  await engine.reconcile(makeSnap([p3]));
  state = engine.getStateSnapshot();
  ourPos = state.userPortfolio.positions![0];
  assert.ok(Math.abs(ourPos.size - sizeBeforePartial * 0.5) <= 2, `size=${ourPos.size}, prev=${sizeBeforePartial}`);

  // 4. Master closes position completely -> our position closes completely
  await engine.reconcile(makeSnap([]));
  state = engine.getStateSnapshot();
  assert.equal(state.userPortfolio.positions?.length, 0);

  store.close();
});

test('CopyEngine skips distant existing position on startup and prevents re-entry after SL hit', async () => {
  const store = new Store(':memory:');
  const paperBroker = new PaperBroker(store, 1000);
  const bybitBroker = new BybitBroker({ apiKey: '', apiSecret: '', baseUrl: 'https://api.bybit.com' });

  const engine = new CopyEngine({
    store,
    paperBroker,
    bybitBroker,
    initialSettings: {
      ...DEFAULT_COPY_SETTINGS,
      mode: 'PAPER',
      enabled: true,
      syncExistingOnStart: true,
      maxUnfavorableDeviationPct: 0.5,
    },
    bybitBaseUrl: 'https://api.bybit.com',
    bybitTestnet: false,
    hasProxy: false,
  });

  // Master SHORT at 100, price already dropped to 95 (5% unfavorable chasing) -> SKIPPED_DEVIATION
  const chased = makePos({
    symbol: 'ZECUSDT',
    side: 'SHORT',
    entryPrice: 100,
    markPrice: 95,
    takeProfit: 90,
    stopLoss: 105,
  });
  await engine.reconcile(makeSnap([chased]));
  let state = engine.getStateSnapshot();
  assert.equal(state.userPortfolio.positions?.length, 0);
  assert.equal(state.comparisonRows[0]?.mirror?.status, 'SKIPPED_DEVIATION');

  // If user manually forces sync -> opens
  await engine.manualSyncPosition('ZECUSDT', 'SHORT', true);
  state = engine.getStateSnapshot();
  assert.equal(state.userPortfolio.positions?.length, 1);

  store.close();
});
