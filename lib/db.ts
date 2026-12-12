import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { AgentId, AgentWalletRow, DecisionRow, FillRow, GateResult, LedgerRow, ResearchRow } from "./types";

export type NewDecision = Omit<DecisionRow, "id">;
export type NewAgentWallet = Omit<AgentWalletRow, "id" | "createdAt" | "scannedBlock" | "pausedAt"> & { createdAt?: string; scannedBlock?: number | null };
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

  // Deposits are found by scanning USDC transfers. This is the last block already scanned.
  const walletColumns = new Set(
    (database.prepare("PRAGMA table_info(agent_wallets)").all() as { name: string }[]).map((column) => column.name),
  );
  if (!walletColumns.has("scanned_block")) database.exec("ALTER TABLE agent_wallets ADD COLUMN scanned_block INTEGER");
  // Set while the owner has paused this agent. Existing wallets start unpaused.
  if (!walletColumns.has("paused_at")) database.exec("ALTER TABLE agent_wallets ADD COLUMN paused_at TEXT DEFAULT NULL");
  // Every pause and resume, so the history can be split into sessions. Only real changes of state are kept.
  database.exec(`
    CREATE TABLE IF NOT EXISTS wallet_pause_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      wallet_id INTEGER NOT NULL REFERENCES agent_wallets (id),
      kind TEXT NOT NULL CHECK (kind IN ('pause', 'resume')),
      at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS wallet_pause_events_wallet ON wallet_pause_events (wallet_id, at);
  `);

  database.exec(`
    CREATE TABLE IF NOT EXISTS research_reports (
      decision_id INTEGER PRIMARY KEY REFERENCES decisions (id),
      fcs REAL NOT NULL,
      tcs REAL NOT NULL,
      ss REAL,
      ids REAL NOT NULL,
      coverage REAL NOT NULL,
      gates_json TEXT NOT NULL,
      proposed TEXT NOT NULL,
      thesis TEXT,
      filing_ids_json TEXT NOT NULL,
      inputs_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sec_cache (
      url TEXT PRIMARY KEY,
      fetched_at INTEGER NOT NULL,
      body TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS candles (
      symbol TEXT NOT NULL,
      date TEXT NOT NULL,
      open REAL NOT NULL,
      high REAL NOT NULL,
      low REAL NOT NULL,
      close REAL NOT NULL,
      volume REAL NOT NULL,
      PRIMARY KEY (symbol, date)
    );

    CREATE TABLE IF NOT EXISTS event_classes (
      accession TEXT PRIMARY KEY,
      symbol TEXT NOT NULL,
      filed_at TEXT NOT NULL,
      event_key TEXT NOT NULL,
      score INTEGER NOT NULL,
      specificity REAL NOT NULL,
      adverse INTEGER NOT NULL,
      resolves_json TEXT NOT NULL,
      summary TEXT NOT NULL,
      model TEXT NOT NULL,
      classified_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS event_classes_symbol ON event_classes (symbol, filed_at);

    CREATE TABLE IF NOT EXISTS llm_usage (
      scope TEXT NOT NULL,
      day TEXT NOT NULL,
      calls INTEGER NOT NULL,
      PRIMARY KEY (scope, day)
    );

    CREATE TABLE IF NOT EXISTS run_stamps (
      wallet_id INTEGER PRIMARY KEY,
      at INTEGER NOT NULL
    );
  `);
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

/** One page of a wallet's decisions, newest first. */
export function decisionsPageForWallet(path: string, agentWallet: string, limit: number, offset: number): DecisionRow[] {
  const rows = openDatabase(path)
    .prepare(
      `SELECT ${decisionColumns}
       FROM decisions
       WHERE agent_wallet = ?
       ORDER BY id DESC
       LIMIT ? OFFSET ?`,
    )
    .all(agentWallet.toLowerCase(), limit, offset) as StoredDecision[];
  return rows.map(toDecision);
}

/** When each of a wallet's decisions was recorded, oldest first. Enough to count decisions per session. */
export function decisionTimesForWallet(path: string, agentWallet: string): string[] {
  const rows = openDatabase(path)
    .prepare("SELECT recorded_at FROM decisions WHERE agent_wallet = ? ORDER BY id")
    .all(agentWallet.toLowerCase()) as { recorded_at: string }[];
  return rows.map((row) => row.recorded_at);
}

