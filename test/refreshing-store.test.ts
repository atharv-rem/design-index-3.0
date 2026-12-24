// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRefreshingStore, type Head } from "../src/lib/refreshing-store.ts";

const MIN = 60_000;
const TIMES = { freshMs: 60 * MIN, recheckMs: 5 * MIN, retryMs: MIN / 2, maxUncheckedMs: 60 * MIN };

// A pretend database and cache, shared by every server made with `server()`.
const world = () => {
  const w = {
    clock: 1_000_000_000,
    db: "v1",
    dbDown: false,
    cacheDown: false,
    gate: null as Promise<void> | null,   // holds database reads until it resolves
    mark: null as string | null,
    copy: null as { head: Head; body: string | null } | null,
    claimedUntil: 0,
    loads: 0,
    downloads: 0,
    errors: 0,
    work: [] as Promise<unknown>[],
    edit(value: string) { w.db = value; w.mark = `mark-${value}`; },
    async settle() { while (w.work.length) await Promise.all(w.work.splice(0)); },
    server: () =>
      createRefreshingStore<{ v: string }, Head>(
        {
          load: async () => {
            w.loads++;
            const v = w.db;
            await w.gate;
            if (w.dbDown) throw new Error("db down");
            return { v };
          },
          readMark: async () => (w.cacheDown ? null : w.mark),
          readHead: async () => (w.cacheDown ? null : w.copy?.head ?? null),
          readBody: async () => { w.downloads++; return w.copy?.body ? JSON.parse(w.copy.body) : null; },
          save: async (value, head) => { if (!w.cacheDown) w.copy = { head, body: JSON.stringify(value) }; },
          claimRefresh: async () => {
            if (w.cacheDown || w.clock < w.claimedUntil) return false;
            w.claimedUntil = w.clock + MIN / 2;
            return true;
          },
          inBackground: (work) => { w.work.push(work); },
          onRefreshError: () => { w.errors++; },
          now: () => w.clock,
        },
        TIMES,
      ),
  };
  return w;
};

test("no copy anywhere: loads from the database once, however many searches wait for it", async () => {
  const w = world(), get = w.server();
  const all = await Promise.all([get(), get(), get()]);
  assert.deepEqual(all.map((x) => x.v), ["v1", "v1", "v1"]);
  assert.equal(w.loads, 1);
  await w.settle();
  assert.equal((await w.server()()).v, "v1");   // another server uses the saved copy
  assert.equal(w.loads, 1);
});

test("after an edit a search gets the old copy without waiting for the database, then the new one", async () => {
  const w = world();
  await w.server()(); await w.settle();
  w.edit("v2");
  let open = () => {};
  w.gate = new Promise((r) => { open = r; });   // the database does not answer yet
  const get = w.server();
  assert.equal((await get()).v, "v1");
  open(); await w.settle();
  assert.equal((await get()).v, "v2");
  assert.equal((await w.server()()).v, "v2");
});

test("when the hour is up a search gets the old copy, and a new one is built", async () => {
  const w = world();
  await w.server()(); await w.settle();
  w.db = "v2";   // changed without an edit message
  w.clock += 59 * MIN;
  await w.server()(); await w.settle();
  assert.equal(w.loads, 1);
  w.clock += MIN;
  const get = w.server();
  assert.equal((await get()).v, "v1");
  await w.settle();
  assert.equal((await get()).v, "v2");
});

test("a warm server answers from memory while it looks for a newer copy", async () => {
  const w = world(), get = w.server();
  const first = await get(); await w.settle();
  w.clock += 6 * MIN;
  assert.equal(await get(), first); await w.settle();
  assert.equal(await get(), first);
  assert.equal(w.downloads, 0);   // nothing changed: the same object, not downloaded again
  w.edit("v2");
  w.clock += 6 * MIN;
  assert.equal((await get()).v, "v1"); await w.settle();
  assert.equal((await get()).v, "v2");
});

test("many edits and many servers start one build at a time", async () => {
  const w = world();
  await w.server()(); await w.settle();
  const servers = Array.from({ length: 5 }, () => w.server());
  for (let i = 0; i < 50; i++) { w.edit(`e${i}`); await servers[i % 5](); }
  await w.settle();
  assert.equal(w.loads, 2);
  // every server has the last edit after its next two checks (one may start the build, the next one finds it)
  for (let round = 0; round < 2; round++) {
    w.clock += 5 * MIN;
    for (const get of servers) { await get(); await w.settle(); }
  }
  for (const get of servers) assert.equal((await get()).v, "e49");
  assert.equal(w.loads, 3);
});

test("an edit made during a build is not lost", async () => {
  const w = world();
  await w.server()(); await w.settle();
  w.edit("v2");
  let open = () => {};
  w.gate = new Promise((r) => { open = r; });
  const get = w.server();
  await get();
  await new Promise((r) => setTimeout(r, 5));   // the build has read v2 and is still running
  w.edit("v3");
  open(); w.gate = null; await w.settle();
  assert.equal(JSON.parse(w.copy!.body!).v, "v2");
  w.clock += MIN;
  const other = w.server();
  await other(); await w.settle();
  assert.equal((await other()).v, "v3");
});

test("a failed build keeps the old copy and is tried again later", async () => {
  const w = world();
  await w.server()(); await w.settle();
  w.edit("v2"); w.dbDown = true;
  const get = w.server();
  assert.equal((await get()).v, "v1"); await w.settle();
  assert.equal((await get()).v, "v1"); await w.settle();
  assert.equal(w.errors, 1);
  assert.equal(w.loads, 2);   // not once per search
  w.dbDown = false; w.clock += MIN;
  await get(); await w.settle();
  assert.equal((await get()).v, "v2");
});

test("a copy with a missing part is built again", async () => {
  const w = world();
  await w.server()(); await w.settle();
  w.copy!.body = null; w.db = "v2";
  assert.equal((await w.server()()).v, "v2");
});

test("without a cache it still works, and it fails only when there is nothing to use", async () => {
  const w = world(); w.cacheDown = true;
  const get = w.server();
  assert.equal((await get()).v, "v1");
  w.db = "v2"; w.clock += 6 * MIN;
  assert.equal((await get()).v, "v1"); await w.settle();
  assert.equal((await get()).v, "v2");
  w.dbDown = true; w.clock += 120 * MIN;
  assert.equal((await get()).v, "v2");
  await assert.rejects(w.server()(), /db down/);
});
