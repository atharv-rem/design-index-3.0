// The copy of the tools that the public server answers from. It is made by refresh.ts, the only part that reads
// Redis and Supabase. The public server has no passwords for either, so its traffic can never use up their limits.
import { gunzipSync, gzipSync } from "node:zlib";
import type { IndexTool } from "../../src/lib/search-engine.ts";
import type { ToolDetail } from "../../src/lib/tools.ts";
import type { Stored } from "./storage.ts";

export type Snapshot = { tools: IndexTool[]; details: Map<number, ToolDetail> };

/** `mark` is the website's edit mark the index was built with (src/lib/search-index.ts): it changes on every edit. */
export type SnapshotFile = { savedAt: number; mark: string | null; tools: IndexTool[]; details: ToolDetail[] };

export const encode = (file: SnapshotFile) => new Uint8Array(gzipSync(JSON.stringify(file)));
export const decode = (bytes: Uint8Array): SnapshotFile => JSON.parse(gunzipSync(bytes).toString("utf8"));

const RECHECK_MS = 10 * 60 * 1000;

/** Keeps the copy in memory and looks for a newer one every 10 minutes, during a request (between requests Cloud Run gives no CPU). */
export function createSnapshotStore(
  read: (known?: string) => Promise<Stored | "unchanged" | null>,
  onError: (message: string, error: unknown) => void,
  now = Date.now,
) {
  let memory: { version: string; snapshot: Snapshot } | null = null;
  let checkedAt = 0;
  let loading: Promise<Snapshot> | null = null;

  const load = async (): Promise<Snapshot> => {
    const stored = await read(memory?.version);
    if (stored === "unchanged" && memory) return memory.snapshot;
    if (!stored || stored === "unchanged") throw new Error("There is no copy of the tools yet: run the refresh job.");
    const { tools, details } = decode(stored.bytes);
    memory = { version: stored.version, snapshot: { tools, details: new Map(details.map((d) => [d.id, d])) } };
    return memory.snapshot;
  };

  return async (): Promise<Snapshot> => {
    if (memory && now() - checkedAt < RECHECK_MS) return memory.snapshot;
    try {
      // requests that arrive together share one download
      return await (loading ??= load().finally(() => { checkedAt = now(); loading = null; }));
    } catch (error) {
      if (!memory) throw error;
      onError("Could not look for a newer copy of the tools. The one from before stays in use.", error);
      return memory.snapshot;
    }
  };
}
