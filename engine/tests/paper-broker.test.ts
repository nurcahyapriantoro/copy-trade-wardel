import assert from 'node:assert/strict';
import test from 'node:test';
import type { PortfolioSnapshot } from '../../shared/types.ts';
import { Store } from '../src/db.ts';
import { PaperBroker } from '../src/paper-broker.ts';

function makeMasterSnap(markPrice: number): PortfolioSnapshot {
  return {
    fetchedAt: Date.now(),
    usdIdr: 18400,
    wallet: null,
    positions: [
      {
        symbol: 'ETHUSDT',
        side: 'SHORT',
        size: 1,
        entryPrice: 1600,
        markPrice,
        unrealizedProfit: 1600 - markPrice,
        realizedPnl: 0,
        initialMargin: 160,
        notional: markPrice,
        leverage: 10,
        marginType: 'CROSS',
        liquidationPrice: 1750,
        settleCoin: 'USDT',
        openedAt: Date.now(),
        takeProfit: 1500,
        stopLoss: 1650,
      },
    ],
    errors: {},
  };
}

test('PaperBroker opens position, deducts fee, updates PnL, and auto-triggers TP', async () => {
  const store = new Store(':memory:');
  const broker = new PaperBroker(store, 1000);
  broker.updateMarketPricesFromMaster(makeMasterSnap(1600));

  await broker.ensureLeverageAndMargin('ETHUSDT', 10, 'CROSS');
  const order = await broker.placeOrder({
    symbol: 'ETHUSDT',
    side: 'SHORT',
    orderType: 'Market',
    qty: 0.5,
    takeProfit: 1500,
    stopLoss: 1650,
  });

  assert.equal(order.executedQty, 0.5);
  assert.equal(order.avgPrice, 1600);

  // Move price to 1550 -> unrealized profit = (1600 - 1550) * 0.5 = +25
  broker.updateMarketPricesFromMaster(makeMasterSnap(1550));
  let positions = await broker.getOpenPositions();
  assert.equal(positions.length, 1);
  assert.equal(positions[0].unrealizedProfit, 25);

  // Move price to 1495 -> hits TP at 1500 -> gross profit = (1600 - 1500) * 0.5 = +50 minus open/close fees
  broker.updateMarketPricesFromMaster(makeMasterSnap(1495));
  positions = await broker.getOpenPositions();
  assert.equal(positions.length, 0);

  const bal = await broker.getUsdtFuturesBalance();
  // Open fee: 0.5*1600*0.00055 = 0.44, Close fee: 0.5*1500*0.00055 = 0.4125 -> net ~ 1049.1475
  assert.ok(bal.totalWalletBalance > 1049 && bal.totalWalletBalance < 1050);

  store.close();
});
