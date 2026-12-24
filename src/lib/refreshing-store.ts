// Keeps one large value (the search index) ready to use: a visitor gets the saved copy at once, and when that
// copy is out of date a new one is built after the response. Only a visitor who finds no copy at all waits.
//
// A copy is out of date when it is older than `freshMs`, or when the mark in the cache is not the one it was
// built with. The mark changes on every edit. It is read before the data is loaded, so an edit made during
// a build leaves the new copy out of date too, and it is built again.

/** What is known about a saved copy without reading all of it. */
export type Head = { builtAt: number; mark: string | null };

export type StoreParts<T, H extends Head> = {
  /** Builds the value from the database. */
  load: () => Promise<T>;
  readMark: () => Promise<string | null>;
  readHead: () => Promise<H | null>;
  /** The value of a saved copy, or null when part of it is missing or damaged. */
  readBody: (head: H) => Promise<T | null>;
  save: (value: T, head: Head) => Promise<void>;
  /** True for one server only, until some time has passed: that one builds the new copy. */
  claimRefresh: () => Promise<boolean>;
  /** Lets work finish after the response is sent. */
  inBackground: (work: Promise<unknown>) => void;
  onRefreshError: (error: unknown) => void;
  now?: () => number;
};

export type StoreTimes = {
  /** A saved copy older than this is built again. */
  freshMs: number;
  /** How long a server uses the copy in its memory before looking at the cache again. */
  recheckMs: number;
  /** The same, while the copy is known to be out of date or the last refresh failed. */
  retryMs: number;
  /** A copy in memory that was not checked for this long is not used without looking at the cache first. */
  maxUncheckedMs: number;
};

export const createRefreshingStore = <T, H extends Head>(parts: StoreParts<T, H>, times: StoreTimes) => {
  const now = parts.now ?? Date.now;
  let memory: { value: T; builtAt: number; checkedAt: number; recheckAt: number } | null = null;
  let checking: Promise<T> | null = null;
  let building: Promise<T> | null = null;

  const remember = (value: T, builtAt: number) => {
    memory = { value, builtAt, checkedAt: now(), recheckAt: now() + times.recheckMs };
  };

  const refreshFailed = (error: unknown) => {
    if (memory) memory.recheckAt = now() + times.retryMs;
    parts.onRefreshError(error);
  };

  const build = (): Promise<T> =>
    (building ??= (async () => {
      const mark = await parts.readMark();
      const builtAt = now();
      const value = await parts.load();
      remember(value, builtAt);
      parts.inBackground(parts.save(value, { builtAt, mark }).catch(parts.onRefreshError));
      return value;
    })().finally(() => {
      building = null;
    }));

  const check = (): Promise<T> =>
    (checking ??= (async () => {
      const [head, mark] = await Promise.all([parts.readHead(), parts.readMark()]);
      if (!head) return build();

      if (memory && memory.builtAt >= head.builtAt) {
        // The same copy: keep the same object, without downloading it again.
        memory.checkedAt = now();
        memory.recheckAt = now() + times.recheckMs;
      } else {
        const value = await parts.readBody(head);
        if (value === null) return build();
        remember(value, head.builtAt);
      }

      const current = memory!;
      if (now() - head.builtAt >= times.freshMs || head.mark !== mark) {
        current.recheckAt = now() + times.retryMs;
        parts.inBackground(
          parts.claimRefresh().then((mine) => (mine ? build() : null)).catch(refreshFailed),
        );
      }
      return current.value;
    })().finally(() => {
      checking = null;
    }));

  /** The value. Throws only when there is no copy anywhere and it cannot be built. */
  return async (): Promise<T> => {
    if (memory) {
      if (now() < memory.recheckAt) return memory.value;
      if (now() - memory.checkedAt < times.maxUncheckedMs) {
        const { value } = memory;
        parts.inBackground(check().catch(refreshFailed));
        return value;
      }
    }
    try {
      return await check();
    } catch (error) {
      if (!memory) throw error;
      refreshFailed(error);
      return memory.value;
    }
  };
};
