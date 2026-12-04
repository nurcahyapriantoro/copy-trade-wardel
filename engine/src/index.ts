import path from 'node:path';
import { DEFAULT_COPY_SETTINGS } from '../../shared/types.ts';
import { BybitBroker } from './bybit-broker.ts';
import { CopyEngine } from './copy-engine.ts';
import { Store } from './db.ts';
import { DATA_DIR, loadRuntimeConfig } from './env.ts';
import { CoinNewsService } from './news-service.ts';
import { PaperBroker } from './paper-broker.ts';
import { createEngineServer } from './server.ts';
import { WardellWatcher } from './wardell-watcher.ts';

async function main() {
  const cfg = loadRuntimeConfig();
  const store = new Store(path.join(DATA_DIR, 'copytrade.db'));

  const initialSettings = store.getSettings({
    ...DEFAULT_COPY_SETTINGS,
    mode: cfg.defaultTradingMode,
    pollIntervalMs: cfg.wardellPollMs,
  });

  const paperBroker = new PaperBroker(store, initialSettings.paperStartingBalance);
  const bybitBroker = new BybitBroker({
    apiKey: cfg.bybitApiKey,
    apiSecret: cfg.bybitApiSecret,
    baseUrl: cfg.bybitBaseUrl,
    httpsProxy: cfg.httpsProxy,
  });
  const newsService = new CoinNewsService(bybitBroker);

  const engine = new CopyEngine({
    store,
    paperBroker,
    bybitBroker,
    newsService,
    initialSettings,
    bybitBaseUrl: cfg.bybitBaseUrl,
    bybitTestnet: cfg.bybitTestnet,
    hasProxy: Boolean(cfg.httpsProxy),
  });

  if (bybitBroker.hasCredentials()) {
    void bybitBroker.testConnection().then((res) => {
      if (res.permissions) engine.setApiPermissions(res.permissions);
    });
  }

  const watcher = new WardellWatcher({
    baseUrl: cfg.wardellBaseUrl,
    email: cfg.wardellEmail,
    password: cfg.wardellPassword,
  });

  let timer: NodeJS.Timeout | null = null;
  let running = true;

  const pollOnce = async () => {
    if (!running) return;
    const t0 = Date.now();
    try {
      const snapshot = await watcher.fetchPortfolio();
      engine.setWatcherStatus('CONNECTED', Date.now() - t0);
      await engine.reconcile(snapshot);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isAuth = msg.toLowerCase().includes('login') || msg.includes('401');
      engine.setWatcherStatus(isAuth ? 'AUTH_ERROR' : 'ERROR', null, msg);
      console.error(`[Watcher Error] ${msg}`);
    }
  };

  const schedulePoll = (intervalMs: number) => {
    if (timer) clearInterval(timer);
    const ms = Math.max(1000, intervalMs);
    timer = setInterval(() => {
      void pollOnce();
    }, ms);
  };

  const server = createEngineServer({
    engine,
    bybitBroker,
    newsService,
    onReschedulePoll: schedulePoll,
  });

  server.listen(cfg.enginePort, '127.0.0.1', () => {
    console.log(
      `[CopyEngine] Listening on http://127.0.0.1:${cfg.enginePort} | Mode=${initialSettings.mode} | Enabled=${initialSettings.enabled}`
    );
  });

  engine.setWatcherStatus('CONNECTING');
  void pollOnce();
  schedulePoll(initialSettings.pollIntervalMs);

  void newsService.refresh(true).then(() => engine.emitState());
  const newsTimer = setInterval(() => {
    void newsService.refresh(true).then(() => engine.emitState());
  }, 60_000);

  const shutdown = () => {
    running = false;
    if (timer) clearInterval(timer);
    clearInterval(newsTimer);
    server.close();
    store.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
