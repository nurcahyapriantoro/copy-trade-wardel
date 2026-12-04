'use client';

import React, { useState } from 'react';
import type { ComparisonRow, Side } from '@shared/types';
import { fmtPrice, fmtUsd, pnlColor } from '@/lib/format';
import { EmptyState, Panel, SideBadge } from './Panel';

export function MasterComparisonPanel({
  rows,
  onForceSync,
}: {
  rows: ComparisonRow[];
  onForceSync: (symbol: string, side: Side) => Promise<void>;
}) {
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const handleForce = async (row: ComparisonRow) => {
    setBusyKey(row.key);
    try {
      await onForceSync(row.symbol, row.side);
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <Panel
      title="Master (Wardell) vs Your Account · 1:1 Sync"
      badge={`${rows.length} tracked`}
    >
      {rows.length === 0 ? (
        <EmptyState>Belum ada posisi terbuka di Master maupun akun Anda.</EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="num w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left">
                <th className="tag px-5 py-3 font-normal">Pair</th>
                <th className="tag px-5 py-3 text-right font-normal">Entry (Master / Ours)</th>
                <th className="tag px-5 py-3 text-right font-normal">Take Profit (Exact)</th>
                <th className="tag px-5 py-3 text-right font-normal">Stop Loss (Exact)</th>
                <th className="tag px-5 py-3 text-right font-normal">Margin % (Master / Ours)</th>
                <th className="tag px-5 py-3 text-right font-normal">Sync Status</th>
                <th className="tag px-5 py-3 text-right font-normal">Action</th>
              </tr>
            </thead>
            <tbody className="text-[13px]">
              {rows.map((r) => {
                const status = r.mirror?.status ?? (r.ours ? 'SYNCED' : 'SKIPPED_DEVIATION');
                const statusTone =
                  status === 'SYNCED'
                    ? 'border-good/50 text-good'
                    : status === 'PENDING_LIMIT'
                      ? 'border-accent/50 text-accent'
                      : 'border-bad/50 text-bad';
                return (
                  <tr key={r.key} className="border-b border-border last:border-0">
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-2">
                        <span className="text-[14px]">{r.symbol}</span>
                        <SideBadge side={r.side} />
                      </div>
                      {r.mirror?.skipReason && status !== 'SYNCED' && (
                        <p className="mt-1 max-w-[260px] text-[11px] leading-snug text-muted">
                          {r.mirror.skipReason}
                        </p>
                      )}
                    </td>

                    <td className="px-5 py-3 text-right">
                      <div>
                        <span className="text-muted">{r.master ? fmtPrice(r.master.entryPrice) : '-'}</span>
                        {' / '}
                        <span>{r.ours ? fmtPrice(r.ours.entryPrice) : '-'}</span>
                      </div>
                      {r.entryDeviationPct !== null && (
                        <div className={`text-[11px] ${pnlColor(-Math.abs(r.entryDeviationPct))}`}>
                          dev {r.entryDeviationPct >= 0 ? '+' : ''}
                          {r.entryDeviationPct.toFixed(3)}%
                        </div>
                      )}
                    </td>

                    <td className="px-5 py-3 text-right">
                      <div className="text-good">
                        {r.master?.takeProfit ? fmtPrice(r.master.takeProfit) : 'No TP'}
                      </div>
                      <div className="text-[11px] text-muted">
                        Ours: {r.ours ? (r.ours.takeProfit ? fmtPrice(r.ours.takeProfit) : 'No TP') : '-'}
                        {r.ours && r.master && (
                          <span className={`ml-1.5 ${r.tpExactMatch ? 'text-good' : 'text-bad'}`}>
                            {r.tpExactMatch ? '✓ EXACT' : '≠ DIFF'}
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="px-5 py-3 text-right">
                      <div className="text-bad">
                        {r.master?.stopLoss ? fmtPrice(r.master.stopLoss) : 'No SL'}
                      </div>
                      <div className="text-[11px] text-muted">
                        Ours: {r.ours ? (r.ours.stopLoss ? fmtPrice(r.ours.stopLoss) : 'No SL') : '-'}
                        {r.ours && r.master && (
                          <span className={`ml-1.5 ${r.slExactMatch ? 'text-good' : 'text-bad'}`}>
                            {r.slExactMatch ? '✓ EXACT' : '≠ DIFF'}
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="px-5 py-3 text-right">
                      <div>
                        {r.masterMarginPct !== null ? `${r.masterMarginPct.toFixed(2)}%` : '-'}
                        {' / '}
                        {r.ourMarginPct !== null ? `${r.ourMarginPct.toFixed(2)}%` : '-'}
                      </div>
                      <div className="text-[11px] text-muted">
                        {r.ours ? fmtUsd(r.ours.initialMargin) : '-'}
                      </div>
                    </td>

                    <td className="px-5 py-3 text-right">
                      <span className={`tag border px-1.5 py-0.5 ${statusTone}`}>{status}</span>
                    </td>

                    <td className="px-5 py-3 text-right">
                      {r.master && !r.ours ? (
                        <button
                          type="button"
                          disabled={busyKey === r.key}
                          onClick={() => handleForce(r)}
                          className="tag border border-accent/60 bg-accent/10 px-2.5 py-1 text-foreground hover:bg-accent/20 disabled:opacity-50"
                        >
                          {busyKey === r.key ? 'Syncing…' : 'Force Sync'}
                        </button>
                      ) : (
                        <span className="tag text-faint">—</span>
                      )}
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
