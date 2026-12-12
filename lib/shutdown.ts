// Set when this process has been told to stop (a redeploy or Ctrl-C). From then on no new transaction
// is signed, while one already sent can still wait for its receipt and record its fill.
let stopping = false;

export function requestStop(): void {
  stopping = true;
}

export function isStopping(): boolean {
  return stopping;
}
