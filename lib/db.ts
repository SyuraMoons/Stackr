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
      tx_hash TEXT,
      contract_address TEXT,
      multiplier REAL,
      round_trip_bps REAL
    )
  `);
  const columns = new Set(
    (database.prepare("PRAGMA table_info(decisions)").all() as { name: string }[]).map((column) => column.name),
  );
  for (const [name, type] of [
    ["contract_address", "TEXT"],
    ["multiplier", "REAL"],
    ["round_trip_bps", "REAL"],
  ] as const) {
    if (!columns.has(name)) database.exec(`ALTER TABLE decisions ADD COLUMN ${name} ${type}`);
  }
  return database;
}

export function insertDecision(path: string, row: NewDecision): void {
  const db = openDatabase(path);
  db.prepare(
    `INSERT INTO decisions
      (recorded_at, symbol, published, pool, gap_bps, kind, reason, tx_hash, contract_address, multiplier, round_trip_bps)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    row.recordedAt,
    row.symbol,
    row.published,
    row.pool,
    row.gapBps,
    row.kind,
    row.reason,
    row.txHash,
    row.contractAddress ?? null,
    row.multiplier ?? null,
    row.roundTripBps ?? null,
  );
}

type StoredDecision = {
  id: number;
  recorded_at: string;
  symbol: string;
  published: number | null;
  pool: number | null;
  gap_bps: number | null;
  kind: DecisionRow["kind"];
  reason: string;
  tx_hash: string | null;
  contract_address: string | null;
  multiplier: number | null;
  round_trip_bps: number | null;
};

const decisionColumns = `id, recorded_at, symbol, published, pool, gap_bps, kind, reason, tx_hash, contract_address, multiplier, round_trip_bps`;

function toDecision(row: StoredDecision): DecisionRow {
  return {
    id: row.id,
    recordedAt: row.recorded_at,
    symbol: row.symbol,
    published: row.published,
    pool: row.pool,
    gapBps: row.gap_bps,
    kind: row.kind,
    reason: row.reason,
    txHash: row.tx_hash,
    contractAddress: row.contract_address,
    multiplier: row.multiplier,
    roundTripBps: row.round_trip_bps,
  };
}

export function latestDecisions(path: string, limit = 50): DecisionRow[] {
  const db = openDatabase(path);
  const rows = db
    .prepare(
      `SELECT ${decisionColumns}
       FROM decisions
       ORDER BY id DESC
       LIMIT ?`,
    )
    .all(limit) as StoredDecision[];

  return rows.map(toDecision);
}

/** Newest row for each symbol, in watchlist order. Symbols with no row are omitted. */
export function latestPerSymbol(path: string, symbols: string[]): DecisionRow[] {
  const db = openDatabase(path);
  const rows = db
    .prepare(
      `SELECT d.id, d.recorded_at, d.symbol, d.published, d.pool, d.gap_bps, d.kind, d.reason, d.tx_hash,
              d.contract_address, d.multiplier, d.round_trip_bps
       FROM decisions d
       INNER JOIN (
         SELECT symbol, MAX(id) AS id
         FROM decisions
         GROUP BY symbol
       ) latest ON latest.id = d.id`,
    )
    .all() as StoredDecision[];

  const bySymbol = new Map(rows.map((row) => [row.symbol, toDecision(row)]));
  return symbols.flatMap((symbol) => {
    const row = bySymbol.get(symbol);
    return row ? [row] : [];
  });
}

/** Newest first. `limit` is the caller's cap, not a guess at how many exist. */
export function decisionsForSymbol(path: string, symbol: string, limit: number): DecisionRow[] {
  const db = openDatabase(path);
  const rows = db
    .prepare(
      `SELECT ${decisionColumns}
       FROM decisions
       WHERE symbol = ?
       ORDER BY id DESC
       LIMIT ?`,
    )
    .all(symbol, limit) as StoredDecision[];

  return rows.map(toDecision);
}

export function countDecisions(path: string): number {
  const db = openDatabase(path);
  const row = db.prepare("SELECT COUNT(*) AS n FROM decisions").get() as { n: number };
  return row.n;
}
