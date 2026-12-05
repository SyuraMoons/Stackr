import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { AgentId, AgentWalletRow, DecisionRow, FillRow, LedgerRow } from "./types";

export type NewDecision = Omit<DecisionRow, "id">;
export type NewAgentWallet = Omit<AgentWalletRow, "id" | "createdAt"> & { createdAt?: string };
export type NewLedgerEntry = Omit<LedgerRow, "id" | "token"> & { token?: string | null };
export type NewFill = Omit<FillRow, "id">;

let database: DatabaseSync | null = null;

export function openDatabase(path: string): DatabaseSync {
  if (database) return database;
  mkdirSync(dirname(path), { recursive: true });
  database = new DatabaseSync(path);
  // The page, the API routes, and the worker all write to this file.
  database.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;");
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
    ["owner", "TEXT"],
    ["agent_wallet", "TEXT"],
  ] as const) {
    if (!columns.has(name)) database.exec(`ALTER TABLE decisions ADD COLUMN ${name} ${type}`);
  }
  database.exec(`
    CREATE INDEX IF NOT EXISTS decisions_owner ON decisions (owner);

    CREATE TABLE IF NOT EXISTS agent_wallets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner TEXT NOT NULL,
      agent TEXT NOT NULL,
      address TEXT NOT NULL UNIQUE,
      cdp_name TEXT NOT NULL,
      network TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE (owner, agent, network)
    );

    CREATE TABLE IF NOT EXISTS ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      wallet_id INTEGER NOT NULL REFERENCES agent_wallets (id),
      kind TEXT NOT NULL,
      amount INTEGER NOT NULL,
      tx_hash TEXT NOT NULL UNIQUE,
      recorded_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS eligibility (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner TEXT NOT NULL,
      attested_not_us INTEGER NOT NULL,
      country TEXT,
      allowed INTEGER NOT NULL,
      sticky INTEGER NOT NULL DEFAULT 0,
      reason TEXT,
      recorded_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS eligibility_owner ON eligibility (owner);

    CREATE TABLE IF NOT EXISTS fills (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      wallet_id INTEGER NOT NULL REFERENCES agent_wallets (id),
      decision_id INTEGER REFERENCES decisions (id),
      side TEXT NOT NULL,
      symbol TEXT NOT NULL,
      token_address TEXT NOT NULL,
      usdc_amount INTEGER NOT NULL,
      token_amount INTEGER NOT NULL,
      gas_cost_wei TEXT,
      tx_hash TEXT NOT NULL UNIQUE,
      recorded_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS wallet_locks (
      wallet_id INTEGER PRIMARY KEY REFERENCES agent_wallets (id),
      holder TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );
  `);
  const ledgerColumns = new Set(
    (database.prepare("PRAGMA table_info(ledger)").all() as { name: string }[]).map((column) => column.name),
  );
  // Which token moved. Null means USDC, which is all the first rows held.
  if (!ledgerColumns.has("token_address")) database.exec("ALTER TABLE ledger ADD COLUMN token_address TEXT");
  return database;
}

export type NewEligibility = {
  owner: string;
  attestedNotUs: boolean;
  country: string | null;
  allowed: boolean;
  /** A US finding. Once stored, this owner is refused every time. */
  sticky: boolean;
  reason: string | null;
  recordedAt?: string;
};

/** Every eligibility check is stored, refusals included. */
export function insertEligibility(path: string, row: NewEligibility): void {
  openDatabase(path)
    .prepare(
      `INSERT INTO eligibility (owner, attested_not_us, country, allowed, sticky, reason, recorded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      row.owner.toLowerCase(),
      row.attestedNotUs ? 1 : 0,
      row.country,
      row.allowed ? 1 : 0,
      row.sticky ? 1 : 0,
      row.reason,
      row.recordedAt ?? new Date().toISOString(),
    );
}

/** True when this owner was ever refused for a US finding. */
export function hasStickyRefusal(path: string, owner: string): boolean {
  const row = openDatabase(path)
    .prepare("SELECT 1 AS hit FROM eligibility WHERE owner = ? AND sticky = 1 LIMIT 1")
    .get(owner.toLowerCase());
  return row !== undefined;
}

export function eligibilityForOwner(path: string, owner: string): { allowed: boolean; country: string | null; reason: string | null }[] {
  const rows = openDatabase(path)
    .prepare("SELECT allowed, country, reason FROM eligibility WHERE owner = ? ORDER BY id DESC")
    .all(owner.toLowerCase()) as { allowed: number; country: string | null; reason: string | null }[];
  return rows.map((row) => ({ allowed: row.allowed === 1, country: row.country, reason: row.reason }));
}

/** Returns the new row's id, so a swap can settle it afterwards. */
export function insertDecision(path: string, row: NewDecision): number {
  const db = openDatabase(path);
  const result = db.prepare(
    `INSERT INTO decisions
      (recorded_at, symbol, published, pool, gap_bps, kind, reason, tx_hash, contract_address, multiplier, round_trip_bps, owner, agent_wallet)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
    row.owner?.toLowerCase() ?? null,
    row.agentWallet?.toLowerCase() ?? null,
  );
  return Number(result.lastInsertRowid);
}

