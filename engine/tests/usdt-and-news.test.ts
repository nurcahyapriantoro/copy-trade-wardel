import assert from 'node:assert/strict';
import test from 'node:test';
import { extractUsdtOnlyBalances } from '../src/bybit-broker.ts';
import { matchNewsToSymbols, parseRssItems } from '../src/news-service.ts';

test('extractUsdtOnlyBalances strictly uses remaining USDT and ignores BTC/ETH collateral', () => {
  const res = extractUsdtOnlyBalances({
    totalEquity: '5200.00',
    totalWalletBalance: '5200.00',
    totalMarginBalance: '5200.00',
    totalAvailableBalance: '5100.00', // includes $5000 BTC collateral!
    coin: [
      {
        coin: 'BTC',
        walletBalance: '0.1',
        equity: '0.1',
        usdValue: '5000.00',
        totalPositionIM: '0',
        totalOrderIM: '0',
        locked: '0',
      },
      {
        coin: 'USDT',
        walletBalance: '200.00',
        equity: '210.00',
        usdValue: '210.00',
        totalPositionIM: '60.00',
        totalOrderIM: '10.00',
        locked: '5.00',
        borrowAmount: '0',
        availableToWithdraw: '',
      },
    ],
  });

  // Margin balance = strictly USDT equity (210), NOT 5200
  assert.equal(res.marginBalance, 210);
  // Available = 210 - 60 - 10 - 5 = 135 remaining USDT, NOT 5100
  assert.equal(res.availableBalance, 135);
  assert.equal(res.totalWalletBalance, 200);
});

test('extractUsdtOnlyBalances caps by totalAvailableBalance if cross loss lowers account availability', () => {
  const res = extractUsdtOnlyBalances({
    totalAvailableBalance: '90.00',
    coin: [
      {
        coin: 'USDT',
        walletBalance: '200.00',
        equity: '200.00',
        totalPositionIM: '50.00',
        totalOrderIM: '0',
        locked: '0',
      },
    ],
  });

  assert.equal(res.availableBalance, 90);
});

test('matchNewsToSymbols accurately matches active entry coins and avoids false word substrings', () => {
  const xml = `
    <rss><channel>
      <item>
        <title>Ethereum Pectra upgrade triggers ETH breakout above $3,000</title>
        <link>https://example.com/1</link>
        <description><![CDATA[<p>ETH rally continues with strong ETF inflow.</p>]]></description>
        <pubDate>Thu, 03 Dec 2026 18:00:00 GMT</pubDate>
      </item>
      <item>
        <title>Whether central banks cut rates remains uncertain</title>
        <link>https://example.com/2</link>
        <description>Macro policy method discussion without crypto tickers.</description>
        <pubDate>Thu, 03 Dec 2026 17:00:00 GMT</pubDate>
      </item>
      <item>
        <title>Starknet announces STRK staking v2</title>
        <link>https://example.com/3</link>
        <description>STRK holders gain new incentives.</description>
        <pubDate>Thu, 03 Dec 2026 16:00:00 GMT</pubDate>
      </item>
    </channel></rss>
  `;

  const parsed = parseRssItems(xml, 'COINTELEGRAPH', 'CoinTelegraph');
  assert.equal(parsed.length, 3);

  const matched = matchNewsToSymbols(parsed, ['ETHUSDT', 'STRKUSDT']);
  assert.deepEqual(matched[0].matchedCoins, ['ETH']);
  assert.equal(matched[0].sentiment, 'BULLISH');
  // "Whether" and "method" must NOT match ETH!
  assert.deepEqual(matched[1].matchedCoins, []);
  assert.deepEqual(matched[2].matchedCoins, ['STRK']);
});
