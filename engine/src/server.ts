import http from 'node:http';
import type { CopySettings, Side } from '../../shared/types.ts';
import type { BybitBroker } from './bybit-broker.ts';
import type { CopyEngine } from './copy-engine.ts';
import { loadRuntimeConfig, updateEnvVars } from './env.ts';
import type { CoinNewsService } from './news-service.ts';

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(body));
}

async function readJsonBody<T>(req: http.IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return (raw ? JSON.parse(raw) : {}) as T;
}

export function createEngineServer(opts: {
  engine: CopyEngine;
  bybitBroker: BybitBroker;
  newsService: CoinNewsService;
  onReschedulePoll: (intervalMs: number) => void;
}): http.Server {
  const { engine, bybitBroker, newsService, onReschedulePoll } = opts;

  return http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      res.end();
      return;
    }

    try {
      if (req.method === 'GET' && url.pathname === '/api/health') {
        sendJson(res, 200, { ok: true, time: Date.now() });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/state') {
        sendJson(res, 200, engine.getStateSnapshot());
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/stream') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'Access-Control-Allow-Origin': '*',
        });
        res.write(`data: ${JSON.stringify(engine.getStateSnapshot())}\n\n`);

        const unsubscribe = engine.subscribe((state) => {
          res.write(`data: ${JSON.stringify(state)}\n\n`);
        });
        const heartbeat = setInterval(() => {
          res.write(': ping\n\n');
        }, 15_000);

        req.on('close', () => {
          clearInterval(heartbeat);
          unsubscribe();
        });
        return;
      }

      if (req.method === 'PUT' && url.pathname === '/api/settings') {
        const patch = await readJsonBody<Partial<CopySettings>>(req);
        const updated = await engine.updateSettings(patch);
        if (patch.pollIntervalMs) {
          onReschedulePoll(updated.pollIntervalMs);
        }
        sendJson(res, 200, { ok: true, settings: updated });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/credentials') {
        const body = await readJsonBody<{
          apiKey?: string;
          apiSecret?: string;
          testnet?: boolean;
          baseUrl?: string;
          httpsProxy?: string;
        }>(req);

        const current = loadRuntimeConfig();
        const nextTestnet = body.testnet ?? current.bybitTestnet;
        const nextBaseUrl =
          (body.baseUrl && body.baseUrl.trim()) ||
          (nextTestnet ? 'https://api-testnet.bybit.com' : 'https://api.bybit.com');
        const nextKey = body.apiKey !== undefined ? body.apiKey.trim() : current.bybitApiKey;
        const nextSecret = body.apiSecret !== undefined ? body.apiSecret.trim() : current.bybitApiSecret;
        const nextProxy = body.httpsProxy !== undefined ? body.httpsProxy.trim() : current.httpsProxy;

        updateEnvVars({
          BYBIT_API_KEY: nextKey,
          BYBIT_API_SECRET: nextSecret,
          BYBIT_TESTNET: String(nextTestnet),
          BYBIT_BASE_URL: nextBaseUrl,
          HTTPS_PROXY: nextProxy,
        });

        bybitBroker.updateConfig({
          apiKey: nextKey,
          apiSecret: nextSecret,
          baseUrl: nextBaseUrl,
          httpsProxy: nextProxy,
        });
        engine.updateCredentialsMeta({
          bybitBaseUrl: nextBaseUrl,
          bybitTestnet: nextTestnet,
          hasProxy: Boolean(nextProxy),
        });

        const testRes = await bybitBroker.testConnection();
        if (testRes.permissions) {
          engine.setApiPermissions(testRes.permissions);
        }
        await engine.refreshUserSnapshot();
        sendJson(res, 200, { ok: testRes.ok, connection: testRes });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/credentials/test') {
        const testRes = await bybitBroker.testConnection();
        if (testRes.permissions) {
          engine.setApiPermissions(testRes.permissions);
        }
        sendJson(res, 200, { ok: testRes.ok, connection: testRes });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/news') {
        sendJson(res, 200, newsService.getSnapshot());
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/news/refresh') {
        const snap = await newsService.refresh(true);
        engine.emitState();
        sendJson(res, 200, { ok: true, news: snap });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/actions/toggle') {
        const body = await readJsonBody<{ enabled?: boolean; mode?: 'PAPER' | 'LIVE' }>(req);
        const updated = await engine.updateSettings({
          ...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
          ...(body.mode !== undefined ? { mode: body.mode } : {}),
        });
        sendJson(res, 200, { ok: true, settings: updated });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/actions/sync-position') {
        const body = await readJsonBody<{ symbol: string; side: Side; ignoreDeviationGuard?: boolean }>(req);
        await engine.manualSyncPosition(body.symbol, body.side, body.ignoreDeviationGuard ?? true);
        sendJson(res, 200, { ok: true });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/actions/close-position') {
        const body = await readJsonBody<{ symbol: string; side: Side }>(req);
        await engine.manualClosePosition(body.symbol, body.side);
        sendJson(res, 200, { ok: true });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/actions/emergency-stop') {
        const body = await readJsonBody<{ closeAll?: boolean }>(req);
        await engine.emergencyStop(Boolean(body.closeAll));
        sendJson(res, 200, { ok: true });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/actions/reset-paper') {
        await engine.resetPaperAccount();
        sendJson(res, 200, { ok: true });
        return;
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });
}