/** Records how a decision ended: the swap's hash, or why it did not go through. Never invents a hash. */
export function settleDecision(
  path: string,
  id: number,
  outcome: { txHash: string | null; reason: string; kind?: DecisionRow["kind"] },
): void {
  const db = openDatabase(path);
  db.prepare("UPDATE decisions SET tx_hash = ?, reason = ?, kind = COALESCE(?, kind) WHERE id = ?").run(
    outcome.txHash === null ? null : outcome.txHash.toLowerCase(),
    outcome.reason,
    outcome.kind ?? null,
    id,
  );
}

/** Newest first, for one agent wallet. */
export function decisionsForWallet(path: string, agentWallet: string, limit: number): DecisionRow[] {
  const db = openDatabase(path);
  const rows = db
    .prepare(
      `SELECT ${decisionColumns}
       FROM decisions
       WHERE agent_wallet = ?
       ORDER BY id DESC
       LIMIT ?`,
    )
    .all(agentWallet.toLowerCase(), limit) as StoredDecision[];
  return rows.map(toDecision);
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
  owner: string | null;
  agent_wallet: string | null;
};

const decisionColumns = `id, recorded_at, symbol, published, pool, gap_bps, kind, reason, tx_hash, contract_address, multiplier, round_trip_bps, owner, agent_wallet`;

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
    owner: row.owner,
    agentWallet: row.agent_wallet,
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
              d.contract_address, d.multiplier, d.round_trip_bps, d.owner, d.agent_wallet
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

type StoredWallet = {
  id: number;
  owner: string;
  agent: AgentId;
  address: string;
  cdp_name: string;
  network: string;
  created_at: string;
};

function toWallet(row: StoredWallet): AgentWalletRow {
  return {
    id: row.id,
    owner: row.owner,
    agent: row.agent,
    address: row.address,
    cdpName: row.cdp_name,
    network: row.network,
    createdAt: row.created_at,
  };
}

