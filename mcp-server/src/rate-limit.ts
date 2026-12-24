// Limits how much of the server anyone can use. The counts are in memory, which is exact because Cloud Run runs one
// copy of the server at most (--max-instances 1 in deploy.sh). They start again at zero when that copy restarts.

import { isIP } from "node:net";

export type Limits = {
  /** Per visitor address. Generous: everyone using one assistant can come from the same few addresses. */
  perAddressPerMinute: number;
  /** Everyone together. */
  perMinute: number;
  /** Everyone together: keeps a month of nonstop abuse from sending much data, which costs money above 1 GB. */
  perDay: number;
  /** An address that keeps going after this many refusals in one minute is blocked for a while. */
  refusalsBeforeBlock: number;
  blockMinutes: number;
};

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** One home or server has a whole /64 of IPv6 addresses to pick from, so those count as one address. */
export function countedAs(address: string): string {
  if (isIP(address) !== 6 || address.includes("%")) return address;
  const [start, end] = new URL(`http://[${address}]`).hostname.slice(1, -1).split("::");
  const groups = start ? start.split(":") : [];
  const after = end ? end.split(":") : [];
  if (end !== undefined) groups.push(...Array(8 - groups.length - after.length).fill("0"), ...after);
  return `${groups.slice(0, 4).join(":")}::/64`;
}

/** Returns 0 when the request may go on, or the seconds to wait. */
export function createRateLimiter(
  limits: Limits,
  now = Date.now,
  { neverBlock, onBlock }: { neverBlock?: (address: string) => boolean; onBlock?: (address: string) => void } = {},
) {
  const blockedUntil = new Map<string, number>();
  const refusals = new Map<string, number>();
  const addresses = new Map<string, number>();
  let minute = -1;
  let minuteTotal = 0;
  let day = -1;
  let dayTotal = 0;

  return (caller: string): number => {
    const time = now();
    const address = countedAs(caller);
    if (Math.floor(time / MINUTE) !== minute) {
      minute = Math.floor(time / MINUTE);
      minuteTotal = 0;
      addresses.clear();
      refusals.clear();
      for (const [blocked, until] of blockedUntil) if (until <= time) blockedUntil.delete(blocked);
    }
    if (Math.floor(time / DAY) !== day) {
      day = Math.floor(time / DAY);
      dayTotal = 0;
    }

    const until = blockedUntil.get(address) ?? 0;
    if (until > time) return Math.ceil((until - time) / 1000);

    // Refused requests are not counted, so one address over its limit does not use up everyone else's.
    if (dayTotal >= limits.perDay) return Math.ceil((DAY - (time % DAY)) / 1000);
    const used = addresses.get(address) ?? 0;
    if (used >= limits.perAddressPerMinute) {
      const refused = (refusals.get(address) ?? 0) + 1;
      refusals.set(address, refused);
      if (refused >= limits.refusalsBeforeBlock && !neverBlock?.(caller)) {
        blockedUntil.set(address, time + limits.blockMinutes * MINUTE);
        onBlock?.(address);
        return limits.blockMinutes * 60;
      }
    }
    if (used >= limits.perAddressPerMinute || minuteTotal >= limits.perMinute) return Math.ceil((MINUTE - (time % MINUTE)) / 1000);

    addresses.set(address, used + 1);
    minuteTotal++;
    dayTotal++;
    return 0;
  };
}
