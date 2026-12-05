import { getAddress, parseAbiItem, type Address } from "viem";
import { insertLedgerEntry, setScannedBlock, tradeHashes } from "./db";
import { publicClientFor } from "./balances";
import type { NetworkInfo } from "./network";
import type { AgentWalletRow } from "./types";

const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");

/** Public RPCs cap the block span of one log query. */
const CHUNK_BLOCKS = 5_000n;
/** One call scans at most this many chunks. The cursor moves forward, so the next call continues. */
const MAX_CHUNKS = 20;
/** Base makes a block about every two seconds. Used only to find where to start for a wallet with no cursor. */
const SECONDS_PER_BLOCK = 2;
/** Start a little earlier than the estimate, so a drift in block time cannot skip the first deposit. */
const START_MARGIN_BLOCKS = 5_000n;

export type TransferLog = { transactionHash: string; blockNumber: bigint; args: { value?: bigint } };

/** The few RPC calls the scan needs, so a test can stand in for the chain. */
export type ScanClient = {
  getBlockNumber: () => Promise<bigint>;
  getLogs: (args: { address: Address; event: typeof TRANSFER; args: { to: Address }; fromBlock: bigint; toBlock: bigint }) => Promise<TransferLog[]>;
  getBlock: (args: { blockNumber: bigint }) => Promise<{ timestamp: bigint }>;
};

export type SyncResult = { recorded: number; scannedTo: bigint; caughtUp: boolean };

/**
 * Finds USDC sent to an agent wallet and records each transfer as a deposit. The scan resumes from the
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
  const own = tradeHashes(databasePath, wallet.id, wallet.address);
  let recorded = 0;
  let scannedTo = from - 1n;

  for (let chunk = 0; chunk < MAX_CHUNKS && from <= head; chunk += 1) {
    const to = from + CHUNK_BLOCKS - 1n < head ? from + CHUNK_BLOCKS - 1n : head;
    const logs = await client.getLogs({ address: info.usdc, event: TRANSFER, args: { to: owned }, fromBlock: from, toBlock: to });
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
        token: null,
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