/** Adds the wallet, or returns the one already stored for this owner, agent, and network. */
export function insertAgentWallet(path: string, wallet: NewAgentWallet): AgentWalletRow {
  const db = openDatabase(path);
  const owner = wallet.owner.toLowerCase();
  db.prepare(
    `INSERT OR IGNORE INTO agent_wallets (owner, agent, address, cdp_name, network, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    owner,
    wallet.agent,
    wallet.address.toLowerCase(),
    wallet.cdpName,
    wallet.network,
    wallet.createdAt ?? new Date().toISOString(),
  );
  const stored = agentWalletFor(path, owner, wallet.agent, wallet.network);
  if (!stored) throw new Error("agent wallet was not stored");
  return stored;
}

export function agentWalletFor(path: string, owner: string, agent: AgentId, network: string): AgentWalletRow | null {
  const db = openDatabase(path);
  const row = db
    .prepare("SELECT * FROM agent_wallets WHERE owner = ? AND agent = ? AND network = ?")
    .get(owner.toLowerCase(), agent, network) as StoredWallet | undefined;
  return row ? toWallet(row) : null;
}

export function walletsForOwner(path: string, owner: string): AgentWalletRow[] {
  const db = openDatabase(path);
  const rows = db
    .prepare("SELECT * FROM agent_wallets WHERE owner = ? ORDER BY id")
    .all(owner.toLowerCase()) as StoredWallet[];
  return rows.map(toWallet);
}

/** Every wallet of one agent on one network, oldest first. */
export function walletsForNetwork(path: string, network: string, agent: AgentId): AgentWalletRow[] {
  const db = openDatabase(path);
  const rows = db
    .prepare("SELECT * FROM agent_wallets WHERE network = ? AND agent = ? ORDER BY id")
    .all(network, agent) as StoredWallet[];
  return rows.map(toWallet);
}

/**
 * One holder at a time per wallet, across processes. The worker and the Run route are separate
 * processes, so a lock in memory would not stop both acting on the same wallet.
 * A lock that outlives `ttlMs` (a crashed holder) can be taken over.
 */
export function tryLockWallet(path: string, walletId: number, holder: string, ttlMs: number, now = Date.now()): boolean {
  const db = openDatabase(path);
  const result = db
    .prepare(
      `INSERT INTO wallet_locks (wallet_id, holder, expires_at) VALUES (?, ?, ?)
       ON CONFLICT (wallet_id) DO UPDATE SET holder = excluded.holder, expires_at = excluded.expires_at
       WHERE wallet_locks.expires_at <= ?`,
    )
    .run(walletId, holder, now + ttlMs, now);
  return Number(result.changes) > 0;
}

export function unlockWallet(path: string, walletId: number, holder: string): void {
  openDatabase(path).prepare("DELETE FROM wallet_locks WHERE wallet_id = ? AND holder = ?").run(walletId, holder);
}

/** Returns false when this transaction was already recorded. */
export function insertLedgerEntry(path: string, entry: NewLedgerEntry): boolean {
  const db = openDatabase(path);
  const result = db
    .prepare(
      `INSERT OR IGNORE INTO ledger (wallet_id, kind, amount, tx_hash, recorded_at, token_address)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      entry.walletId,
      entry.kind,
      entry.amount,
      entry.txHash.toLowerCase(),
      entry.recordedAt,
      entry.token ? entry.token.toLowerCase() : null,
    );
  return Number(result.changes) > 0;
}

type StoredLedger = {
  id: number;
  wallet_id: number;
  kind: LedgerRow["kind"];
  amount: number;
  tx_hash: string;
  recorded_at: string;
  token_address: string | null;
};

export function ledgerForWallet(path: string, walletId: number): LedgerRow[] {
  const db = openDatabase(path);
  const rows = db
    .prepare("SELECT * FROM ledger WHERE wallet_id = ? ORDER BY id DESC")
    .all(walletId) as StoredLedger[];
  return rows.map((row) => ({
    id: row.id,
    walletId: row.wallet_id,
    kind: row.kind,
    amount: BigInt(row.amount),
    token: row.token_address,
    txHash: row.tx_hash,
    recordedAt: row.recorded_at,
  }));
}

/** Returns false when this transaction was already recorded. */
export function insertFill(path: string, fill: NewFill): boolean {
  const db = openDatabase(path);
  const result = db
    .prepare(
      `INSERT OR IGNORE INTO fills
        (wallet_id, decision_id, side, symbol, token_address, usdc_amount, token_amount, gas_cost_wei, tx_hash, recorded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      fill.walletId,
      fill.decisionId,
      fill.side,
      fill.symbol,
      fill.tokenAddress.toLowerCase(),
      fill.usdcAmount,
      fill.tokenAmount,
      fill.gasCostWei === null ? null : fill.gasCostWei.toString(),
      fill.txHash.toLowerCase(),
      fill.recordedAt,
    );
  return Number(result.changes) > 0;
}

type StoredFill = {
  id: number;
  wallet_id: number;
  decision_id: number | null;
  side: FillRow["side"];
  symbol: string;
  token_address: string;
  usdc_amount: number;
  token_amount: number;
  gas_cost_wei: string | null;
  tx_hash: string;
  recorded_at: string;
};

export function fillsForWallet(path: string, walletId: number): FillRow[] {
  const db = openDatabase(path);
  const rows = db
    .prepare("SELECT * FROM fills WHERE wallet_id = ? ORDER BY id DESC")
    .all(walletId) as StoredFill[];
  return rows.map((row) => ({
    id: row.id,
    walletId: row.wallet_id,
    decisionId: row.decision_id,
    side: row.side,
    symbol: row.symbol,
    tokenAddress: row.token_address,
    usdcAmount: BigInt(row.usdc_amount),
    tokenAmount: BigInt(row.token_amount),
    gasCostWei: row.gas_cost_wei === null ? null : BigInt(row.gas_cost_wei),
    txHash: row.tx_hash,
    recordedAt: row.recorded_at,
  }));
}
