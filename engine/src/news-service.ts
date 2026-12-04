import type { NewsFeedStatus, NewsItem, NewsSnapshot } from '../../shared/types.ts';
import type { BybitBroker } from './bybit-broker.ts';

const COIN_ALIASES: Record<string, string[]> = {
  BTC: ['Bitcoin', 'BTC'],
  ETH: ['Ethereum', 'Ether', 'ETH'],
  SOL: ['Solana', 'SOL'],
  XRP: ['Ripple', 'XRP'],
  BNB: ['Binance Coin', 'BNB'],
  DOGE: ['Dogecoin', 'DOGE'],
  ADA: ['Cardano', 'ADA'],
  AVAX: ['Avalanche', 'AVAX'],
  DOT: ['Polkadot', 'DOT'],
  LINK: ['Chainlink', 'LINK'],
  LTC: ['Litecoin', 'LTC'],
  BCH: ['Bitcoin Cash', 'BCH'],
  ZEC: ['Zcash', 'ZEC'],
  STRK: ['Starknet', 'STRK'],
  ARB: ['Arbitrum', 'ARB'],
  OP: ['Optimism', 'OP'],
  SUI: ['Sui', 'SUI'],
  APT: ['Aptos', 'APT'],
  NEAR: ['NEAR Protocol', 'NEAR'],
  TON: ['Toncoin', 'TON'],
  TRX: ['Tron', 'TRX'],
  ATOM: ['Cosmos', 'ATOM'],
  UNI: ['Uniswap', 'UNI'],
  AAVE: ['Aave', 'AAVE'],
  INJ: ['Injective', 'INJ'],
  TIA: ['Celestia', 'TIA'],
  SEI: ['Sei', 'SEI'],
  PEPE: ['Pepe', 'PEPE'],
  WIF: ['dogwifhat', 'WIF'],
  SHIB: ['Shiba Inu', 'SHIB'],
  FIL: ['Filecoin', 'FIL'],
  ICP: ['Internet Computer', 'ICP'],
  RNDR: ['Render', 'RNDR'],
  RENDER: ['Render', 'RENDER'],
  FET: ['Fetch.ai', 'ASI', 'FET'],
  TAO: ['Bittensor', 'TAO'],
  HYPE: ['Hyperliquid', 'HYPE'],
  XMR: ['Monero', 'XMR'],
  PAXG: ['PAX Gold', 'Gold', 'PAXG'],
};

const BULLISH_WORDS = [
  'surge',
  'rally',
  'breakout',
  'etf inflow',
  'approval',
  'approved',
  'bullish',
  'partnership',
  'upgrade',
  'adoption',
  'all-time high',
  'ath',
  'soar',
  'accumulate',
  'launch',
  'listing',
];

const BEARISH_WORDS = [
  'crash',
  'plunge',
  'hack',
  'exploit',
  'delist',
  'lawsuit',
  'sec ',
  'bearish',
  'liquidation',
  'dump',
  'drop',
  'suspend',
  'vulnerability',
  'ban',
  'outage',
  'bankrupt',
];

export function extractBaseCoin(symbol: string): string {
  return symbol
    .toUpperCase()
    .replace(/^(10000|1000)/, '')
    .replace(/(USDT|USDC|USD|PERP)$/, '');
}

function decodeEntities(str: string): string {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)));
}

