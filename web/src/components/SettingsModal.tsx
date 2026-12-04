'use client';

import React, { useState } from 'react';
import type { CopySettings, EngineHealth } from '@shared/types';

export function SettingsModal({
  open,
  initialTab = 'risk',
  settings,
  health,
  onClose,
  onSaveSettings,
  onSaveCredentials,
  onTestCredentials,
}: {
  open: boolean;
  initialTab?: 'risk' | 'api';
  settings: CopySettings;
  health: EngineHealth;
  onClose: () => void;
  onSaveSettings: (patch: Partial<CopySettings>) => Promise<void>;
  onSaveCredentials: (payload: {
    apiKey: string;
    apiSecret: string;
    testnet: boolean;
    baseUrl: string;
    httpsProxy: string;
  }) => Promise<{ ok: boolean; message: string }>;
  onTestCredentials: () => Promise<{ ok: boolean; message: string }>;
}) {
  const [tab, setTab] = useState<'risk' | 'api'>(initialTab);
  const [form, setForm] = useState<CopySettings>(settings);
  const [apiKey, setApiKey] = useState('');
  const [apiSecret, setApiSecret] = useState('');
  const [testnet, setTestnet] = useState(health.bybitTestnet);
  const [baseUrl, setBaseUrl] = useState(health.bybitBaseUrl);
  const [httpsProxy, setHttpsProxy] = useState('');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; msg: string } | null>(null);

  if (!open) return null;

  const submitRisk = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      await onSaveSettings(form);
      setFeedback({ ok: true, msg: 'Pengaturan Risk & Margin berhasil disimpan dan langsung aktif.' });
    } catch (err) {
      setFeedback({ ok: false, msg: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  };

  const submitApi = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const res = await onSaveCredentials({ apiKey, apiSecret, testnet, baseUrl, httpsProxy });
      setFeedback({ ok: res.ok, msg: res.message });
    } catch (err) {
      setFeedback({ ok: false, msg: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleTestExisting = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      const res = await onTestCredentials();
      setFeedback({ ok: res.ok, msg: res.message });
    } catch (err) {
      setFeedback({ ok: false, msg: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs">
      <div className="panel max-h-[90vh] w-full max-w-2xl overflow-y-auto bg-surface">
        <div className="flex items-center justify-between border-b border-border px-5 py-3">
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => {
                setTab('risk');
                setFeedback(null);
              }}
              className={`tag pb-0.5 ${
                tab === 'risk' ? 'border-b border-foreground text-foreground' : 'text-muted'
              }`}
            >
              Margin & Risk Rules
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('api');
                setFeedback(null);
              }}
              className={`tag pb-0.5 ${
                tab === 'api' ? 'border-b border-foreground text-foreground' : 'text-muted'
              }`}
            >
              Bybit API Key
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="tag border border-border px-2.5 py-1 hover:border-border-strong hover:text-foreground"
          >
            Close ×
          </button>
        </div>

        <div className="p-5">
          {feedback && (
            <p
              className={`mb-4 border px-3 py-2 text-sm ${
                feedback.ok
                  ? 'border-good/50 bg-good/10 text-good'
                  : 'border-bad/50 bg-bad/10 text-bad'
              }`}
            >
              {feedback.msg}
            </p>
          )}

          {tab === 'risk' ? (
            <form onSubmit={submitRisk} className="space-y-4 text-sm">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="flex flex-col gap-1.5">
                  <span className="tag">Entry Execution Mode</span>
                  <select
                    value={form.entryMode}
                    onChange={(e) =>
                      setForm({ ...form, entryMode: e.target.value as CopySettings['entryMode'] })
                    }
                    className="border border-border bg-background px-3 py-2 outline-none focus:border-border-strong"
                  >
                    <option value="MARKET_GUARD">Market + Price Deviation Guard (Recommended)</option>
                    <option value="EXACT_LIMIT">Exact Limit Order di Entry Wardell</option>
                    <option value="HYBRID">Hybrid (Limit lalu Market Guard)</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="tag">Max Unfavorable Deviation (%)</span>
                  <input
                    type="number"
                    step="0.05"
                    min="0.05"
                    max="20"
                    value={form.maxUnfavorableDeviationPct}
                    onChange={(e) =>
                      setForm({ ...form, maxUnfavorableDeviationPct: Number(e.target.value) })
                    }
                    className="num border border-border bg-background px-3 py-2 outline-none focus:border-border-strong"
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="tag">Sizing Mode</span>
                  <select
                    value={form.sizingMode}
                    onChange={(e) =>
                      setForm({ ...form, sizingMode: e.target.value as CopySettings['sizingMode'] })
                    }
                    className="border border-border bg-background px-3 py-2 outline-none focus:border-border-strong"
                  >
                    <option value="PROPORTIONAL_MARGIN">Proportional Margin Ratio (Recommended)</option>
                    <option value="RISK_TO_SL">Risk-Based to Master Stop Loss</option>
                    <option value="FIXED_MARGIN">Fixed Margin USDT per Trade</option>
                  </select>
                </label>

                {form.sizingMode === 'PROPORTIONAL_MARGIN' && (
                  <label className="flex flex-col gap-1.5">
                    <span className="tag">Risk Multiplier (1.0 = 1:1 Rasio Margin)</span>
                    <input
                      type="number"
                      step="0.1"
                      min="0.1"
                      max="5"
                      value={form.riskMultiplier}
                      onChange={(e) => setForm({ ...form, riskMultiplier: Number(e.target.value) })}
                      className="num border border-border bg-background px-3 py-2 outline-none focus:border-border-strong"
                    />
                  </label>
                )}

                {form.sizingMode === 'RISK_TO_SL' && (
                  <label className="flex flex-col gap-1.5">
                    <span className="tag">Risk per Trade to SL (% Balance)</span>
                    <input
                      type="number"
                      step="0.25"
                      min="0.25"
                      max="20"
                      value={form.riskPerTradePct}
                      onChange={(e) => setForm({ ...form, riskPerTradePct: Number(e.target.value) })}
                      className="num border border-border bg-background px-3 py-2 outline-none focus:border-border-strong"
                    />
                  </label>
                )}

                {form.sizingMode === 'FIXED_MARGIN' && (
                  <label className="flex flex-col gap-1.5">
                    <span className="tag">Fixed Margin per Trade (USDT)</span>
                    <input
                      type="number"
                      step="1"
                      min="1"
                      value={form.fixedMarginUsdt}
                      onChange={(e) => setForm({ ...form, fixedMarginUsdt: Number(e.target.value) })}
                      className="num border border-border bg-background px-3 py-2 outline-none focus:border-border-strong"
                    />
                  </label>
                )}

                <label className="flex flex-col gap-1.5">
                  <span className="tag">Max Margin per Trade (% Balance)</span>
                  <input
                    type="number"
                    step="1"
                    min="1"
                    max="100"
                    value={form.maxMarginPerTradePct}
                    onChange={(e) =>
                      setForm({ ...form, maxMarginPerTradePct: Number(e.target.value) })
                    }
                    className="num border border-border bg-background px-3 py-2 outline-none focus:border-border-strong"
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="tag">Max Total Margin Usage (% Balance)</span>
                  <input
                    type="number"
                    step="1"
                    min="5"
                    max="95"
                    value={form.maxTotalMarginUsagePct}
                    onChange={(e) =>
                      setForm({ ...form, maxTotalMarginUsagePct: Number(e.target.value) })
                    }
                    className="num border border-border bg-background px-3 py-2 outline-none focus:border-border-strong"
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="tag">Leverage Mode</span>
                  <select
                    value={form.leverageMode}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        leverageMode: e.target.value as CopySettings['leverageMode'],
                      })
                    }
                    className="border border-border bg-background px-3 py-2 outline-none focus:border-border-strong"
                  >
                    <option value="FOLLOW_MASTER">Follow Wardell (with Max Cap)</option>
                    <option value="CUSTOM">Custom Fixed Leverage</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="tag">
                    {form.leverageMode === 'CUSTOM' ? 'Custom Leverage (x)' : 'Max Leverage Cap (x)'}
                  </span>
                  <input
                    type="number"
                    min="1"
                    max="100"
                    value={form.leverageMode === 'CUSTOM' ? form.customLeverage : form.maxLeverage}
                    onChange={(e) =>
                      setForm(
                        form.leverageMode === 'CUSTOM'
                          ? { ...form, customLeverage: Number(e.target.value) }
                          : { ...form, maxLeverage: Number(e.target.value) }
                      )
                    }
                    className="num border border-border bg-background px-3 py-2 outline-none focus:border-border-strong"
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="tag">Margin Mode</span>
                  <select
                    value={form.marginModeOverride}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        marginModeOverride: e.target.value as CopySettings['marginModeOverride'],
                      })
                    }
                    className="border border-border bg-background px-3 py-2 outline-none focus:border-border-strong"
                  >
                    <option value="FOLLOW_MASTER">Follow Wardell (Cross/Isolated)</option>
                    <option value="ISOLATED">Force Isolated</option>
                    <option value="CROSS">Force Cross</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="tag">Daily Max Drawdown Kill Switch (%)</span>
                  <input
                    type="number"
                    step="0.5"
                    min="1"
                    max="100"
                    value={form.dailyMaxDrawdownPct}
                    onChange={(e) =>
                      setForm({ ...form, dailyMaxDrawdownPct: Number(e.target.value) })
                    }
                    className="num border border-border bg-background px-3 py-2 outline-none focus:border-border-strong"
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="tag">Paper Starting Balance (USDT)</span>
                  <input
                    type="number"
                    step="10"
                    min="10"
                    value={form.paperStartingBalance}
                    onChange={(e) =>
                      setForm({ ...form, paperStartingBalance: Number(e.target.value) })
                    }
                    className="num border border-border bg-background px-3 py-2 outline-none focus:border-border-strong"
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="tag">Polling Interval (ms)</span>
                  <input
                    type="number"
                    step="500"
                    min="1000"
                    max="30000"
                    value={form.pollIntervalMs}
                    onChange={(e) => setForm({ ...form, pollIntervalMs: Number(e.target.value) })}
                    className="num border border-border bg-background px-3 py-2 outline-none focus:border-border-strong"
                  />
                </label>
              </div>

              <div className="space-y-2 pt-1">
                <label className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={form.fallbackToMinOrderQty}
                    onChange={(e) => setForm({ ...form, fallbackToMinOrderQty: e.target.checked })}
                  />
                  <span className="text-xs text-muted">
                    Gunakan ukuran minimum order Bybit jika hasil scaling proporsional terlalu kecil (tetap cek sisa USDT)
                  </span>
                </label>

                <label className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={form.syncExistingOnStart}
                    onChange={(e) => setForm({ ...form, syncExistingOnStart: e.target.checked })}
                  />
                  <span className="text-xs text-muted">
                    Sync existing open positions on startup (selama dalam batas deviasi harga)
                  </span>
                </label>
              </div>

              <div className="flex justify-end gap-3 border-t border-border pt-4">
                <button
                  type="button"
                  onClick={onClose}
                  className="tag border border-border px-4 py-2 hover:border-border-strong"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="tag bg-foreground px-4 py-2 text-background disabled:opacity-50"
                >
                  {saving ? 'Saving…' : 'Save Risk Settings'}
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={submitApi} className="space-y-4 text-sm">
              <p className="border border-accent/40 bg-accent/10 px-3 py-2 text-xs leading-relaxed text-muted">
                API Key & Secret disimpan lokal di file <code className="text-foreground">.env</code>{' '}
                (tidak dikirim ke mana pun selain Bybit V5). Pastikan izin API Key hanya{' '}
                <strong className="text-foreground">Unified Trading / Contract</strong> dan{' '}
                <strong className="text-bad">TANPA izin Withdrawal</strong>.
              </p>

              <div className="grid gap-4">
                <label className="flex flex-col gap-1.5">
                  <span className="tag">Bybit API Key</span>
                  <input
                    type="text"
                    required
                    placeholder={health.hasBybitCredentials ? '•••••••••••••••• (sudah tersimpan)' : 'Masukkan Bybit API Key'}
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    className="border border-border bg-background px-3 py-2 outline-none focus:border-border-strong"
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="tag">Bybit API Secret</span>
                  <input
                    type="password"
                    required
                    placeholder={health.hasBybitCredentials ? '•••••••••••••••• (sudah tersimpan)' : 'Masukkan Bybit API Secret'}
                    value={apiSecret}
                    onChange={(e) => setApiSecret(e.target.value)}
                    className="border border-border bg-background px-3 py-2 outline-none focus:border-border-strong"
                  />
                </label>

                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="flex flex-col gap-1.5">
                    <span className="tag">Bybit Base URL</span>
                    <input
                      type="text"
                      value={baseUrl}
                      onChange={(e) => setBaseUrl(e.target.value)}
                      className="border border-border bg-background px-3 py-2 outline-none focus:border-border-strong"
                    />
                  </label>

                  <label className="flex flex-col gap-1.5">
                    <span className="tag">Optional HTTPS Proxy (Jika ISP Blokir Bybit)</span>
                    <input
                      type="text"
                      placeholder="http://user:pass@host:port"
                      value={httpsProxy}
                      onChange={(e) => setHttpsProxy(e.target.value)}
                      className="border border-border bg-background px-3 py-2 outline-none focus:border-border-strong"
                    />
                  </label>
                </div>

                <label className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={testnet}
                    onChange={(e) => {
                      const v = e.target.checked;
                      setTestnet(v);
                      setBaseUrl(v ? 'https://api-testnet.bybit.com' : 'https://api.bybit.com');
                    }}
                  />
                  <span className="text-xs text-muted">Gunakan Bybit Testnet (api-testnet.bybit.com)</span>
                </label>
              </div>

              <div className="flex flex-wrap justify-between gap-3 border-t border-border pt-4">
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleTestExisting}
                  className="tag border border-accent/60 bg-accent/10 px-4 py-2 text-foreground hover:bg-accent/20 disabled:opacity-50"
                >
                  {saving ? 'Testing…' : 'Test Current .env Key'}
                </button>
                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={onClose}
                    className="tag border border-border px-4 py-2 hover:border-border-strong"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="tag bg-foreground px-4 py-2 text-background disabled:opacity-50"
                  >
                    {saving ? 'Testing…' : 'Save & Test Connection'}
                  </button>
                </div>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
