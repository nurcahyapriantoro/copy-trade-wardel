import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_COPY_SETTINGS, type Position } from '../../shared/types.ts';
import type { InstrumentInfo } from '../src/broker.ts';
import {
  calculateOrderSizing,
  evaluatePriceGuard,
  floorToStep,
  pricesMatch,
  roundToStep,
} from '../src/risk-sizer.ts';

const ETH_INST: InstrumentInfo = {
  symbol: 'ETHUSDT',
  tickSize: 0.01,
  qtyStep: 0.01,
  minOrderQty: 0.01,
  maxOrderQty: 10000,
  minNotionalValue: 5,
  maxLeverage: 50,
  maintenanceMarginRate: 0.005,
};

const MASTER_ETH_SHORT: Position = {
  symbol: 'ETHUSDT',
  side: 'SHORT',
  size: 2.33,
  entryPrice: 1607.81,
  markPrice: 1599.0,
  unrealizedProfit: 20.52,
  realizedPnl: -2.26,
  initialMargin: 367.36, // ~4.04% of 9092
  notional: 3725.67,
  leverage: 10,
  marginType: 'CROSS',
  liquidationPrice: 5397.74,
  settleCoin: 'USDT',
  openedAt: 1796317907311,
  takeProfit: 1538.34,
  stopLoss: 1660.96,
};

test('step rounding handles tickSize and qtyStep cleanly without float artifacts', () => {
  assert.equal(floorToStep(1.239, 0.01), 1.23);
  assert.equal(floorToStep(0.3, 0.1), 0.3);
  assert.equal(roundToStep(0.038084, 0.00001), 0.03808);
  assert.equal(pricesMatch(1538.34, 1538.344, 0.01), true);
  assert.equal(pricesMatch(1538.34, 1538.36, 0.01), false);
});

test('PROPORTIONAL_MARGIN scales strictly by master futures marginBalance (ignoring Spot BTC)', () => {
  const decision = calculateOrderSizing({
    master: MASTER_ETH_SHORT,
    masterMarginBalance: 9092.59,
    userMarginBalance: 1000,
    userAvailableBalance: 1000,
    userCurrentUsedMargin: 0,
    currentMarketPrice: 1605.0, // slightly worse for SHORT: (1607.81 - 1605)/1607.81 = 0.17% <= 0.5%
    instrument: ETH_INST,
    settings: { ...DEFAULT_COPY_SETTINGS, sizingMode: 'PROPORTIONAL_MARGIN', riskMultiplier: 1.0 },
  });

  assert.equal(decision.allowed, true);
  if (!decision.allowed) return;
  // Master margin ratio ~ 367.36 / 9092.59 = 4.04% -> ~$40.40 on $1000 balance -> notional ~$404 -> ~0.25 ETH
  assert.ok(decision.targetMarginUsdt > 35 && decision.targetMarginUsdt < 43);
  assert.equal(decision.leverage, 10);
  assert.equal(decision.marginType, 'CROSS');
  assert.equal(decision.takeProfit, 1538.34);
  assert.equal(decision.stopLoss, 1660.96);
});

test('RISK_TO_SL caps loss at exact percentage of balance at master Stop Loss', () => {
  const decision = calculateOrderSizing({
    master: MASTER_ETH_SHORT,
    masterMarginBalance: 9092.59,
    userMarginBalance: 1000,
    userAvailableBalance: 1000,
    userCurrentUsedMargin: 0,
    currentMarketPrice: 1607.81,
    instrument: ETH_INST,
    settings: {
      ...DEFAULT_COPY_SETTINGS,
      sizingMode: 'RISK_TO_SL',
      riskPerTradePct: 2, // max loss $20 at SL 1660.96 (dist = 53.15 -> qty ~ 0.37)
      maxMarginPerTradePct: 20,
    },
  });

  assert.equal(decision.allowed, true);
  if (!decision.allowed) return;
  const lossAtSl = decision.qty * (1660.96 - 1607.81);
  assert.ok(lossAtSl <= 20.01 && lossAtSl >= 18.5, `lossAtSl=${lossAtSl}`);
});

test('Price Deviation Guard allows favorable move and rejects excessive unfavorable move', () => {
  // SHORT: price higher than master entry (within SL) is favorable
  const favorable = evaluatePriceGuard('SHORT', 1607.81, 1615.0, 1538.34, 1660.96, 0.5);
  assert.equal(favorable.ok, true);
  assert.ok(favorable.unfavorableDeviationPct < 0);

  // SHORT: price dropped 2% below master entry -> unfavorable chasing -> reject
  const chased = evaluatePriceGuard('SHORT', 1607.81, 1575.0, 1538.34, 1660.96, 0.5);
  assert.equal(chased.ok, false);

  // SHORT: price already past SL -> reject
  const pastSl = evaluatePriceGuard('SHORT', 1607.81, 1665.0, 1538.34, 1660.96, 0.5);
  assert.equal(pastSl.ok, false);
});

test('Enforces maxTotalMarginUsagePct and maxLeverage caps', () => {
  const decision = calculateOrderSizing({
    master: { ...MASTER_ETH_SHORT, leverage: 50 },
    masterMarginBalance: 9092.59,
    userMarginBalance: 1000,
    userAvailableBalance: 500,
    userCurrentUsedMargin: 500, // already at 50% cap
    currentMarketPrice: 1607.81,
    instrument: ETH_INST,
    settings: {
      ...DEFAULT_COPY_SETTINGS,
      maxTotalMarginUsagePct: 50,
      maxLeverage: 10,
    },
  });

  assert.equal(decision.allowed, false);
  if (!decision.allowed) {
    assert.equal(decision.status, 'SKIPPED_RISK_CAP');
  }
});

test('fallbackToMinOrderQty bumps small proportional order to Bybit minimum valid qty when balance allows', () => {
  const decisionOn = calculateOrderSizing({
    master: MASTER_ETH_SHORT,
    masterMarginBalance: 8805,
    userMarginBalance: 35.43,
    userAvailableBalance: 35.43,
    userCurrentUsedMargin: 0,
    currentMarketPrice: 1605.0,
    instrument: ETH_INST, // minOrderQty = 0.01 ETH (~$16 notional / $1.60 margin at 10x)
    settings: {
      ...DEFAULT_COPY_SETTINGS,
      fallbackToMinOrderQty: true,
    },
  });
  assert.equal(decisionOn.allowed, true);
  if (decisionOn.allowed) {
    assert.equal(decisionOn.qty, 0.01);
    assert.equal(decisionOn.usedMinQtyFallback, true);
  }

  const decisionOff = calculateOrderSizing({
    master: MASTER_ETH_SHORT,
    masterMarginBalance: 8805,
    userMarginBalance: 35.43,
    userAvailableBalance: 35.43,
    userCurrentUsedMargin: 0,
    currentMarketPrice: 1605.0,
    instrument: ETH_INST,
    settings: {
      ...DEFAULT_COPY_SETTINGS,
      fallbackToMinOrderQty: false,
    },
  });
  assert.equal(decisionOff.allowed, false);
  if (!decisionOff.allowed) {
    assert.equal(decisionOff.status, 'SKIPPED_MIN_QTY');
  }
});
