export const SESSION_COOKIE = "stackr_address";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export function readSessionAddress(value: string | undefined): string | null {
  if (!value) return null;
  let address = value;
  try {
    address = decodeURIComponent(value);
  } catch {
    return null;
  }
  if (!ADDRESS.test(address)) return null;
  return address;
}
