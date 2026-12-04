'use client';

import React from 'react';
import type { ExecutionLogEntry } from '@shared/types';
import { fmtDate } from '@/lib/format';
import { EmptyState, Panel } from './Panel';

export function ExecutionLogPanel({ logs }: { logs: ExecutionLogEntry[] }) {
  return (
    <Panel title="Execution & Sync Logs" badge={`${logs.length} events`}>
      {logs.length === 0 ? (
        <EmptyState>Belum ada aktivitas eksekusi.</EmptyState>
      ) : (
        <div className="max-h-[300px] overflow-y-auto">
          <table className="num w-full text-[12.5px]">
            <thead>
              <tr className="border-b border-border text-left">
                <th className="tag px-5 py-2.5 font-normal">Time</th>
                <th className="tag px-4 py-2.5 font-normal">Mode</th>
                <th className="tag px-4 py-2.5 font-normal">Action</th>
                <th className="tag px-4 py-2.5 font-normal">Pair</th>
                <th className="tag px-4 py-2.5 font-normal">Status</th>
                <th className="tag px-5 py-2.5 font-normal">Details</th>
                <th className="tag px-5 py-2.5 text-right font-normal">Latency</th>
              </tr>
            </thead>
            <tbody>
              {logs.map((l, i) => {
                const tone =
                  l.status === 'OK'
                    ? 'text-good'
                    : l.status === 'SKIPPED'
                      ? 'text-muted'
                      : 'text-bad';
                return (
                  <tr key={l.id ?? `${l.timestamp}-${i}`} className="border-b border-border last:border-0">
                    <td className="whitespace-nowrap px-5 py-2.5 text-muted">
                      {fmtDate(l.timestamp)}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="tag">{l.mode}</span>
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="tag text-foreground">{l.action}</span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5">
                      {l.symbol} {l.side !== '-' ? `· ${l.side}` : ''}
                    </td>
                    <td className={`px-4 py-2.5 ${tone}`}>{l.status}</td>
                    <td className="px-5 py-2.5 text-muted">{l.message}</td>
                    <td className="whitespace-nowrap px-5 py-2.5 text-right text-muted">
                      {l.latencyMs != null ? `${l.latencyMs}ms` : '-'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
