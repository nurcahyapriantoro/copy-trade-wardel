'use client';

import React, { useMemo, useState } from 'react';
import { fmtUsd } from '@/lib/format';
import { IdrApprox } from './Panel';

export interface AllocSlice {
  key: string;
  label: string;
  value: number;
  share: number;
  color: string;
}

const ARC_DOTS = (() => {
  const dots: Array<{ x: number; y: number; a: number }> = [];
  for (let ring = 0; ring < 10; ring++) {
    const r = 112 + (172 * ring) / 9;
    const count = Math.floor((Math.PI * r) / 19);
    for (let i = 0; i <= count; i++) {
      const a = Math.PI - (Math.PI * i) / count;
      dots.push({ x: 300 + r * Math.cos(a), y: 300 - r * Math.sin(a), a });
    }
  }
  return dots.sort((a, b) => b.a - a.a);
})();

export function AllocationArcChart({
  slices,
  total,
  rate,
}: {
  slices: AllocSlice[];
  total: number;
  rate: number | null;
}) {
  const [hovered, setHovered] = useState<string | null>(null);

  const mapped = useMemo(() => {
    const n = ARC_DOTS.length;
    const raw = slices.map((s) => s.share * n);
    const counts = raw.map(Math.floor);
    let rem = n - counts.reduce((a, b) => a + b, 0);
    raw
      .map((v, i) => ({ i, frac: v - Math.floor(v) }))
      .sort((a, b) => b.frac - a.frac)
      .forEach(({ i }) => {
        if (rem > 0) {
          counts[i] += 1;
          rem -= 1;
        }
      });

    const arr: Array<AllocSlice | null> = [];
    slices.forEach((s, i) => {
      for (let k = 0; k < counts[i]; k++) arr.push(s);
    });
    while (arr.length < n) arr.push(null);
    return arr;
  }, [slices]);

  const activeSlice = slices.find((s) => s.key === hovered) ?? null;

  if (slices.length === 0) {
    return <p className="tag mt-10 text-center">No assets to show yet.</p>;
  }

  return (
    <div className="mt-6 flex flex-1 flex-col justify-end">
      <p className="tag mb-2">Asset allocation</p>
      <div className="relative mx-auto w-full max-w-[640px]">
        <svg
          viewBox="0 0 600 318"
          className="w-full"
          role="img"
          aria-label={`Wallet allocation: ${slices
            .map((s) => `${s.label} ${(100 * s.share).toFixed(1)}%`)
            .join(', ')}`}
          onMouseLeave={() => setHovered(null)}
        >
          {ARC_DOTS.map((pt, idx) => {
            const slice = mapped[idx];
            const dimmed = hovered !== null && slice?.key !== hovered;
            return (
              <circle
                key={idx}
                cx={pt.x}
                cy={pt.y}
                r={3.7}
                fill={slice ? slice.color : 'transparent'}
                stroke={slice ? 'none' : '#2a2a2a'}
                opacity={dimmed ? 0.15 : 1}
                onMouseEnter={() => slice && setHovered(slice.key)}
                style={{ transition: 'opacity 120ms' }}
              />
            );
          })}
        </svg>

        <div className="mt-3 flex flex-col items-center text-center sm:pointer-events-none sm:absolute sm:inset-x-0 sm:bottom-1 sm:mt-0">
          {activeSlice ? (
            <>
              <span className="text-2xl font-normal tracking-tight">{activeSlice.label}</span>
              <span className="num mt-1 text-[13px] text-muted">
                {(100 * activeSlice.share).toFixed(1)}% · {fmtUsd(activeSlice.value)}
              </span>
              <IdrApprox value={activeSlice.value} rate={rate} className="mt-1" />
            </>
          ) : (
            <>
              <span className="num display text-[26px]">{fmtUsd(total)}</span>
              <IdrApprox value={total} rate={rate} className="mt-1.5" />
              <span className="tag mt-1.5">Total asset value</span>
            </>
          )}
        </div>
      </div>

      <div className="mx-auto mt-5 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 border border-border px-4 py-2.5">
        {slices.map((s) => (
          <button
            key={s.key}
            type="button"
            className="tag flex items-center gap-1.5 text-foreground"
            onMouseEnter={() => setHovered(s.key)}
            onMouseLeave={() => setHovered(null)}
            onFocus={() => setHovered(s.key)}
            onBlur={() => setHovered(null)}
          >
            <span className="size-2 rounded-full" style={{ background: s.color }} aria-hidden="true" />
            {s.label}
            <span className="num text-muted">{(100 * s.share).toFixed(1)}%</span>
          </button>
        ))}
      </div>
    </div>
  );
}
