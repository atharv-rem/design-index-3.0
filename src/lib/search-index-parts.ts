// The parts of loading the search index that need no database or cache (see search-index.ts).
import { gunzipSync, gzipSync } from "node:zlib";
import type { IndexTool, PageWord } from "./search-engine.ts";

/** Redis key of the finished index: the list of its chunks. The MCP server (mcp-worker/) reads it too. */
export const SEARCH_INDEX_CACHE_KEY = "design-index:search:index:v2";   // v2: compressed chunks

/** One keyword_page_index row: every keyword of one tool. */
export type ToolPages = { primary_key: number; tool_pages: number; words: Record<string, PageWord> };

/**
 * Splits tools into groups with about `maxWords` keywords each, so every request reads a similar amount.
 * A tool with more than that gets a group of its own; tools without keywords have no page data to read.
 */
export const groupByWords = (tools: Pick<IndexTool, "primary_key" | "seo_keywords">[], maxWords: number): number[][] => {
  const groups: number[][] = [];
  let words = Infinity;
  for (const t of tools) {
    const n = t.seo_keywords.length;
    if (!n) continue;
    if (words + n > maxWords) {
      groups.push([]);
      words = 0;
    }
    groups.at(-1)!.push(t.primary_key);
    words += n;
  }
  return groups;
};

/** Runs `run` on every item, at most `limit` at a time. Results keep the order of the items. */
export const mapLimit = async <T, R>(items: T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> => {
  const results = new Array<R>(items.length);
  let next = 0;
  let failed = false;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length && !failed) {
        const i = next++;
        try {
          results[i] = await run(items[i]);
        } catch (error) {
          failed = true;   // stop starting new requests: the whole load fails anyway
          throw error;
        }
      }
    }),
  );
  return results;
};

/** Puts each tool's page data on it. */
export const addPages = (tools: IndexTool[], rows: ToolPages[]): IndexTool[] => {
  const byTool = new Map(rows.map((r) => [Number(r.primary_key), r]));
  return tools.map((t) => {
    const r = byTool.get(t.primary_key);
    return { ...t, pages: r ? { size: Math.max(1, Number(r.tool_pages) || 1), words: r.words } : null };
  });
};

// The index as compressed text, cut into pieces: one Redis value must stay under Upstash's request size limit
// (1 MB on the free plan), and a single big tool can be over that by itself uncompressed.
export const pack = (tools: IndexTool[], pieceLength: number): string[] => {
  const text = gzipSync(JSON.stringify(tools), { level: 4 }).toString("base64");
  const pieces: string[] = [];
  for (let i = 0; i < text.length; i += pieceLength) pieces.push(text.slice(i, i + pieceLength));
  return pieces;
};
export const unpack = (pieces: string[]): IndexTool[] =>
  JSON.parse(gunzipSync(Buffer.from(pieces.join(""), "base64")).toString("utf8"));
