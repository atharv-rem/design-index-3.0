import { Redis } from "@upstash/redis";
import { waitUntil } from "@vercel/functions";
import { createFloodGuard } from "@/lib/flood-guard";
import { logWarn, recordCache, timed, warnOnce } from "@/lib/logger";

const redisUrl = import.meta.env?.UPSTASH_REDIS_REST_URL ?? (typeof process !== "undefined" ? process.env?.UPSTASH_REDIS_REST_URL : undefined);
const redisToken = import.meta.env?.UPSTASH_REDIS_REST_TOKEN ?? (typeof process !== "undefined" ? process.env?.UPSTASH_REDIS_REST_TOKEN : undefined);

const redisClient = redisUrl && redisToken
  ? new Redis({
      url: redisUrl,
      token: redisToken,
    })
  : null;

export const CACHE_TTL_SECONDS = 60 * 60 * 24;

const floodGuard = createFloodGuard({
  readsPerMinute: 120,
  calmDownMs: 10 * 60 * 1000,
  maxAgeMs: 10 * 60 * 1000,
  maxCopies: 1000,
});

/** True while this server gets far more requests than usual and may answer with data a few minutes old. */
export const isFlooded = floodGuard.isFlooded;

// The search index keeps its own copy in memory (refreshing-store.ts), and its parts are large.
const isGuarded = (key: string) => !key.startsWith("design-index:search:");

export const TOOL_KEY_PREFIX = "design-index:tool:";
export const CATEGORY_KEY_PREFIX = "design-index:tools:";

export const toolCacheKey = (id: number) => `${TOOL_KEY_PREFIX}${id}`;
export const categoryCacheKey = (category: string) => `${CATEGORY_KEY_PREFIX}${category}`;

/** A cache key in words, for logs: "design-index:tool:5" becomes "tool 5". */
export const describeCacheKey = (key: string): string => {
  if (key.startsWith(TOOL_KEY_PREFIX)) return `tool ${key.slice(TOOL_KEY_PREFIX.length)}`;
  // Same key as RECENT_TOOLS_CACHE_KEY in recent-tools.ts (which imports this file).
  if (key === "design-index:tools:recent") return "the recently added tools";
  if (key.startsWith(CATEGORY_KEY_PREFIX)) return `the ${key.slice(CATEGORY_KEY_PREFIX.length)} category list`;
  if (key.startsWith("design-index:sponsors:")) return "the sponsor list";
  if (key === "design-index:vercel:stats") return "the visitor stats";
  // Same key as SEARCH_INDEX_CACHE_KEY in search-index.ts (the list of chunks, then each chunk).
  if (key === "design-index:search:index:v2") return "the search index";
  if (key === "design-index:search:index:changed") return "the search change mark";
  if (key.startsWith("design-index:search:index:")) return `search index part ${key.split(":").pop()}`;
  return key;
};

const CACHE_FAILURE_TEXT = {
  read: (what: string) => `Could not read ${what} from the cache, so it was loaded from the database instead.`,
  save: (what: string) => `Could not save ${what} to the cache. This visit worked, but the next one will be slower.`,
  clear: (what: string) => `Could not clear ${what} from the cache.`,
} as const;

// Reads and saves are always worked around (the caller falls back to the database), so they only warn.
const logCacheError = (action: keyof typeof CACHE_FAILURE_TEXT, what: string, error: unknown) => {
  logWarn("cache", CACHE_FAILURE_TEXT[action](what), {
    problem: error instanceof Error ? error.message : String(error),
  });
};

export const getCachedJson = async <T>(key: string): Promise<T | null> => {
  if (!redisClient) {
    // Everything now comes from the database, which is a real fallback rather than a normal miss.
    warnOnce("cache-not-configured", "cache", "The cache is not configured, so everything came straight from the database.");
    return null;
  }

  const label = describeCacheKey(key);
  const copy = isGuarded(key) ? floodGuard.read<T>(key) : undefined;

  if (copy !== undefined) {
    return copy;
  }

  try {
    const cached = await timed("cache", label, () => redisClient.get<T>(key));

    if (cached && isGuarded(key)) {
      floodGuard.remember(key, cached);
    }

    recordCache(label, Boolean(cached));

    return cached ?? null;
  } catch (error) {
    logCacheError("read", label, error);
    return null;
  }
};

