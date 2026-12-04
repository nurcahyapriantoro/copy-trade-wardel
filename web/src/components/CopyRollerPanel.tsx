'use client';

import React, { useState } from 'react';
import type { CopySettings, EngineHealth } from '@shared/types';

export function CopyRollerPanel({
  settings,
  health,
  onToggleEnabled,
  onSwitchMode,
  onResetPaper,
  onOpenSettings,
}: {
  settings: CopySettings;
  health: EngineHealth;
  onToggleEnabled: () => Promise<void>;
  onSwitchMode: (mode: 'PAPER' | 'LIVE') => Promise<void>;
  onResetPaper: () => Promise<void>;
  onOpenSettings: () => void;
}) {
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="px-5 pt-5 pb-6">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="relative z-10 flex h-[24px] w-full items-center justify-center rounded-full shadow-[0_3px_8px_rgba(0,0,0,0.6)]"
        style={{
          background: 'linear-gradient(to bottom, #7c7c7c, #efefef 35%, #cfcfcf 65%, #5e5e5e)',
        }}
      >
        <span className="absolute inset-y-0 left-0 w-[10px] rounded-l-full bg-[#3f3f3f]" aria-hidden="true" />
        <span className="absolute inset-y-0 right-0 w-[10px] rounded-r-full bg-[#3f3f3f]" aria-hidden="true" />
        <span className="tag font-semibold" style={{ color: '#141414' }}>
          {open ? 'Roll it up ↑' : 'Copy Controls ↓'}
        </span>
      </button>

      {open && (
        <div
          className="mx-2 border-x border-[#2c2c2c] px-4 pt-4 pb-6"
          style={{
            clipPath: 'polygon(0 0, 100% 0, 100% 100%, 50% calc(100% - 14px), 0 100%)',
            backgroundColor: '#1a1a1a',
            backgroundImage:
              'repeating-linear-gradient(90deg, rgba(255,255,255,0.025) 0 1px, transparent 1px 3px), linear-gradient(90deg, rgba(0,0,0,0.35), rgba(255,255,255,0.04) 50%, rgba(0,0,0,0.35))',
          }}
        >
          <p
            className="text-center text-[30px] leading-none tracking-[0.04em]"
            style={{ fontFamily: 'var(--font-banner-face), var(--font-display-face), sans-serif' }}
          >
            Copy Engine
          </p>

          <div className="mt-3 space-y-2.5 text-[12px]">
            <div className="flex items-center justify-between">
              <span className="tag">Auto Copy</span>
              <button
                type="button"
                disabled={busy}
                onClick={() => run(onToggleEnabled)}
                className={`tag border px-2 py-0.5 transition-colors ${
                  settings.enabled
                    ? 'border-good/60 bg-good/15 text-good'
                    : 'border-bad/60 bg-bad/15 text-bad'
                }`}
              >
                {settings.enabled ? 'ACTIVE' : 'PAUSED'}
              </button>
            </div>

            <div className="flex items-center justify-between">
              <span className="tag">Execution</span>
              <div className="flex border border-border">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => run(() => onSwitchMode('PAPER'))}
                  className={`tag px-2 py-0.5 ${
                    settings.mode === 'PAPER' ? 'bg-accent/20 text-foreground' : 'text-muted'
                  }`}
                >
                  Paper
                </button>
                <button
                  type="button"
                  disabled={busy || !health.hasBybitCredentials}
                  title={
                    health.hasBybitCredentials
                      ? 'Switch to Bybit Live execution'
                      : 'Isi Bybit API Key terlebih dahulu'
                  }
                  onClick={() => run(() => onSwitchMode('LIVE'))}
                  className={`tag px-2 py-0.5 ${
                    settings.mode === 'LIVE'
                      ? 'bg-good/20 text-good'
                      : 'text-muted disabled:opacity-40'
                  }`}
                >
                  Live
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between">
              <span className="tag">Pool Rule</span>
              <span className="tag border border-good/50 px-1.5 py-0.5 text-good">
                USDT ONLY (100%)
              </span>
            </div>

            <div className="flex items-center justify-between">
              <span className="tag">Sizing</span>
              <span className="num text-foreground">
                {settings.sizingMode === 'PROPORTIONAL_MARGIN'
                  ? `Prop ×${settings.riskMultiplier}`
                  : settings.sizingMode === 'RISK_TO_SL'
                    ? `Risk ${settings.riskPerTradePct}%`
                    : `Fixed $${settings.fixedMarginUsdt}`}
              </span>
            </div>

            <div className="flex items-center justify-between">
              <span className="tag">Watcher</span>
              <span
                className={`tag ${
                  health.watcherStatus === 'CONNECTED' ? 'text-good' : 'text-bad'
                }`}
              >
                {health.watcherStatus}
                {health.watcherLatencyMs ? ` · ${health.watcherLatencyMs}ms` : ''}
              </span>
            </div>
          </div>

          <div className="mt-4 flex flex-col gap-1.5">
            <button
              type="button"
              onClick={onOpenSettings}
              className="tag w-full border border-border-strong bg-background/60 px-3 py-1.5 text-foreground hover:border-foreground"
            >
              Risk & Bybit API →
            </button>
            {settings.mode === 'PAPER' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => run(onResetPaper)}
                className="tag w-full border border-border px-3 py-1 text-muted hover:border-border-strong hover:text-foreground"
              >
                Reset Paper Wallet
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
