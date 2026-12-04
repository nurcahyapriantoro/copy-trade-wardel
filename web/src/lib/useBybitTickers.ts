'use client';

import { useEffect, useRef, useState } from 'react';

export function useBybitTickers(
  streamUrl: string | null,
  symbols: string[],
  field: 'lastPrice' | 'markPrice' = 'markPrice'
) {
  const [prices, setPrices] = useState<Record<string, number>>({});
  const [status, setStatus] = useState<'off' | 'connecting' | 'live'>('off');
  const bufferRef = useRef<Record<string, number>>({});
  const key = [...new Set(symbols.filter(Boolean))].sort().join(',');

  useEffect(() => {
    if (!key || !streamUrl) {
      setStatus('off');
      return;
    }

    const list = key.split(',');
    let ws: WebSocket | null = null;
    let pingTimer: ReturnType<typeof setInterval> | undefined;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    let stopped = false;

    const connect = () => {
      setStatus('connecting');
      try {
        ws = new WebSocket(streamUrl);
      } catch {
        setStatus('off');
        return;
      }

      ws.onopen = () => {
        attempt = 0;
        setStatus('live');
        for (let i = 0; i < list.length; i += 10) {
          ws?.send(
            JSON.stringify({
              op: 'subscribe',
              args: list.slice(i, i + 10).map((s) => `tickers.${s}`),
            })
          );
        }
        pingTimer = setInterval(() => {
          ws?.send(JSON.stringify({ op: 'ping' }));
        }, 20_000);
      };

      ws.onmessage = (ev) => {
        try {
          const parsed = JSON.parse(ev.data);
          const d = parsed?.data;
          const val = parseFloat(d?.[field] ?? d?.lastPrice);
          if (d?.symbol && Number.isFinite(val)) {
            bufferRef.current[d.symbol] = val;
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = () => {
        if (pingTimer) clearInterval(pingTimer);
        if (!stopped) {
          setStatus('off');
          attempt += 1;
          reconnectTimer = setTimeout(connect, Math.min(30_000, 1000 * 2 ** attempt));
        }
      };

      ws.onerror = () => ws?.close();
    };

    connect();

    const flushTimer = setInterval(() => {
      if (Object.keys(bufferRef.current).length === 0) return;
      const batch = bufferRef.current;
      bufferRef.current = {};
      setPrices((prev) => ({ ...prev, ...batch }));
    }, 1000);

    return () => {
      stopped = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (pingTimer) clearInterval(pingTimer);
      clearInterval(flushTimer);
      ws?.close();
    };
  }, [streamUrl, key, field]);

  return { prices, status };
}
