import { changeMark, claimOnce, expireCached, getCachedJson, runInBackground, setCachedJson } from "@/lib/cache";
import { logWarn, timed } from "@/lib/logger";
import { createRefreshingStore, type Head } from "@/lib/refreshing-store";
import type { IndexTool } from "@/lib/search-engine";
import { addPages, groupByWords, mapLimit, pack, unpack, type ToolPages } from "@/lib/search-index-parts";
import { supabase } from "@/lib/supabase";

// Every tool's search columns (design_index) with its page data (keyword_page_index). The search ranks
// all of them in the app: the search_tools RPC stops at 50 rows before ties are broken, and with ~106
// keywords per UI tool a common word ("icon", "free") already matches more than 50 tools.
//
// The page data is read a few tools at a time (keyword_page_index has one row per tool), a few requests at a
// time: reading it 1,000 keywords at a time took 136 heavy requests at once with every category live.
//
// Cached in Redis compressed and cut into chunks, because one Redis value has to stay under Upstash's request
// size limit. SEARCH_INDEX_CACHE_KEY holds the list of chunk keys.
//
// An edit does not delete the cached index: the database webhook only changes the mark in CHANGED_KEY. The next
// search still answers from the old index, and the new one is built after its response (refreshing-store.ts).
const SEARCH_INDEX_CACHE_KEY = "design-index:search:index:v2";   // v2: compressed chunks
const CHANGED_KEY = "design-index:search:index:changed";
const REFRESH_KEY = "design-index:search:index:refresh";
const CACHE_TTL_SECONDS = 24 * 60 * 60;   // how long an old index can still be used while a new one is built
const OLD_CHUNKS_TTL_SECONDS = 60;        // chunks of a replaced index, for servers still reading them
const REFRESH_EVERY_SECONDS = 30;         // at most one refresh in this time, however many tools are edited
const TIMES = {
  freshMs: 60 * 60 * 1000,
  recheckMs: 5 * 60 * 1000,   // a warm server instance skips Redis for this long
  retryMs: REFRESH_EVERY_SECONDS * 1000,
  maxUncheckedMs: 60 * 60 * 1000,
};
const CHUNK_LENGTH = 400_000;
const PAGE_SIZE = 1000;
const WORDS_PER_REQUEST = 8000;
const REQUESTS_AT_ONCE = 4;

type Manifest = Head & { chunks: string[] };
type Chunk = { gz: string };

// Reads a whole table in pages of PAGE_SIZE rows, in parallel.
const readAll = async <T>(table: string, columns: string, order: string[], what: string): Promise<T[]> => {
  const { count, error } = await timed("db", `${what} (count)`, () =>
    supabase.from(table).select("*", { count: "exact", head: true }),
  );
  if (error) throw new Error(error.message);
  const pages = Math.ceil((count ?? 0) / PAGE_SIZE) || 1;
  const results = await Promise.all(
    Array.from({ length: pages }, (_, i) =>
      timed("db", what, () => {
        let q = supabase.from(table).select(columns);
        for (const column of order) q = q.order(column);
        return q.range(i * PAGE_SIZE, (i + 1) * PAGE_SIZE - 1);
      }),
    ),
  );
  const rows: T[] = [];
  for (const { data, error: pageError } of results) {
    if (pageError) throw new Error(pageError.message);
    rows.push(...((data ?? []) as T[]));
  }
  return rows;
};

const fromDatabase = async (): Promise<IndexTool[]> => {
  const toolRows = await readAll<any>("design_index", "primary_key, tool_name, website, category, seo_keywords, description, og_image_link", ["primary_key"], "the search index");
  // Never replace a good index with an empty one.
  if (!toolRows.length) throw new Error("The database returned no tools for the search index.");
  const tools: IndexTool[] = toolRows.map((row) => ({
    primary_key: Number(row.primary_key),
    tool_name: row.tool_name ?? "",
    website: row.website ?? "",
    category: row.category ?? "",
    seo_keywords: (row.seo_keywords ?? []).map((k: string) => String(k).toLowerCase()),
    description: row.description ?? "",
    og_image_link: row.og_image_link ?? "",
    pages: null,
  }));

  const groups = await mapLimit(groupByWords(tools, WORDS_PER_REQUEST), REQUESTS_AT_ONCE, async (ids) => {
    const { data, error } = await timed("db", "the search page data", () =>
      supabase.from("keyword_page_index").select("primary_key, tool_pages, words").in("primary_key", ids),
    );
    if (error) throw new Error(error.message);
    return (data ?? []) as ToolPages[];
  });
  return addPages(tools, groups.flat());
};

const readChunks = async ({ chunks: keys }: Manifest): Promise<IndexTool[] | null> => {
  const chunks = await Promise.all(keys.map((key) => getCachedJson<Chunk>(key)));
  // a chunk expired or failed: rebuild the whole index rather than search part of it
  if (chunks.some((c) => !c?.gz)) return null;
  try {
    return unpack(chunks.map((c) => c!.gz));
  } catch {
    return null;   // damaged copy: rebuild it from the database
  }
};

const readManifest = async (): Promise<Manifest | null> => {
  const manifest = await getCachedJson<Manifest>(SEARCH_INDEX_CACHE_KEY);
  return manifest?.chunks?.length ? manifest : null;
};

const saveToCache = async (tools: IndexTool[], head: Head): Promise<void> => {
  // a fresh name per save, so a reader never mixes chunks from two saves
  const version = crypto.randomUUID().slice(0, 8);
  const chunks = pack(tools, CHUNK_LENGTH);
  const keys = chunks.map((_, i) => `${SEARCH_INDEX_CACHE_KEY}:${version}:${i}`);
  // Chunks first, and they live a minute longer than the list of them, so the list never points at missing chunks.
  const saved = await Promise.all(chunks.map((gz, i) => setCachedJson<Chunk>(keys[i], { gz }, CACHE_TTL_SECONDS + 60)));
  const before = saved.every(Boolean) ? await readManifest() : null;
  const listed = saved.every(Boolean) && (await setCachedJson<Manifest>(SEARCH_INDEX_CACHE_KEY, { ...head, chunks: keys }, CACHE_TTL_SECONDS));
  // Whichever index is not in use now would otherwise fill Redis for a day.
  await expireCached(listed ? (before?.chunks ?? []) : keys, OLD_CHUNKS_TTL_SECONDS);
};

/**
 * All tools with the columns and page data the search needs. Throws when there is no copy and the database
 * cannot be read. The same array object is returned until the index changes, so the engine's per-snapshot
 * work (name words, vocabulary) is reused.
 */
export const getSearchIndex = createRefreshingStore<IndexTool[], Manifest>(
  {
    load: fromDatabase,
    readMark: () => getCachedJson<string>(CHANGED_KEY),
    readHead: readManifest,
    readBody: readChunks,
    save: saveToCache,
    claimRefresh: () => claimOnce(REFRESH_KEY, REFRESH_EVERY_SECONDS),
    inBackground: runInBackground,
    onRefreshError: (error) =>
      logWarn("search", "Could not refresh the search index. Searches keep using the one from before.", {
        problem: error instanceof Error ? error.message : String(error),
      }),
  },
  TIMES,
);

/** Call after a tool changed: the next search starts building a new index. Throws when it could not be noted. */
export const markSearchIndexChanged = () => changeMark(CHANGED_KEY, CACHE_TTL_SECONDS * 2);
