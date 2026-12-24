// Keeps a flood of requests from using up Redis's monthly limits. Anyone can skip the CDN by adding text to an
// address (/193/Uncut?x=1), and every such request would read Redis again.
//
// Normally every read goes to Redis, so an edit shows at once. When this server instance reads much more than
// usual, it answers from copies in its own memory until things have been quiet for a while. Those copies can be a
// few minutes old, so the middleware keeps responses made during that time out of the CDN.

type Limits = {
  /** More reads than this in one minute is a flood. */
  readsPerMinute: number;
  /** How long after that the copies stay in use. */
  calmDownMs: number;
  /** A copy older than this is read from Redis again. */
  maxAgeMs: number;
  maxCopies: number;
};

export const createFloodGuard = (limits: Limits, now: () => number = Date.now) => {
  const copies = new Map<string, { value: unknown; at: number }>();
  let minute = -1;
  let reads = 0;
  let floodUntil = 0;

  const isFlooded = () => now() < floodUntil;

  return {
    isFlooded,
    /** Counts one read. Returns the copy to use instead of reading Redis, or undefined to read Redis. */
    read<T>(key: string): T | undefined {
      const time = now();
      const thisMinute = Math.floor(time / 60_000);
      if (thisMinute !== minute) {
        minute = thisMinute;
        reads = 0;
      }
      if (++reads > limits.readsPerMinute) floodUntil = time + limits.calmDownMs;
      if (!isFlooded()) return undefined;

      const copy = copies.get(key);
      // cloned, so that a page changing its data does not change the copy
      return copy && time - copy.at < limits.maxAgeMs ? (structuredClone(copy.value) as T) : undefined;
    },
    remember(key: string, value: unknown) {
      copies.delete(key);
      copies.set(key, { value: structuredClone(value), at: now() });
      if (copies.size > limits.maxCopies) copies.delete(copies.keys().next().value!);
    },
    forget(keys: Iterable<string>) {
      for (const key of keys) copies.delete(key);
    },
  };
};
