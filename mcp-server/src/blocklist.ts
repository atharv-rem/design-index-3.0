// Addresses that may not use the server at all. The list is a text file next to the copy of the tools, changed with
// block.sh, so blocking someone does not need a deploy. One address or range per line; "#" starts a comment.
import { BlockList, isIP } from "node:net";
import type { Stored } from "./storage.ts";

// A wider range than this is more likely a typing mistake than a decision ("1.2.3.4/3" is an eighth of the internet).
const WIDEST = { ipv4: 8, ipv6: 16 };

export function parseBlocklist(text: string) {
  const list = new BlockList();
  const invalid: string[] = [];
  for (const line of text.split("\n")) {
    const entry = line.split("#")[0].trim();
    if (!entry) continue;
    const [address, prefix, ...rest] = entry.split("/");
    const family = isIP(address) === 4 ? "ipv4" : "ipv6";
    // One home or server has a whole /64 of IPv6 addresses to pick from, so a single one stands for its /64.
    const bits = prefix === undefined ? (family === "ipv4" ? 32 : 64) : /^\d{1,3}$/.test(prefix) ? Number(prefix) : -1;
    if (!isIP(address) || address.includes("%") || rest.length || bits < WIDEST[family] || bits > (family === "ipv4" ? 32 : 128)) {
      invalid.push(entry);
      continue;
    }
    list.addSubnet(address, bits, family);
  }
  const has = (address: string) => {
    const version = isIP(address);
    return version !== 0 && list.check(address, version === 4 ? "ipv4" : "ipv6");
  };
  return { has, invalid };
}

// Every 2 minutes at most: about 22,000 reads a month, inside Cloud Storage's 50,000 free ones.
const RECHECK_MS = 2 * 60 * 1000;

/** Tells whether an address is blocked. When the list cannot be read, the one from before stays in use. */
export function createBlocklist(
  read: (known?: string) => Promise<Stored | "unchanged" | null>,
  onError: (message: string, error: unknown) => void,
  now = Date.now,
) {
  let current = parseBlocklist("");
  let version: string | undefined;
  let checkedAt = -Infinity;
  let loading: Promise<void> | null = null;

  const load = async () => {
    try {
      const stored = await read(version);
      if (stored === "unchanged") return;
      current = parseBlocklist(stored ? new TextDecoder().decode(stored.bytes) : "");
      version = stored?.version;
      if (current.invalid.length) onError("Some lines of the block list are not addresses and were skipped.", current.invalid.join(", "));
    } catch (error) {
      onError("Could not read the block list. The one from before stays in use.", error);
    } finally {
      checkedAt = now();
      loading = null;
    }
  };

  return async (address: string): Promise<boolean> => {
    if (now() - checkedAt >= RECHECK_MS) await (loading ??= load());
    return current.has(address);
  };
}
