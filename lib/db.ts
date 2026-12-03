import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { DecisionRow } from "./types";

export type NewDecision = Omit<DecisionRow, "id">;

let database: DatabaseSync | null = null;

export function openDatabase(path: string): DatabaseSync {
  if (database) return database;
  mkdirSync(dirname(path), { recursive: true });
  database = new DatabaseSync(path);
  database.exec(`
    CREATE TABLE IF NOT EXISTS decisions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recorded_at TEXT NOT NULL,
      symbol TEXT NOT NULL,
      published REAL,
      pool REAL,
      gap_bps REAL,
      kind TEXT NOT NULL,
      reason TEXT NOT NULL,
      tx_hash TEXT
    )
  `);
  return database;
}

export function insertDecision(path: string, row: NewDecision): void {
  const db = openDatabase(path);
  db.prepare(
    `INSERT INTO decisions
      (recorded_at, symbol, published, pool, gap_bps, kind, reason, tx_hash)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    row.recordedAt,
    row.symbol,
    row.published,
    row.pool,
    row.gapBps,
    row.kind,
    row.reason,
    row.txHash,
  );
}

export function latestDecisions(path: string, limit = 50): DecisionRow[] {
  const db = openDatabase(path);
  const rows = db
    .prepare(
      `SELECT id, recorded_at, symbol, published, pool, gap_bps, kind, reason, tx_hash
       FROM decisions
       ORDER BY id DESC
       LIMIT ?`,
    )
    .all(limit) as Array<{
    id: number;
    recorded_at: string;
    symbol: string;
    published: number | null;
    pool: number | null;
    gap_bps: number | null;
    kind: DecisionRow["kind"];
    reason: string;
    tx_hash: string | null;
  }>;

  return rows.map((row) => ({
    id: row.id,
    recordedAt: row.recorded_at,
    symbol: row.symbol,
    published: row.published,
    pool: row.pool,
    gapBps: row.gap_bps,
    kind: row.kind,
    reason: row.reason,
    txHash: row.tx_hash,
  }));
}
