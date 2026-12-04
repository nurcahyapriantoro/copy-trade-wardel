import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_COPY_SETTINGS,
  type CopySettings,
  type ExecutionLogEntry,
  type MirroredPositionRecord,
  type Position,
  type TradingMode,
} from '../../shared/types.ts';

export class Store {
  private db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS mirrored_positions (
        key TEXT NOT NULL,
        mode TEXT NOT NULL,
        symbol TEXT NOT NULL,
        side TEXT NOT NULL,
        status TEXT NOT NULL,
        skip_reason TEXT,
        master_size REAL NOT NULL,
        master_entry_price REAL NOT NULL,
        master_initial_margin REAL NOT NULL,
        master_take_profit REAL,
        master_stop_loss REAL,
        our_size REAL NOT NULL,
        our_entry_price REAL NOT NULL,
        our_initial_margin REAL NOT NULL,
        our_take_profit REAL,
        our_stop_loss REAL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (key, mode)
      );

      CREATE TABLE IF NOT EXISTS execution_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp INTEGER NOT NULL,
        mode TEXT NOT NULL,
        action TEXT NOT NULL,
        symbol TEXT NOT NULL,
        side TEXT NOT NULL,
        status TEXT NOT NULL,
        message TEXT NOT NULL,
        latency_ms INTEGER,
        details_json TEXT
      );

      CREATE TABLE IF NOT EXISTS paper_account (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        wallet_balance REAL NOT NULL,
        realized_pnl_total REAL NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS paper_positions (
        key TEXT PRIMARY KEY,
        symbol TEXT NOT NULL,
        side TEXT NOT NULL,
        size REAL NOT NULL,
        entry_price REAL NOT NULL,
        mark_price REAL NOT NULL,
        realized_pnl REAL NOT NULL,
        initial_margin REAL NOT NULL,
        leverage REAL NOT NULL,
        margin_type TEXT NOT NULL,
        liquidation_price REAL NOT NULL,
        settle_coin TEXT NOT NULL,
        opened_at INTEGER NOT NULL,
        take_profit REAL,
        stop_loss REAL
      );

      CREATE TABLE IF NOT EXISTS daily_equity (
        day TEXT NOT NULL,
        mode TEXT NOT NULL,
        start_equity REAL NOT NULL,
        PRIMARY KEY (day, mode)
      );
    `);
  }

  close(): void {
    this.db.close();
  }

  getSettings(defaults: CopySettings = DEFAULT_COPY_SETTINGS): CopySettings {
    const row = this.db.prepare('SELECT json FROM settings WHERE id = 1').get() as
      | { json: string }
      | undefined;
    if (!row) {
      this.saveSettings(defaults);
      return { ...defaults };
    }
    try {
      return { ...defaults, ...JSON.parse(row.json) };
    } catch {
      return { ...defaults };
    }
  }

  saveSettings(settings: CopySettings): CopySettings {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO settings (id, json, updated_at) VALUES (1, ?, ?)
         ON CONFLICT(id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at`
      )
      .run(JSON.stringify(settings), now);
    return settings;
  }

  getMirroredPositions(mode: TradingMode): MirroredPositionRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM mirrored_positions WHERE mode = ? ORDER BY updated_at DESC')
      .all(mode) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      key: String(r.key),
      symbol: String(r.symbol),
      side: r.side as 'LONG' | 'SHORT',
      mode: r.mode as TradingMode,
      status: r.status as MirroredPositionRecord['status'],
      skipReason: r.skip_reason ? String(r.skip_reason) : null,
      masterSize: Number(r.master_size),
      masterEntryPrice: Number(r.master_entry_price),
      masterInitialMargin: Number(r.master_initial_margin),
      masterTakeProfit: r.master_take_profit == null ? null : Number(r.master_take_profit),
      masterStopLoss: r.master_stop_loss == null ? null : Number(r.master_stop_loss),
      ourSize: Number(r.our_size),
      ourEntryPrice: Number(r.our_entry_price),
      ourInitialMargin: Number(r.our_initial_margin),
      ourTakeProfit: r.our_take_profit == null ? null : Number(r.our_take_profit),
      ourStopLoss: r.our_stop_loss == null ? null : Number(r.our_stop_loss),
      updatedAt: Number(r.updated_at),
    }));
  }

  upsertMirroredPosition(rec: MirroredPositionRecord): void {
    this.db
      .prepare(
        `INSERT INTO mirrored_positions (
          key, mode, symbol, side, status, skip_reason,
          master_size, master_entry_price, master_initial_margin, master_take_profit, master_stop_loss,
          our_size, our_entry_price, our_initial_margin, our_take_profit, our_stop_loss, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(key, mode) DO UPDATE SET
          status = excluded.status,
          skip_reason = excluded.skip_reason,
          master_size = excluded.master_size,
          master_entry_price = excluded.master_entry_price,
          master_initial_margin = excluded.master_initial_margin,
          master_take_profit = excluded.master_take_profit,
          master_stop_loss = excluded.master_stop_loss,
          our_size = excluded.our_size,
          our_entry_price = excluded.our_entry_price,
          our_initial_margin = excluded.our_initial_margin,
          our_take_profit = excluded.our_take_profit,
          our_stop_loss = excluded.our_stop_loss,
          updated_at = excluded.updated_at`
      )
      .run(
        rec.key,
        rec.mode,
        rec.symbol,
        rec.side,
        rec.status,
        rec.skipReason,
        rec.masterSize,
        rec.masterEntryPrice,
        rec.masterInitialMargin,
        rec.masterTakeProfit,
        rec.masterStopLoss,
        rec.ourSize,
        rec.ourEntryPrice,
        rec.ourInitialMargin,
        rec.ourTakeProfit,
        rec.ourStopLoss,
        rec.updatedAt
      );
  }

  appendLog(entry: ExecutionLogEntry): ExecutionLogEntry {
    const res = this.db
      .prepare(
        `INSERT INTO execution_logs (timestamp, mode, action, symbol, side, status, message, latency_ms, details_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        entry.timestamp,
        entry.mode,
        entry.action,
        entry.symbol,
        entry.side,
        entry.status,
        entry.message,
        entry.latencyMs,
        entry.details ? JSON.stringify(entry.details) : null
      );
    return { ...entry, id: Number(res.lastInsertRowid) };
  }

  getRecentLogs(limit = 100): ExecutionLogEntry[] {
    const rows = this.db
      .prepare('SELECT * FROM execution_logs ORDER BY id DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: Number(r.id),
      timestamp: Number(r.timestamp),
      mode: r.mode as TradingMode,
      action: r.action as ExecutionLogEntry['action'],
      symbol: String(r.symbol),
      side: r.side as ExecutionLogEntry['side'],
      status: r.status as ExecutionLogEntry['status'],
      message: String(r.message),
      latencyMs: r.latency_ms == null ? null : Number(r.latency_ms),
      details: r.details_json ? (JSON.parse(String(r.details_json)) as Record<string, unknown>) : undefined,
    }));
  }

  // Paper account helpers
  getPaperAccount(startingBalance: number): { walletBalance: number; realizedPnlTotal: number } {
    const row = this.db.prepare('SELECT wallet_balance, realized_pnl_total FROM paper_account WHERE id = 1').get() as
      | { wallet_balance: number; realized_pnl_total: number }
      | undefined;
    if (!row) {
      this.db
        .prepare('INSERT INTO paper_account (id, wallet_balance, realized_pnl_total, updated_at) VALUES (1, ?, 0, ?)')
        .run(startingBalance, Date.now());
      return { walletBalance: startingBalance, realizedPnlTotal: 0 };
    }
    return {
      walletBalance: Number(row.wallet_balance),
      realizedPnlTotal: Number(row.realized_pnl_total),
    };
  }

  savePaperAccount(walletBalance: number, realizedPnlTotal: number): void {
    this.db
      .prepare(
        `INSERT INTO paper_account (id, wallet_balance, realized_pnl_total, updated_at) VALUES (1, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET wallet_balance = excluded.wallet_balance, realized_pnl_total = excluded.realized_pnl_total, updated_at = excluded.updated_at`
      )
      .run(walletBalance, realizedPnlTotal, Date.now());
  }

  resetPaperAccount(startingBalance: number): void {
    this.db.exec('DELETE FROM paper_positions; DELETE FROM paper_account;');
    this.db.prepare("DELETE FROM mirrored_positions WHERE mode = 'PAPER'").run();
    this.savePaperAccount(startingBalance, 0);
  }

  getPaperPositions(): Position[] {
    const rows = this.db.prepare('SELECT * FROM paper_positions ORDER BY opened_at DESC').all() as Array<
      Record<string, unknown>
    >;
    return rows.map((r) => {
      const size = Number(r.size);
      const entryPrice = Number(r.entry_price);
      const markPrice = Number(r.mark_price);
      const side = r.side as 'LONG' | 'SHORT';
      const dir = side === 'LONG' ? 1 : -1;
      return {
        symbol: String(r.symbol),
        side,
        size,
        entryPrice,
        markPrice,
        unrealizedProfit: dir * size * (markPrice - entryPrice),
        realizedPnl: Number(r.realized_pnl),
        initialMargin: Number(r.initial_margin),
        notional: size * markPrice,
        leverage: Number(r.leverage),
        marginType: r.margin_type as 'CROSS' | 'ISOLATED',
        liquidationPrice: Number(r.liquidation_price),
        settleCoin: String(r.settle_coin),
        openedAt: Number(r.opened_at),
        takeProfit: r.take_profit == null ? null : Number(r.take_profit),
        stopLoss: r.stop_loss == null ? null : Number(r.stop_loss),
      };
    });
  }

  upsertPaperPosition(pos: Position): void {
    const key = `${pos.symbol}:${pos.side}`;
    this.db
      .prepare(
        `INSERT INTO paper_positions (
          key, symbol, side, size, entry_price, mark_price, realized_pnl, initial_margin,
          leverage, margin_type, liquidation_price, settle_coin, opened_at, take_profit, stop_loss
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET
          size = excluded.size,
          entry_price = excluded.entry_price,
          mark_price = excluded.mark_price,
          realized_pnl = excluded.realized_pnl,
          initial_margin = excluded.initial_margin,
          leverage = excluded.leverage,
          margin_type = excluded.margin_type,
          liquidation_price = excluded.liquidation_price,
          take_profit = excluded.take_profit,
          stop_loss = excluded.stop_loss`
      )
      .run(
        key,
        pos.symbol,
        pos.side,
        pos.size,
        pos.entryPrice,
        pos.markPrice,
        pos.realizedPnl,
        pos.initialMargin,
        pos.leverage,
        pos.marginType,
        pos.liquidationPrice,
        pos.settleCoin,
        pos.openedAt ?? Date.now(),
        pos.takeProfit,
        pos.stopLoss
      );
  }

  deletePaperPosition(symbol: string, side: 'LONG' | 'SHORT'): void {
    this.db.prepare('DELETE FROM paper_positions WHERE key = ?').run(`${symbol}:${side}`);
  }

  getOrSetDailyStartEquity(day: string, mode: TradingMode, currentEquity: number): number {
    const row = this.db
      .prepare('SELECT start_equity FROM daily_equity WHERE day = ? AND mode = ?')
      .get(day, mode) as { start_equity: number } | undefined;
    if (row) return Number(row.start_equity);
    this.db
      .prepare('INSERT INTO daily_equity (day, mode, start_equity) VALUES (?, ?, ?)')
      .run(day, mode, currentEquity);
    return currentEquity;
  }
}
