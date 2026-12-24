// The refresh job: copies the website's finished search index (Redis) and the tool details (Supabase) to storage.
// Cloud Scheduler runs it 4 times a day. That schedule is what limits our use of Redis: a copy is about 3.5 MB and
// 12 commands, so at most about 420 MB a month of Upstash's free 10 GB, whatever the MCP traffic is.
import { pathToFileURL } from "node:url";
import { SEARCH_INDEX_CACHE_KEY, unpack } from "../../src/lib/search-index-parts.ts";
import { normalizeToolDetail, type SupabaseToolRow, type ToolDetail } from "../../src/lib/tools.ts";
import { decode, encode } from "./snapshot.ts";
import { readStored, writeStored } from "./storage.ts";

// The website rebuilds its index every hour even when nothing changed, so the time it was built says nothing.
// Its mark changes on edits only. A copy this old is made again anyway, for changes that do not set the mark.
const MAX_AGE_MS = 23 * 60 * 60 * 1000;
const PAGE_SIZE = 1000;   // Supabase's limit per request
const TIMEOUT_MS = 30_000;

type Settings = { redisUrl: string; redisToken: string; supabaseUrl: string; supabaseKey: string; location: string };
type Head = { builtAt: number; mark: string | null; chunks: string[] };

async function readRedis<T>(s: Settings, key: string): Promise<T | null> {
  const response = await fetch(s.redisUrl, {
    method: "POST",
    headers: { Authorization: `Bearer ${s.redisToken}` },
    body: JSON.stringify(["GET", key]),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Redis answered ${response.status}.`);
  const { result } = (await response.json()) as { result: string | null };
  return result === null ? null : JSON.parse(result);
}

async function readDetails(s: Settings): Promise<ToolDetail[]> {
  const columns = "primary_key,tool_name,category,pricing,description,extended_description,og_image_link,website";
  const rows: SupabaseToolRow[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const response = await fetch(
      `${s.supabaseUrl}/rest/v1/design_index?select=${columns}&order=primary_key&limit=${PAGE_SIZE}&offset=${offset}`,
      { headers: { apikey: s.supabaseKey, Authorization: `Bearer ${s.supabaseKey}` }, signal: AbortSignal.timeout(TIMEOUT_MS) },
    );
    if (!response.ok) throw new Error(`Supabase answered ${response.status}.`);
    const page = (await response.json()) as SupabaseToolRow[];
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
  }
  if (!rows.length) throw new Error("Supabase returned no tools.");   // never replace a good copy with nothing
  return rows.map(normalizeToolDetail);
}

/** Makes a new copy when it is needed. Throws, and leaves the old copy, when anything cannot be read. */
export async function refresh(s: Settings, now = Date.now()): Promise<"unchanged" | { tools: number; bytes: number }> {
  const head = await readRedis<Head>(s, SEARCH_INDEX_CACHE_KEY);
  if (!head?.chunks?.length) throw new Error("The website has no search index in Redis right now. It builds one when someone searches.");

  const stored = await readStored(s.location);
  if (stored && stored !== "unchanged") {
    const { mark, savedAt } = decode(stored.bytes);
    if (mark === head.mark && now - savedAt < MAX_AGE_MS) return "unchanged";
  }

  const details = await readDetails(s);
  const parts: string[] = [];
  for (const key of head.chunks) {   // one at a time: Upstash limits the size of a reply
    const chunk = await readRedis<{ gz: string }>(s, key);
    if (!chunk?.gz) throw new Error("Part of the search index is missing in Redis.");
    parts.push(chunk.gz);
  }
  const tools = unpack(parts);
  if (!tools.length) throw new Error("The search index in Redis is empty.");

  const bytes = encode({ savedAt: now, mark: head.mark, tools, details });
  await writeStored(s.location, bytes);
  return { tools: tools.length, bytes: bytes.length };
}

const setting = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set.`);
  return value;
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await refresh({
      redisUrl: setting("UPSTASH_REDIS_REST_URL"),
      redisToken: setting("UPSTASH_REDIS_REST_TOKEN"),
      supabaseUrl: setting("SUPABASE_URL"),
      supabaseKey: setting("SUPABASE_ANON_KEY"),
      location: setting("SNAPSHOT_LOCATION"),
    });
    console.log(JSON.stringify({ severity: "INFO", message: "refresh", result }));
  } catch (error) {
    console.error(JSON.stringify({ severity: "ERROR", message: "The copy of the tools could not be refreshed.", error: String(error) }));
    process.exitCode = 1;
  }
}
