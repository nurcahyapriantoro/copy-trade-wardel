'use client';

import React from 'react';
import type { Position, Side } from '@shared/types';
import {
  fmtAgo,
  fmtDate,
  fmtPct,
  fmtPrice,
  fmtSignedUsd,
  fmtUsd,
  pnlColor,
} from '@/lib/format';
import { Row, SideBadge } from './Panel';

export interface LivePosition extends Position {
  liveMark: number;
  livePnl: number;
  roePct: number | null;
}

function formatLeverage(p: Position): string {
  const m = p.marginType === 'ISOLATED' ? 'Isolated' : p.marginType === 'CROSS' ? 'Cross' : '';
  const l = p.leverage ? `${p.leverage}x` : '';
  return [m, l].filter(Boolean).join(' · ');
}

export function PositionsTable({
  positions,
  now,
  onClosePosition,
  readOnly = false,
}: {
  positions: LivePosition[];
  now: number;
  onClosePosition?: (symbol: string, side: Side) => Promise<void>;
  readOnly?: boolean;
}) {
  return (
    <>
      <div className="md:hidden">
        {positions.map((p) => (
          <div key={`${p.symbol}-${p.side}`} className="border-b border-border px-5 py-4 last:border-0">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[15px] font-normal">{p.symbol}</span>
                  <SideBadge side={p.side} />
                </div>
                <p className="tag mt-1.5">{formatLeverage(p)}</p>
              </div>
              <div className={`num text-right text-[15px] ${pnlColor(p.livePnl)}`}>
                {fmtSignedUsd(p.livePnl)}
                <div className="text-xs">{fmtPct(p.roePct)}</div>
              </div>
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-x-6">
              <Row label="Value">{fmtUsd(p.size * p.liveMark)}</Row>
              <Row label="Entry">{fmtPrice(p.entryPrice)}</Row>
              <Row label="Mark">{fmtPrice(p.liveMark)}</Row>
              <Row label="Margin">{fmtUsd(p.initialMargin)}</Row>
              <Row label="Liquidation">{fmtPrice(p.liquidationPrice)}</Row>
              <Row label="Take profit">{p.takeProfit ? fmtPrice(p.takeProfit) : '-'}</Row>
              <Row label="Stop loss">{p.stopLoss ? fmtPrice(p.stopLoss) : '-'}</Row>
              <Row label="Opened">{p.openedAt === null ? 'Over 7 days' : fmtDate(p.openedAt)}</Row>
            </dl>
            {!readOnly && onClosePosition && (
              <div className="mt-3 flex justify-end">
                <button
                  type="button"
                  onClick={() => onClosePosition(p.symbol, p.side)}
                  className="tag border border-bad/50 px-2.5 py-1 text-bad hover:bg-bad/10"
                >
                  Close Position
                </button>
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="hidden overflow-x-auto md:block">
        <table className="num w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left">
              <th className="tag px-5 py-3 font-normal">Pair</th>
              <th className="tag px-5 py-3 text-right font-normal">Value</th>
              <th className="tag px-5 py-3 text-right font-normal">Entry</th>
              <th className="tag px-5 py-3 text-right font-normal">Mark</th>
              <th className="tag px-5 py-3 text-right font-normal">Liquidation</th>
              <th className="tag px-5 py-3 text-right font-normal">TP / SL</th>
              <th className="tag px-5 py-3 text-right font-normal">Margin</th>
              <th className="tag px-5 py-3 text-right font-normal">Opened</th>
              <th className="tag px-5 py-3 text-right font-normal">PnL (ROE)</th>
              {!readOnly && onClosePosition && (
                <th className="tag px-5 py-3 text-right font-normal">Action</th>
              )}
            </tr>
          </thead>
          <tbody className="text-[13.5px]">
            {positions.map((p) => (
              <tr key={`${p.symbol}-${p.side}`} className="border-b border-border last:border-0">
                <td className="px-5 py-3.5">
                  <div className="flex items-center gap-2">
                    <span className="text-[15px] font-normal">{p.symbol}</span>
                    <SideBadge side={p.side} />
                  </div>
                  <p className="tag mt-1">{formatLeverage(p)}</p>
                </td>
                <td className="px-5 py-3.5 text-right">{fmtUsd(p.size * p.liveMark)}</td>
                <td className="px-5 py-3.5 text-right">{fmtPrice(p.entryPrice)}</td>
                <td className="px-5 py-3.5 text-right">{fmtPrice(p.liveMark)}</td>
                <td className="px-5 py-3.5 text-right">{fmtPrice(p.liquidationPrice)}</td>
                <td className="px-5 py-3.5 text-right">
                  <span className={p.takeProfit ? 'text-good' : 'text-faint'}>
                    {p.takeProfit ? fmtPrice(p.takeProfit) : 'No TP'}
                  </span>
                  <div className={`text-xs ${p.stopLoss ? 'text-bad' : 'text-faint'}`}>
                    {p.stopLoss ? fmtPrice(p.stopLoss) : 'No SL'}
                  </div>
                </td>
                <td className="px-5 py-3.5 text-right">{fmtUsd(p.initialMargin)}</td>
                <td className="px-5 py-3.5 text-right">
                  {p.openedAt === null ? (
                    <span className="text-muted">Over 7 days</span>
                  ) : (
                    <>
                      {fmtDate(p.openedAt)}
                      <div className="text-xs text-muted">{fmtAgo(p.openedAt, now)}</div>
                    </>
                  )}
                </td>
                <td className={`px-5 py-3.5 text-right font-normal ${pnlColor(p.livePnl)}`}>
                  {fmtSignedUsd(p.livePnl)}
                  <div className="text-xs">{fmtPct(p.roePct)}</div>
                </td>
                {!readOnly && onClosePosition && (
                  <td className="px-5 py-3.5 text-right">
                    <button
                      type="button"
                      onClick={() => onClosePosition(p.symbol, p.side)}
                      className="tag border border-border px-2 py-1 text-muted hover:border-bad/60 hover:text-bad"
                    >
                      Close
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