function stripHtml(raw: string): string {
  return decodeEntities(raw)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTag(block: string, tagName: string): string {
  const re = new RegExp(`<${tagName}[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const m = block.match(re);
  return m ? m[1].trim() : '';
}

function extractAllTags(block: string, tagName: string): string[] {
  const re = new RegExp(`<${tagName}[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'gi');
  const out: string[] = [];
  for (const m of block.matchAll(re)) {
    const clean = stripHtml(m[1]);
    if (clean) out.push(clean);
  }
  return out;
}

export function parseRssItems(
  xml: string,
  source: NewsItem['source'],
  sourceLabel: string
): Omit<NewsItem, 'matchedSymbols' | 'matchedCoins'>[] {
  const items: Omit<NewsItem, 'matchedSymbols' | 'matchedCoins'>[] = [];
  const itemMatches = xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi);
  for (const m of itemMatches) {
    const block = m[1];
    const title = stripHtml(extractTag(block, 'title'));
    const link = stripHtml(extractTag(block, 'link'));
    const descRaw = extractTag(block, 'description') || extractTag(block, 'content:encoded');
    const summary = stripHtml(descRaw).slice(0, 600);
    const pubRaw = stripHtml(extractTag(block, 'pubDate'));
    const publishedAt = pubRaw ? Date.parse(pubRaw) || Date.now() : Date.now();
    const tags = extractAllTags(block, 'category').slice(0, 5);

    if (!title) continue;
    items.push({
      id: `${source}:${link || title}`,
      source,
      sourceLabel,
      title,
      summary,
      url: link || '#',
      publishedAt,
      sentiment: detectSentiment(`${title} ${summary}`),
      tags,
    });
  }
  return items;
}

export function detectSentiment(text: string): NewsItem['sentiment'] {
  const lower = text.toLowerCase();
  let bull = 0;
  let bear = 0;
  for (const w of BULLISH_WORDS) if (lower.includes(w)) bull += 1;
  for (const w of BEARISH_WORDS) if (lower.includes(w)) bear += 1;
  if (bull > bear) return 'BULLISH';
  if (bear > bull) return 'BEARISH';
  return 'NEUTRAL';
}

export function matchNewsToSymbols(
  items: Omit<NewsItem, 'matchedSymbols' | 'matchedCoins'>[],
  activeSymbols: string[]
): NewsItem[] {
  const uniqueSymbols = [...new Set(activeSymbols.map((s) => s.toUpperCase()))];

  return items.map((item) => {
    const hay = `${item.title} ${item.summary} ${item.tags.join(' ')}`;
    const matchedSymbols: string[] = [];
    const matchedCoinsSet = new Set<string>();

    for (const sym of uniqueSymbols) {
      const coin = extractBaseCoin(sym);
      const aliases = COIN_ALIASES[coin] ?? [coin];
      const hit = aliases.some((alias) => {
        if (alias.length <= 4 && alias === alias.toUpperCase()) {
          // Ticker: require exact uppercase boundary or $TICKER or TICKERUSDT
          const esc = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const re = new RegExp(`(?:\\b|\\$)${esc}(?:USDT|USDC)?\\b`);
          return re.test(hay);
        }
        const esc = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(`\\b${esc}\\b`, 'i').test(hay);
      });

      if (hit) {
        matchedSymbols.push(sym);
        matchedCoinsSet.add(coin);
      }
    }

    return {
      ...item,
      matchedSymbols,
      matchedCoins: [...matchedCoinsSet],
    };
  });
}

const RSS_FEEDS: Array<{
  source: NewsItem['source'];
  label: string;
  url: string;
}> = [
  { source: 'COINTELEGRAPH', label: 'CoinTelegraph', url: 'https://cointelegraph.com/rss' },
  {
    source: 'COINDESK',
    label: 'CoinDesk',
    url: 'https://www.coindesk.com/arc/outboundfeeds/rss/',
  },
  { source: 'DECRYPT', label: 'Decrypt', url: 'https://decrypt.co/feed' },
  { source: 'THEBLOCK', label: 'The Block', url: 'https://www.theblock.co/rss.xml' },
];

export class CoinNewsService {
  private bybitBroker: BybitBroker;
  private rawItems: Omit<NewsItem, 'matchedSymbols' | 'matchedCoins'>[] = [];
  private statuses: NewsFeedStatus[] = [];
  private lastFetchedAt: number | null = null;
  private activeSymbols: string[] = [];
  private inFlight: Promise<NewsSnapshot> | null = null;

  constructor(bybitBroker: BybitBroker) {
    this.bybitBroker = bybitBroker;
  }

  setActiveSymbols(symbols: string[]): void {
    this.activeSymbols = [...new Set(symbols.map((s) => s.toUpperCase()))];
  }

  getSnapshot(): NewsSnapshot {
    const matched = matchNewsToSymbols(this.rawItems, this.activeSymbols);
    matched.sort((a, b) => {
      const aRel = a.matchedSymbols.length > 0 ? 1 : 0;
      const bRel = b.matchedSymbols.length > 0 ? 1 : 0;
      if (aRel !== bRel) return bRel - aRel;
      return b.publishedAt - a.publishedAt;
    });

    return {
      lastFetchedAt: this.lastFetchedAt,
      activeSymbols: this.activeSymbols,
      statuses: this.statuses,
      items: matched.slice(0, 80),
    };
  }

  async refresh(force = false): Promise<NewsSnapshot> {
    if (!force && this.lastFetchedAt && Date.now() - this.lastFetchedAt < 45_000) {
      return this.getSnapshot();
    }
    if (this.inFlight) return this.inFlight;

    this.inFlight = (async () => {
      const nextItems: Omit<NewsItem, 'matchedSymbols' | 'matchedCoins'>[] = [];
      const nextStatuses: NewsFeedStatus[] = [];

      // 1. Official Bybit Announcements (/v5/announcements/index)
      try {
        const anns = await this.bybitBroker.getAnnouncements(50);
        const mapped = anns.map((a) => ({
          id: `BYBIT_ANNOUNCEMENT:${a.url}:${a.publishTime}`,
          source: 'BYBIT_ANNOUNCEMENT' as const,
          sourceLabel: `Bybit · ${a.typeTitle}`,
          title: a.title,
          summary: a.description,
          url: a.url,
          publishedAt: a.publishTime,
          sentiment: detectSentiment(`${a.title} ${a.description}`),
          tags: a.tags.slice(0, 4),
        }));
        nextItems.push(...mapped);
        nextStatuses.push({ source: 'Bybit Announcements', ok: true, count: mapped.length });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        nextStatuses.push({ source: 'Bybit Announcements', ok: false, count: 0, error: msg });
      }

      // 2. Public Crypto News RSS feeds
      await Promise.all(
        RSS_FEEDS.map(async (feed) => {
          try {
            const res = await fetch(feed.url, {
              headers: { 'User-Agent': 'CopyTradeWardel-NewsReader/1.0' },
              signal: AbortSignal.timeout(7000),
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const xml = await res.text();
            const parsed = parseRssItems(xml, feed.source, feed.label).slice(0, 25);
            nextItems.push(...parsed);
            nextStatuses.push({ source: feed.label, ok: true, count: parsed.length });
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            nextStatuses.push({ source: feed.label, ok: false, count: 0, error: msg });
          }
        })
      );

      if (nextItems.length > 0) {
        this.rawItems = nextItems;
      }
      this.statuses = nextStatuses;
      this.lastFetchedAt = Date.now();
      return this.getSnapshot();
    })();

    try {
      return await this.inFlight;
    } finally {
      this.inFlight = null;
    }
  }
}