/** The newest decisions made by agent wallets, leaving out the shared market check that has no wallet. */
export function latestAgentDecisions(path: string, limit = 10): DecisionRow[] {
  const rows = openDatabase(path)
    .prepare(
      `SELECT ${decisionColumns}
       FROM decisions
       WHERE agent_wallet IS NOT NULL
       ORDER BY id DESC
       LIMIT ?`,
    )
    .all(limit) as StoredDecision[];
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
  scanned_block: number | null;
  paused_at: string | null;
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
    scannedBlock: row.scanned_block,
    pausedAt: row.paused_at ?? null,
  };
}

/**
 * Adds the wallet, or returns the one already stored for this owner, agent, and network. A new wallet
 * is stored paused: the worker trades it only after its owner presses Start, never just because money
 * arrived in it.
 */
export function insertAgentWallet(path: string, wallet: NewAgentWallet): AgentWalletRow {
  const db = openDatabase(path);
  const owner = wallet.owner.toLowerCase();
  const createdAt = wallet.createdAt ?? new Date().toISOString();
  db.prepare(
    `INSERT OR IGNORE INTO agent_wallets (owner, agent, address, cdp_name, network, created_at, scanned_block, paused_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    owner,
    wallet.agent,
    wallet.address.toLowerCase(),
    wallet.cdpName,
    wallet.network,
    createdAt,
    wallet.scannedBlock ?? null,
    createdAt,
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

/** Pauses or resumes one agent. Read again before every signing, so a pause stops a run between trades. */
/**
 * Sets or clears the pause flag, as before. A pause or resume event is also logged, but only when the
 * state actually changes, so pressing Pause twice does not start a new session.
 */
export function setWalletPaused(path: string, walletId: number, paused: boolean, now = new Date()): void {
  const db = openDatabase(path);
  const at = now.toISOString();
  db.exec("BEGIN IMMEDIATE");
  try {
    const before = db.prepare("SELECT paused_at FROM agent_wallets WHERE id = ?").get(walletId) as
      | { paused_at: string | null }
      | undefined;
    db.prepare("UPDATE agent_wallets SET paused_at = ? WHERE id = ?").run(paused ? at : null, walletId);
    if (before && Boolean(before.paused_at) !== paused) {
      db.prepare("INSERT INTO wallet_pause_events (wallet_id, kind, at) VALUES (?, ?, ?)").run(
        walletId,
        paused ? "pause" : "resume",
        at,
      );
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/** Pauses and resumes of one wallet, oldest first. */
export function pauseEventsForWallet(path: string, walletId: number): { kind: "pause" | "resume"; at: string }[] {
  return openDatabase(path)
    .prepare("SELECT kind, at FROM wallet_pause_events WHERE wallet_id = ? ORDER BY at, id")
    .all(walletId)
    .map((row) => ({ kind: row.kind as "pause" | "resume", at: String(row.at) }));
}

export function isWalletPaused(path: string, walletId: number): boolean {
  const row = openDatabase(path).prepare("SELECT paused_at FROM agent_wallets WHERE id = ?").get(walletId) as
    | { paused_at: string | null }
    | undefined;
  return Boolean(row?.paused_at);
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

/** True while a run or a withdrawal holds this wallet. */
export function isWalletLocked(path: string, walletId: number, now = Date.now()): boolean {
  return Boolean(
    openDatabase(path).prepare("SELECT 1 FROM wallet_locks WHERE wallet_id = ? AND expires_at > ?").get(walletId, now),
  );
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

/** Moves the deposit scan forward. Never backwards. */
export function setScannedBlock(path: string, walletId: number, block: number): void {
  openDatabase(path)
    .prepare("UPDATE agent_wallets SET scanned_block = ? WHERE id = ? AND (scanned_block IS NULL OR scanned_block < ?)")
    .run(block, walletId, block);
}

/** Starts the deposit scan again from this block. The ledger's unique tx hash makes a repeat harmless. */
export function rewindScan(path: string, walletId: number, fromBlock: number): void {
  openDatabase(path).prepare("UPDATE agent_wallets SET scanned_block = ? WHERE id = ?").run(fromBlock - 1, walletId);
}

/**
 * Every tx hash this agent wallet's own trading explains: confirmed fills, and decisions that were sent
 * but never confirmed in time. A transfer into the wallet in one of these is swap proceeds, not a deposit.
 */
export function tradeHashes(path: string, walletId: number, agentWallet: string): Set<string> {
  const db = openDatabase(path);
  const fills = db.prepare("SELECT tx_hash FROM fills WHERE wallet_id = ?").all(walletId) as { tx_hash: string }[];
  const sent = db
    .prepare("SELECT tx_hash FROM decisions WHERE agent_wallet = ? AND tx_hash IS NOT NULL")
    .all(agentWallet.toLowerCase()) as { tx_hash: string }[];
  return new Set([...fills, ...sent].map((row) => row.tx_hash.toLowerCase()));
}

export type NewResearchReport = Omit<ResearchRow, "thesis"> & { thesis?: string | null; inputs: unknown };

/** Stored in the same step as the decision row, before any swap. */
export function insertResearchReport(path: string, report: NewResearchReport): void {
  openDatabase(path)
    .prepare(
      `INSERT OR REPLACE INTO research_reports
        (decision_id, fcs, tcs, ss, ids, coverage, gates_json, proposed, thesis, filing_ids_json, inputs_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      report.decisionId,
      report.fcs,
      report.tcs,
      report.ss,
      report.ids,
      report.coverage,
      JSON.stringify(report.gates),
      report.proposed,
      report.thesis ?? null,
      JSON.stringify(report.filingIds),
      JSON.stringify(report.inputs),
    );
}

/** The thesis is text for a reader. It is written after the decision is final and changes nothing else. */
export function setThesis(path: string, decisionId: number, thesis: string): void {
  openDatabase(path).prepare("UPDATE research_reports SET thesis = ? WHERE decision_id = ?").run(thesis, decisionId);
}

type StoredReport = {
  decision_id: number;
  fcs: number;
  tcs: number;
  ss: number | null;
  ids: number;
  coverage: number;
  gates_json: string;
  proposed: ResearchRow["proposed"];
  thesis: string | null;
  filing_ids_json: string;
};

function toReport(row: StoredReport): ResearchRow {
  return {
    decisionId: row.decision_id,
    fcs: row.fcs,
    tcs: row.tcs,
    ss: row.ss,
    ids: row.ids,
    coverage: row.coverage,
    gates: JSON.parse(row.gates_json) as GateResult[],
    proposed: row.proposed,
    thesis: row.thesis,
    filingIds: JSON.parse(row.filing_ids_json) as string[],
  };
}

export function researchReportFor(path: string, decisionId: number): ResearchRow | null {
  const row = openDatabase(path).prepare("SELECT * FROM research_reports WHERE decision_id = ?").get(decisionId) as
    | StoredReport
    | undefined;
  return row ? toReport(row) : null;
}

/** The research reports for one agent wallet's decisions, newest first. */
export function researchReportsForWallet(path: string, agentWallet: string, limit: number): { decision: DecisionRow; report: ResearchRow }[] {
  const decisions = decisionsForWallet(path, agentWallet, limit);
  const out: { decision: DecisionRow; report: ResearchRow }[] = [];
  for (const decision of decisions) {
    const report = researchReportFor(path, decision.id);
    if (report) out.push({ decision, report });
  }
  return out;
}

/** The latest shared market row at or before `iso` for a symbol: the published value of the day. */
export function marketRowAtOrBefore(path: string, symbol: string, iso: string): DecisionRow | null {
  const row = openDatabase(path)
    .prepare(
      `SELECT ${decisionColumns} FROM decisions
       WHERE symbol = ? AND owner IS NULL AND published IS NOT NULL AND recorded_at <= ?
       ORDER BY id DESC LIMIT 1`,
    )
    .get(symbol, iso) as StoredDecision | undefined;
  return row ? toDecision(row) : null;
}

/** The first shared market row after `iso`, for a deposit made before any price was logged. */
export function marketRowAfter(path: string, symbol: string, iso: string): DecisionRow | null {
  const row = openDatabase(path)
    .prepare(
      `SELECT ${decisionColumns} FROM decisions
       WHERE symbol = ? AND owner IS NULL AND published IS NOT NULL AND recorded_at > ?
       ORDER BY id ASC LIMIT 1`,
    )
    .get(symbol, iso) as StoredDecision | undefined;
  return row ? toDecision(row) : null;
}

export function cacheGet(path: string, url: string, maxAgeMs: number, now = Date.now()): string | null {
  const row = openDatabase(path).prepare("SELECT fetched_at, body FROM sec_cache WHERE url = ?").get(url) as
    | { fetched_at: number; body: string }
    | undefined;
  return row && now - row.fetched_at <= maxAgeMs ? row.body : null;
}

export function cachePut(path: string, url: string, body: string, now = Date.now()): void {
  openDatabase(path)
    .prepare("INSERT INTO sec_cache (url, fetched_at, body) VALUES (?, ?, ?) ON CONFLICT (url) DO UPDATE SET fetched_at = excluded.fetched_at, body = excluded.body")
    .run(url, now, body);
}

export type CandleRow = { date: string; open: number; high: number; low: number; close: number; volume: number };

export function upsertCandles(path: string, symbol: string, candles: CandleRow[]): void {
  const db = openDatabase(path);
  const statement = db.prepare(
    `INSERT INTO candles (symbol, date, open, high, low, close, volume) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (symbol, date) DO UPDATE SET open = excluded.open, high = excluded.high, low = excluded.low, close = excluded.close, volume = excluded.volume`,
  );
  db.exec("BEGIN");
  try {
    for (const c of candles) statement.run(symbol, c.date, c.open, c.high, c.low, c.close, c.volume);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/** Drops a symbol's stored bars, so a restated (split-adjusted) history can replace them. */
export function deleteCandles(path: string, symbol: string): void {
  openDatabase(path).prepare("DELETE FROM candles WHERE symbol = ?").run(symbol);
}

/** Oldest first. */
export function candlesFor(path: string, symbol: string): CandleRow[] {
  return openDatabase(path)
    .prepare("SELECT date, open, high, low, close, volume FROM candles WHERE symbol = ? ORDER BY date ASC")
    .all(symbol) as CandleRow[];
}

export type EventClassRow = {
  accession: string;
  symbol: string;
  filedAt: string;
  eventKey: string;
  score: number;
  specificity: number;
  adverse: boolean;
  resolves: string[];
  summary: string;
  model: string;
};

type StoredEvent = {
  accession: string;
  symbol: string;
  filed_at: string;
  event_key: string;
  score: number;
  specificity: number;
  adverse: number;
  resolves_json: string;
  summary: string;
  model: string;
};

export function insertEventClass(path: string, row: EventClassRow): void {
  openDatabase(path)
    .prepare(
      `INSERT OR REPLACE INTO event_classes
        (accession, symbol, filed_at, event_key, score, specificity, adverse, resolves_json, summary, model, classified_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      row.accession,
      row.symbol,
      row.filedAt,
      row.eventKey,
      row.score,
      row.specificity,
      row.adverse ? 1 : 0,
      JSON.stringify(row.resolves),
      row.summary,
      row.model,
      new Date().toISOString(),
    );
}

/** Filed on or after `sinceIso`, oldest first. */
export function eventClassesSince(path: string, symbol: string, sinceIso: string): EventClassRow[] {
  const rows = openDatabase(path)
    .prepare("SELECT * FROM event_classes WHERE symbol = ? AND filed_at >= ? ORDER BY filed_at ASC")
    .all(symbol, sinceIso) as StoredEvent[];
  return rows.map((row) => ({
    accession: row.accession,
    symbol: row.symbol,
    filedAt: row.filed_at,
    eventKey: row.event_key,
    score: row.score,
    specificity: row.specificity,
    adverse: row.adverse === 1,
    resolves: JSON.parse(row.resolves_json) as string[],
    summary: row.summary,
    model: row.model,
  }));
}

/** One page of decisions across several agent wallets, newest first. For an owner's combined activity. */
export function decisionsPageForWallets(path: string, agentWallets: string[], limit: number, offset: number): DecisionRow[] {
  if (agentWallets.length === 0) return [];
  const marks = agentWallets.map(() => "?").join(", ");
  const rows = openDatabase(path)
    .prepare(
      `SELECT ${decisionColumns}
       FROM decisions
       WHERE agent_wallet IN (${marks})
       ORDER BY id DESC
       LIMIT ? OFFSET ?`,
    )
    .all(...agentWallets.map((address) => address.toLowerCase()), limit, offset) as StoredDecision[];
  return rows.map(toDecision);
}

export function countDecisionsForWallets(path: string, agentWallets: string[]): number {
  if (agentWallets.length === 0) return 0;
  const marks = agentWallets.map(() => "?").join(", ");
  const row = openDatabase(path)
    .prepare(`SELECT COUNT(*) AS n FROM decisions WHERE agent_wallet IN (${marks})`)
    .get(...agentWallets.map((address) => address.toLowerCase())) as { n: number };
  return row.n;
}

/** One page of the shared market checks (no owner), newest first, optionally for one symbol. */
export function marketChecksPage(path: string, symbol: string | null, limit: number, offset: number): DecisionRow[] {
  const db = openDatabase(path);
  const rows = (
    symbol
      ? db
          .prepare(
            `SELECT ${decisionColumns} FROM decisions WHERE owner IS NULL AND symbol = ? ORDER BY id DESC LIMIT ? OFFSET ?`,
          )
          .all(symbol, limit, offset)
      : db
          .prepare(`SELECT ${decisionColumns} FROM decisions WHERE owner IS NULL ORDER BY id DESC LIMIT ? OFFSET ?`)
          .all(limit, offset)
  ) as StoredDecision[];
  return rows.map(toDecision);
}

export function countMarketChecks(path: string, symbol: string | null): number {
  const db = openDatabase(path);
  const row = (
    symbol
      ? db.prepare("SELECT COUNT(*) AS n FROM decisions WHERE owner IS NULL AND symbol = ?").get(symbol)
      : db.prepare("SELECT COUNT(*) AS n FROM decisions WHERE owner IS NULL").get()
  ) as { n: number };
  return row.n;
}

/** The most recent market checks for one symbol, oldest first, for the live chart. */
export function marketSeries(path: string, symbol: string, limit: number): DecisionRow[] {
  const db = openDatabase(path);
  const rows = db
    .prepare(`SELECT ${decisionColumns} FROM decisions WHERE owner IS NULL AND symbol = ? ORDER BY id DESC LIMIT ?`)
    .all(symbol, limit) as StoredDecision[];
  return rows.map(toDecision).reverse();
}

/** One counter and its ceiling, e.g. `{ scope: "wallet:7", limit: 20 }` or `{ scope: "all", limit: 300 }`. */
export type UsageLimit = { scope: string; limit: number };

/**
 * Takes one model call from every counter named, for the UTC day of `now`, or from none. Returns
 * false, and counts nothing, when any of them is already at its ceiling. The worker and the Run
 * route are separate processes, so the check and the count happen in one write transaction.
 */
export function takeLlmCall(path: string, limits: UsageLimit[], now = Date.now()): boolean {
  const db = openDatabase(path);
  const day = new Date(now).toISOString().slice(0, 10);
  const read = db.prepare("SELECT calls FROM llm_usage WHERE scope = ? AND day = ?");
  const bump = db.prepare(
    `INSERT INTO llm_usage (scope, day, calls) VALUES (?, ?, 1)
     ON CONFLICT (scope, day) DO UPDATE SET calls = calls + 1`,
  );
  db.exec("BEGIN IMMEDIATE");
  try {
    const full = limits.some(({ scope, limit }) => {
      const row = read.get(scope, day) as { calls: number } | undefined;
      return (row?.calls ?? 0) >= limit;
    });
    if (!full) for (const { scope } of limits) bump.run(scope, day);
    db.exec("COMMIT");
    return !full;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/** Model calls counted so far today for one scope. */
export function llmCallsToday(path: string, scope: string, now = Date.now()): number {
  const day = new Date(now).toISOString().slice(0, 10);
  const row = openDatabase(path).prepare("SELECT calls FROM llm_usage WHERE scope = ? AND day = ?").get(scope, day) as
    | { calls: number }
    | undefined;
  return row?.calls ?? 0;
}

/**
 * Stamps a manual run on this wallet unless one was stamped less than `cooldownMs` ago. Returns 0
 * when stamped, otherwise the milliseconds left to wait.
 */
export function stampManualRun(path: string, walletId: number, cooldownMs: number, now = Date.now()): number {
  const db = openDatabase(path);
  const result = db
    .prepare(
      `INSERT INTO run_stamps (wallet_id, at) VALUES (?, ?)
       ON CONFLICT (wallet_id) DO UPDATE SET at = excluded.at WHERE run_stamps.at <= ?`,
    )
    .run(walletId, now, now - cooldownMs);
  if (Number(result.changes) > 0) return 0;
  const row = db.prepare("SELECT at FROM run_stamps WHERE wallet_id = ?").get(walletId) as { at: number };
  return Math.max(1, row.at + cooldownMs - now);
}
