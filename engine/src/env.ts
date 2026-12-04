import dns from 'node:dns';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { Agent, ProxyAgent, type Dispatcher } from 'undici';

export const ROOT_DIR = path.resolve(import.meta.dirname, '..', '..');
export const ENV_PATH = path.join(ROOT_DIR, '.env');
export const DATA_DIR = path.join(ROOT_DIR, 'data');

export interface RuntimeConfig {
  wardellBaseUrl: string;
  wardellEmail: string;
  wardellPassword: string;
  wardellPollMs: number;
  defaultTradingMode: 'PAPER' | 'LIVE';
  bybitApiKey: string;
  bybitApiSecret: string;
  bybitBaseUrl: string;
  bybitTestnet: boolean;
  httpsProxy: string;
  enginePort: number;
}

export function loadRuntimeConfig(): RuntimeConfig {
  if (fs.existsSync(ENV_PATH)) {
    dotenv.config({ path: ENV_PATH, override: true });
  }
  const bybitTestnet = process.env.BYBIT_TESTNET === 'true';
  const defaultBase = bybitTestnet ? 'https://api-testnet.bybit.com' : 'https://api.bybit.com';
  return {
    wardellBaseUrl: (process.env.WARDELL_BASE_URL || 'https://trade.syahbintang.site').replace(/\/+$/, ''),
    wardellEmail: process.env.WARDELL_EMAIL || '',
    wardellPassword: process.env.WARDELL_PASSWORD || '',
    wardellPollMs: Math.max(1000, Number(process.env.WARDELL_POLL_MS) || 2500),
    defaultTradingMode: process.env.TRADING_MODE === 'LIVE' ? 'LIVE' : 'PAPER',
    bybitApiKey: process.env.BYBIT_API_KEY || '',
    bybitApiSecret: process.env.BYBIT_API_SECRET || '',
    bybitBaseUrl: (process.env.BYBIT_BASE_URL || defaultBase).replace(/\/+$/, ''),
    bybitTestnet,
    httpsProxy: process.env.HTTPS_PROXY || process.env.https_proxy || '',
    enginePort: Number(process.env.ENGINE_PORT) || 4001,
  };
}

export function updateEnvVars(updates: Record<string, string>): void {
  const lines = fs.existsSync(ENV_PATH)
    ? fs.readFileSync(ENV_PATH, 'utf8').split(/\r?\n/)
    : [];

  const remaining = new Map(Object.entries(updates));
  const nextLines = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return line;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) return line;
    const key = line.slice(0, eqIdx).trim();
    if (remaining.has(key)) {
      const val = remaining.get(key)!;
      remaining.delete(key);
      process.env[key] = val;
      return `${key}=${val}`;
    }
    return line;
  });

  for (const [key, val] of remaining.entries()) {
    process.env[key] = val;
    nextLines.push(`${key}=${val}`);
  }

  fs.writeFileSync(ENV_PATH, nextLines.join('\n').replace(/\n+$/, '\n'), 'utf8');
}

const BYBIT_HOSTS = new Set([
  'api.bybit.com',
  'api.bytick.com',
  'api-testnet.bybit.com',
  'api.bybitglobal.com',
  'stream.bybit.com',
]);

const dohCache = new Map<string, { expiresAt: number; ips: string[] }>();

export async function resolveHostViaDoh(hostname: string): Promise<string[]> {
  const cached = dohCache.get(hostname);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.ips;
  }

  const providers = [
    `https://dns.google/resolve?name=${encodeURIComponent(hostname)}&type=A`,
    `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(hostname)}&type=A`,
  ];

  for (const url of providers) {
    try {
      const res = await fetch(url, {
        headers: { Accept: 'application/dns-json' },
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) continue;
      const json = (await res.json()) as {
        Answer?: Array<{ type: number; data: string }>;
      };
      const ips = (json.Answer ?? [])
        .filter((a) => a.type === 1 && /^\d+\.\d+\.\d+\.\d+$/.test(a.data))
        .map((a) => a.data);
      if (ips.length > 0) {
        dohCache.set(hostname, { expiresAt: Date.now() + 5 * 60_000, ips });
        return ips;
      }
    } catch {
      // try next DoH provider
    }
  }
  throw new Error(`DoH resolution failed for ${hostname}`);
}

export function createDispatcher(proxyUrl?: string): Dispatcher {
  if (proxyUrl) return new ProxyAgent(proxyUrl);

  return new Agent({
    connect: {
      lookup: (hostname, opts, cb) => {
        if (!BYBIT_HOSTS.has(hostname)) {
          return dns.lookup(hostname, opts as dns.LookupOptions, cb as never);
        }
        resolveHostViaDoh(hostname)
          .then((ips) => {
            if (opts && (opts as dns.LookupOptions).all) {
              (cb as (err: NodeJS.ErrnoException | null, addresses: dns.LookupAddress[]) => void)(
                null,
                ips.map((address) => ({ address, family: 4 }))
              );
            } else {
              (cb as (err: NodeJS.ErrnoException | null, address: string, family: number) => void)(
                null,
                ips[0],
                4
              );
            }
          })
          .catch(() => {
            dns.lookup(hostname, opts as dns.LookupOptions, cb as never);
          });
      },
    },
  });
}
