'use client';

import React from 'react';
import { fmtIdrApprox } from '@/lib/format';

export function LiveDotLogo({ active = true }: { active?: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 32 32"
      width={16}
      height={16}
      className={`${active ? 'live-dot' : ''} shrink-0 rounded-full`}
    >
      <circle cx="16" cy="16" r="16" fill={active ? 'var(--good)' : 'var(--bad)'} />
      <path
        d="M16 6v20M20.5 11c-.9-1.4-2.6-2.2-4.5-2.2-2.5 0-4.4 1.3-4.4 3.3 0 4.6 9.3 2.5 9.3 7.4 0 2.1-2 3.4-4.7 3.4-2.1 0-3.9-.9-4.8-2.4"
        fill="none"
        stroke="#080808"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Panel({
  title,
  badge,
  error,
  rightSlot,
  children,
}: {
  title: string;
  badge?: string;
  error?: string;
  rightSlot?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="panel flex flex-col">
      <div className="flex items-center justify-between border-b border-border px-5 py-3">
        <h2 className="tag">{title}</h2>
        <div className="flex items-center gap-2">
          {rightSlot}
          {badge && (
            <span className="tag border border-border-strong px-1.5 py-0.5 text-foreground">
              {badge}
            </span>
          )}
        </div>
      </div>
      {error && (
        <p role="status" className="m-4 border border-bad/40 bg-bad/10 px-3 py-2 text-sm">
          {error}
        </p>
      )}
      <div className="flex-1">{children}</div>
    </section>
  );
}

export function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between py-1.5">
      <dt className="tag">{label}</dt>
      <dd className="num text-[13px]">{children}</dd>
    </div>
  );
}

export function IdrApprox({
  value,
  rate,
  signed = false,
  className = '',
}: {
  value: number | null | undefined;
  rate: number | null;
  signed?: boolean;
  className?: string;
}) {
  const formatted = fmtIdrApprox(value, rate, signed);
  if (!formatted) return null;
  return <p className={`num text-[12px] text-muted ${className}`}>{formatted}</p>;
}

export function Banner({
  tone,
  children,
}: {
  tone: 'bad' | 'accent';
  children: React.ReactNode;
}) {
  return (
    <p
      role="status"
      className={`mb-3 border px-4 py-2.5 text-sm ${
        tone === 'bad' ? 'border-bad/40 bg-bad/10' : 'border-accent/40 bg-accent/10'
      }`}
    >
      {children}
    </p>
  );
}

export function EmptyState({ children }: { children: React.ReactNode }) {
  return <p className="tag px-5 py-10 text-center">{children}</p>;
}

export function Meter({
  label,
  value,
  warnAt,
  hint,
}: {
  label: string;
  value: number | null;
  warnAt: number;
  hint?: string;
}) {
  const isWarn = (value ?? 0) > warnAt;
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <span className="tag">{label}</span>
        <span className={`num text-[13px] ${isWarn ? 'text-bad' : ''}`}>
          {value === null ? '-' : `${value.toFixed(2)}%`}
        </span>
      </div>
      <div
        className="mt-3 h-[2px] w-full bg-surface-2"
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value ?? 0}
      >
        <div
          className={`h-full ${isWarn ? 'bg-bad' : 'bg-foreground'}`}
          style={{ width: `${Math.min(100, value ?? 0)}%` }}
        />
      </div>
      {hint && <p className="mt-2 text-[12px] text-muted">{hint}</p>}
    </div>
  );
}

export function SideBadge({ side }: { side: 'LONG' | 'SHORT' }) {
  return (
    <span
      className={`tag border px-1.5 py-0.5 ${
        side === 'LONG' ? 'border-good/50 text-good' : 'border-bad/50 text-bad'
      }`}
    >
      {side === 'LONG' ? 'Long' : 'Short'}
    </span>
  );
}
