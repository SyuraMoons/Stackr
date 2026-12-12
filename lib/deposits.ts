import { getAddress, parseAbiItem, type Address } from "viem";
import { insertLedgerEntry, setScannedBlock, tradeHashes } from "./db";
import { publicClientFor } from "./balances";
import type { NetworkInfo } from "./network";
import type { AgentWalletRow } from "./types";

const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");

/** Block span of one log query to start with. RPCs that allow less say so, and the span shrinks to fit. */
const CHUNK_BLOCKS = 5_000n;
/** The span never shrinks below this. An RPC that refuses even this little is reported as failing. */
const MIN_CHUNK_BLOCKS = 50n;
/** One call scans at most this many chunks. The cursor moves forward, so the next call continues. */
const MAX_CHUNKS = 20;
/** Log queries one call may make in all, refused ones included, so a misbehaving RPC cannot loop. */
const MAX_REQUESTS = 30;
/** The span each RPC accepted last, so the next call does not start with one it will refuse. */
const learnedChunk = new Map<string, bigint>();

/** All the text an RPC error carries: viem wraps the node's message in `details` and `cause`. */
function errorText(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; current && depth < 5; depth += 1) {
    if (typeof current !== "object") {
      parts.push(String(current));
      break;
    }
    const { message, details, cause } = current as { message?: unknown; details?: unknown; cause?: unknown };
    if (typeof message === "string") parts.push(message);
    if (typeof details === "string") parts.push(details);
    current = cause;
  }
  return parts.join(" | ");
}

/**
 * The span to try next when an RPC refused one as too wide, or null when the refusal is about something
 * else (a rate limit, a dead node): that is an error to surface, not a reason to ask for less.
 * Some RPCs name their limit ("eth_getLogs is limited to a 200 range"); otherwise the span halves.
 */
export function smallerChunk(error: unknown, span: bigint): bigint | null {
  const text = errorText(error);
  if (!/range|too many|too large|exceed|more than \d/i.test(text) || /request limit|rate limit|too many requests/i.test(text)) {
    return null;
  }
  const named = /limited to an? ([\d,]+)\s*(?:block\s*)?range/i.exec(text);
  const next = named ? BigInt(named[1].replace(/,/g, "")) : span / 2n;
  if (span <= MIN_CHUNK_BLOCKS) return null;
  return next < MIN_CHUNK_BLOCKS ? MIN_CHUNK_BLOCKS : next >= span ? span / 2n : next;
}
/** Base makes a block about every two seconds. Used only to find where to start for a wallet with no cursor. */
const SECONDS_PER_BLOCK = 2;
/** Start a little earlier than the estimate, so a drift in block time cannot skip the first deposit. */
const START_MARGIN_BLOCKS = 5_000n;

/** `address` is the token that moved. A log without one is USDC. */
export type TransferLog = { transactionHash: string; blockNumber: bigint; address?: string; args: { value?: bigint } };

/** The few RPC calls the scan needs, so a test can stand in for the chain. */
export type ScanClient = {
  getBlockNumber: () => Promise<bigint>;
  getLogs: (args: { address: Address | Address[]; event: typeof TRANSFER; args: { to: Address }; fromBlock: bigint; toBlock: bigint }) => Promise<TransferLog[]>;
  getBlock: (args: { blockNumber: bigint }) => Promise<{ timestamp: bigint }>;
};

export type SyncResult = { recorded: number; scannedTo: bigint; caughtUp: boolean };

/**
 * Finds USDC and stock tokens sent to an agent wallet and records each transfer as a deposit. The scan resumes from the
 * last block it covered. A transfer that belongs to the wallet's own trading (swap proceeds, including a
 * swap that was sent but never confirmed in time) is not a deposit. The ledger's unique tx hash makes a
 * repeated scan harmless.
 */
export async function syncDeposits(
  databasePath: string,
  info: NetworkInfo,
  wallet: AgentWalletRow,
  client: ScanClient = publicClientFor(info) as unknown as ScanClient,
  nowMs = Date.now(),
): Promise<SyncResult> {
  const head = await client.getBlockNumber();
  const estimated = BigInt(Math.max(0, Math.floor((nowMs - Date.parse(wallet.createdAt)) / 1000 / SECONDS_PER_BLOCK)));
  const fallback = head > estimated + START_MARGIN_BLOCKS ? head - estimated - START_MARGIN_BLOCKS : 0n;
  let from = wallet.scannedBlock === null ? fallback : BigInt(wallet.scannedBlock) + 1n;

  const owned = getAddress(wallet.address);
  // USDC and every watched stock token: stock sent in by the owner (or minted by the testnet seed) is money put in too.
  const watched = [info.usdc, ...info.tokens.map((token) => token.address)];
  const own = tradeHashes(databasePath, wallet.id, wallet.address);
  let recorded = 0;
  let scannedTo = from - 1n;

  let span = learnedChunk.get(info.rpcUrl) ?? CHUNK_BLOCKS;
  let requests = 0;

  for (let chunk = 0; chunk < MAX_CHUNKS && from <= head; chunk += 1) {
    const to = from + span - 1n < head ? from + span - 1n : head;
    requests += 1;
    let logs: TransferLog[];
    try {
      logs = await client.getLogs({ address: watched, event: TRANSFER, args: { to: owned }, fromBlock: from, toBlock: to });
    } catch (error) {
      const next = requests < MAX_REQUESTS ? smallerChunk(error, to - from + 1n) : null;
      if (next === null) throw error;
      // Too wide for this RPC: ask again for less, from the same block. The cursor has not moved.
      span = next;
      learnedChunk.set(info.rpcUrl, span);
      chunk -= 1;
      continue;
    }
    for (const log of logs) {
      const value = log.args.value;
      const hash = log.transactionHash.toLowerCase();
      if (value === undefined || value <= 0n || own.has(hash)) continue;
      const block = await client.getBlock({ blockNumber: log.blockNumber });
      const added = insertLedgerEntry(databasePath, {
        walletId: wallet.id,
        kind: "deposit",
        amount: value,
        txHash: hash,
        recordedAt: new Date(Number(block.timestamp) * 1000).toISOString(),
        token: log.address && log.address.toLowerCase() !== info.usdc.toLowerCase() ? log.address.toLowerCase() : null,
      });
      if (added) recorded += 1;
    }
    scannedTo = to;
    // Only after the chunk is fully handled does the cursor move.
    setScannedBlock(databasePath, wallet.id, Number(to));
    from = to + 1n;
  }
  return { recorded, scannedTo, caughtUp: from > head };
}