// Returns whether the value was saved.
export const setCachedJson = async <T>(key: string, value: T, ttlSeconds = CACHE_TTL_SECONDS): Promise<boolean> => {
  if (!redisClient) {
    return false;
  }

  try {
    if (isGuarded(key)) {
      floodGuard.remember(key, value);
    }

    await redisClient.set(key, value, { ex: ttlSeconds });
    return true;
  } catch (error) {
    // Cache failures should not block API responses.
    logCacheError("save", describeCacheKey(key), error);
    return false;
  }
};

// Keeps the function alive until the work finishes, without delaying the response.
export const runInBackground = (work: Promise<unknown>): void => {
  try {
    waitUntil(work);
  } catch {
    // No request context (e.g. local dev): the work still runs, just unawaited.
  }
};

export const setCachedJsonInBackground = <T>(key: string, value: T, ttlSeconds = CACHE_TTL_SECONDS): void =>
  runInBackground(setCachedJson(key, value, ttlSeconds));

// Gives a key a new random value, so that copies built before now can be told apart. Throws when it fails.
export const changeMark = async (key: string, ttlSeconds: number): Promise<void> => {
  if (!redisClient) {
    return;
  }

  try {
    await timed("cache", describeCacheKey(key), () => redisClient.set(key, crypto.randomUUID(), { ex: ttlSeconds }));
  } catch (error) {
    logCacheError("save", describeCacheKey(key), error);
    throw error;
  }
};

// True for the first caller only, until `ttlSeconds` have passed. False when Redis is missing or failed.
export const claimOnce = async (key: string, ttlSeconds: number): Promise<boolean> => {
  if (!redisClient) {
    return false;
  }

  try {
    return (await redisClient.set(key, 1, { nx: true, ex: ttlSeconds })) === "OK";
  } catch (error) {
    logCacheError("save", describeCacheKey(key), error);
    return false;
  }
};

// Makes keys expire in `ttlSeconds`, for readers that may still be using them.
export const expireCached = async (keys: string[], ttlSeconds: number): Promise<void> => {
  if (!redisClient || !keys.length) {
    return;
  }

  try {
    const pipeline = redisClient.pipeline();
    keys.forEach((key) => pipeline.expire(key, ttlSeconds));
    await pipeline.exec();
  } catch (error) {
    logCacheError("clear", `${keys.length} old cached entries`, error);
  }
};

// Deletes the given keys, plus every key matching any of the `prefixes`. Returns how many were removed.
export const deleteCached = async (keys: string[], prefixes: string[] = []): Promise<number> => {
  if (!redisClient) {
    return 0;
  }

  const toDelete = new Set(keys);

  try {
    return await timed("cache", "cache entries to clear", async () => {
      for (const prefix of prefixes) {
        let cursor = "0";

        do {
          const [next, found]: [string, string[]] = await redisClient.scan(cursor, { match: `${prefix}*`, count: 200 });
          cursor = String(next);
          found.forEach((key) => toDelete.add(key));
        } while (cursor !== "0");
      }

      if (!toDelete.size) {
        return 0;
      }

      floodGuard.forget(toDelete);

      return await redisClient.del(...toDelete);
    });
  } catch (error) {
    logCacheError("clear", `${toDelete.size} cached entries`, error);
    throw error;
  }
};

// Adds 1 to a counter that expires `ttlSeconds` after it was first set. Returns the new count,
// or null when Redis is missing or failed (callers should then let the request through).
export const incrementCounter = async (key: string, ttlSeconds: number): Promise<number | null> => {
  if (!redisClient) {
    return null;
  }

  try {
    return await timed("cache", "the form rate limit", async () => {
      const count = await redisClient.incr(key);
      if (count === 1) {
        await redisClient.expire(key, ttlSeconds);
      }
      return count;
    });
  } catch (error) {
    logWarn("cache", "Could not check the form rate limit, so the submission was let through.", {
      problem: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
};
