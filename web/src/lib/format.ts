const usdFormatter = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const idrFormatter = new Intl.NumberFormat('id-ID', {
  style: 'currency',
  currency: 'IDR',
  maximumFractionDigits: 0,
});

export function fmtUsd(v: number | null | undefined): string {
  return v != null && Number.isFinite(v) ? usdFormatter.format(v) : '-';
}

export function fmtSignedUsd(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '-';
  const sign = v > 0 ? '+' : v < 0 ? '-' : '';
  return `${sign}${usdFormatter.format(Math.abs(v))}`;
}

export function fmtIdrApprox(v: number | null | undefined, rate: number | null, signed = false): string | null {
  if (rate == null || v == null || !Number.isFinite(v)) return null;
  const idr = v * rate;
  const sign = signed && idr > 0 ? '+' : idr < 0 ? '-' : '';
  return `≈ ${sign}${idrFormatter.format(Math.abs(idr)).replace(/\s/g, '')}`;
}

export function fmtPct(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '-';
  const sign = v > 0 ? '+' : v < 0 ? '-' : '';
  return `${sign}${Math.abs(v).toFixed(2)}%`;
}

export function fmtPrice(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v) || v === 0) return '-';
  const abs = Math.abs(v);
  const dec = abs >= 1000 ? 2 : abs >= 1 ? 4 : abs >= 0.01 ? 5 : 8;
  return v.toLocaleString('en-US', {
    minimumFractionDigits: Math.min(dec, 2),
    maximumFractionDigits: dec,
  });
}

export function pnlColor(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return 'text-muted';
  return v > 0 ? 'text-good' : v < 0 ? 'text-bad' : 'text-muted';
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function fmtDate(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${hh}:${mm}`;
}

export function fmtAgo(ts: number, now: number): string {
  const mins = Math.max(0, Math.floor((now - ts) / 60_000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ${mins % 60}m ago`;
  return `${Math.floor(hrs / 24)}d ${hrs % 24}h ago`;
}

export const ALLOC_COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b'];
export const OTHER_COLOR = '#5a5a5a';
