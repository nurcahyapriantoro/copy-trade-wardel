'use client';

import React, { useMemo, useState } from 'react';
import type { NewsItem, NewsSnapshot } from '@shared/types';
import { fmtAgo, fmtDate } from '@/lib/format';
import { EmptyState, Panel } from './Panel';

function SentimentBadge({ sentiment }: { sentiment: NewsItem['sentiment'] }) {
  const cls =
    sentiment === 'BULLISH'
      ? 'border-good/50 text-good'
      : sentiment === 'BEARISH'
        ? 'border-bad/50 text-bad'
        : 'border-border-strong text-muted';
  return <span className={`tag border px-1.5 py-0.5 ${cls}`}>{sentiment}</span>;
}

export function CoinNewsPanel({
  news,
  now,
  onRefresh,
}: {
  news: NewsSnapshot;
  now: number;
  onRefresh: () => Promise<void>;
}) {
  const [filter, setFilter] = useState<'RELEVANT' | 'ALL'>('RELEVANT');
  const [coinFilter, setCoinFilter] = useState<string>('ALL');
  const [selected, setSelected] = useState<NewsItem | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const relevantItems = useMemo(
    () => news.items.filter((it) => it.matchedSymbols.length > 0),
    [news.items]
  );

  const displayed = useMemo(() => {
    const base = filter === 'RELEVANT' ? relevantItems : news.items;
    if (coinFilter === 'ALL') return base;
    return base.filter((it) => it.matchedCoins.includes(coinFilter));
  }, [filter, coinFilter, relevantItems, news.items]);

  const activeCoins = useMemo(() => {
    const set = new Set<string>();
    for (const sym of news.activeSymbols) {
      set.add(sym.replace(/^(10000|1000)/, '').replace(/(USDT|USDC|USD|PERP)$/, ''));
    }
    return [...set];
  }, [news.activeSymbols]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  const okFeeds = news.statuses.filter((s) => s.ok).length;
  const bybitStatus = news.statuses.find((s) => s.source === 'Bybit Announcements');

  return (
    <>
      <Panel
        title="Relevant Coin News & Bybit Announcements"
        badge={`${relevantItems.length} relevant · ${okFeeds}/${news.statuses.length} feeds`}
        rightSlot={
          <button
            type="button"
            disabled={refreshing}
            onClick={handleRefresh}
            className="tag border border-border px-2 py-0.5 text-muted hover:border-border-strong hover:text-foreground disabled:opacity-50"
          >
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setFilter('RELEVANT')}
              className={`tag border px-2.5 py-1 ${
                filter === 'RELEVANT'
                  ? 'border-foreground bg-foreground text-background'
                  : 'border-border text-muted hover:text-foreground'
              }`}
            >
              Relevant to Entry ({relevantItems.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setFilter('ALL');
                setCoinFilter('ALL');
              }}
              className={`tag border px-2.5 py-1 ${
                filter === 'ALL'
                  ? 'border-foreground bg-foreground text-background'
                  : 'border-border text-muted hover:text-foreground'
              }`}
            >
              All Feeds ({news.items.length})
            </button>

            {activeCoins.length > 0 && (
              <div className="ml-2 flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setCoinFilter('ALL')}
                  className={`tag border px-2 py-0.5 ${
                    coinFilter === 'ALL'
                      ? 'border-accent/60 bg-accent/15 text-foreground'
                      : 'border-border text-muted'
                  }`}
                >
                  All Coins
                </button>
                {activeCoins.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setCoinFilter(c)}
                    className={`tag border px-2 py-0.5 ${
                      coinFilter === c
                        ? 'border-accent/60 bg-accent/15 text-foreground'
                        : 'border-border text-muted hover:text-foreground'
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
            {news.statuses.map((s) => (
              <span
                key={s.source}
                title={s.error || `${s.count} items`}
                className={`tag border px-1.5 py-0.5 ${
                  s.ok ? 'border-good/40 text-good' : 'border-bad/40 text-bad'
                }`}
              >
                {s.source}: {s.ok ? s.count : 'Blocked/Err'}
              </span>
            ))}
          </div>
        </div>

        {bybitStatus && !bybitStatus.ok && (
          <p className="border-b border-border bg-surface-2/60 px-5 py-2 text-[12px] text-muted">
            Catatan: Bybit Announcements (<code className="text-foreground">/v5/announcements/index</code>) tidak
            dapat dijangkau langsung tanpa DNS/VPN/Proxy dari jaringan lokal, dan API publik Bybit V5 belum
            menyediakan endpoint feed untuk social post ByX. Feed berita kripto (CoinTelegraph, CoinDesk, Decrypt,
            The Block) tetap aktif otomatis.
          </p>
        )}

        {displayed.length === 0 ? (
          <EmptyState>
            {filter === 'RELEVANT'
              ? `Belum ada berita terbaru yang menyebut koin entry aktif (${activeCoins.join(', ') || '-'}). Klik "All Feeds" untuk melihat semua berita.`
              : 'Belum ada berita yang termuat.'}
          </EmptyState>
        ) : (
          <div className="grid divide-y divide-border md:grid-cols-2 md:divide-y-0">
            {displayed.slice(0, 12).map((item) => (
              <article
                key={item.id}
                className="flex flex-col justify-between border-b border-border p-5 transition-colors hover:bg-surface-2/40 md:odd:border-r"
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="tag text-accent">{item.sourceLabel}</span>
                    <div className="flex items-center gap-1.5">
                      {item.matchedCoins.map((c) => (
                        <span
                          key={c}
                          className="tag border border-accent/50 bg-accent/10 px-1.5 py-0.5 text-foreground"
                        >
                          {c}
                        </span>
                      ))}
                      <SentimentBadge sentiment={item.sentiment} />
                    </div>
                  </div>
                  <h3 className="mt-2.5 text-[14.5px] font-medium leading-snug text-foreground">
                    {item.title}
                  </h3>
                  {item.summary && (
                    <p className="mt-1.5 line-clamp-2 text-[12.5px] leading-relaxed text-muted">
                      {item.summary}
                    </p>
                  )}
                </div>

                <div className="mt-3 flex items-center justify-between pt-2">
                  <span className="num text-[11px] text-faint">
                    {fmtDate(item.publishedAt)} · {fmtAgo(item.publishedAt, now)}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSelected(item)}
                      className="tag border border-border-strong px-2.5 py-1 text-foreground hover:border-foreground"
                    >
                      Read →
                    </button>
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noreferrer"
                      className="tag border border-border px-2 py-1 text-muted hover:text-foreground"
                    >
                      Source ↗
                    </a>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </Panel>

      {selected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs">
          <div className="panel max-h-[85vh] w-full max-w-xl overflow-y-auto bg-surface p-6">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="tag text-accent">{selected.sourceLabel}</span>
                <SentimentBadge sentiment={selected.sentiment} />
                {selected.matchedCoins.map((c) => (
                  <span
                    key={c}
                    className="tag border border-accent/50 bg-accent/10 px-1.5 py-0.5 text-foreground"
                  >
                    {c}
                  </span>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="tag border border-border px-2.5 py-1 hover:border-border-strong"
              >
                Close ×
              </button>
            </div>

            <h2 className="mt-4 text-lg font-medium leading-snug text-foreground">
              {selected.title}
            </h2>
            <p className="num mt-1.5 text-xs text-muted">
              {fmtDate(selected.publishedAt)} ({fmtAgo(selected.publishedAt, now)})
            </p>

            <div className="mt-4 border-t border-border pt-4 text-sm leading-relaxed text-muted">
              {selected.summary || 'Ringkasan tidak tersedia. Buka sumber asli untuk membaca penuh.'}
            </div>

            {selected.tags.length > 0 && (
              <div className="mt-4 flex flex-wrap gap-1.5">
                {selected.tags.map((t) => (
                  <span key={t} className="tag border border-border px-2 py-0.5">
                    #{t}
                  </span>
                ))}
              </div>
            )}

            <div className="mt-6 flex justify-end gap-3 border-t border-border pt-4">
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="tag border border-border px-3 py-1.5 hover:border-border-strong"
              >
                Tutup
              </button>
              <a
                href={selected.url}
                target="_blank"
                rel="noreferrer"
                className="tag bg-foreground px-4 py-1.5 text-background"
              >
                Buka Artikel Asli ↗
              </a>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
