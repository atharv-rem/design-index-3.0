// The refresh job against stand-ins for Redis and Supabase, counting what it asks of Redis.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pack } from "../../src/lib/search-index-parts.ts";
import { refresh } from "../src/refresh.ts";
import { createSnapshotStore, decode, encode } from "../src/snapshot.ts";
import { readStored, writeStored } from "../src/storage.ts";

const HOUR = 3_600_000;
const tool = { primary_key: 1, tool_name: "React Bits", website: "https://reactbits.dev", category: "ui", seo_keywords: ["react"], description: "", og_image_link: "", pages: null };
const realFetch = globalThis.fetch;
let folder: string;
let redis: Record<string, unknown>;
let redisReads: string[];
let rows: object[];

const settings = () => ({ redisUrl: "https://redis.test", redisToken: "t", supabaseUrl: "https://db.test", supabaseKey: "k", location: join(folder, "copy.gz") });
const setIndex = (mark: string | null) => {
  const chunks = pack([tool], 100);
  redis = { "design-index:search:index:v2": { builtAt: 1, mark, chunks: chunks.map((_, i) => `c${i}`) } };
  chunks.forEach((gz, i) => { redis[`c${i}`] = { gz }; });
};

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "mcp-"));
  redisReads = [];
  rows = [{ primary_key: 1, tool_name: "React Bits", category: "ui", pricing: "free, paid", website: "reactbits.dev" }];
  setIndex("m1");
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    if (String(url).startsWith("https://db.test")) return Response.json(rows);
    const [, key] = JSON.parse(String(init.body));
    redisReads.push(key);
    return Response.json({ result: key in redis ? JSON.stringify(redis[key]) : null });
  }) as typeof fetch;
});
afterEach(async () => {
  globalThis.fetch = realFetch;
  await rm(folder, { recursive: true });
});

test("the first run makes a copy with the search index and the details", async () => {
  assert.notEqual(await refresh(settings()), "unchanged");
  const file = decode(await readFile(settings().location));
  assert.equal(file.tools[0].tool_name, "React Bits");
  assert.equal(file.details[0].pricing, "free,paid");
});

test("without an edit a run costs Redis one small read; an edit or a day makes a new copy", async () => {
  await refresh(settings(), 0);
  redisReads = [];
  (redis["design-index:search:index:v2"] as { builtAt: number }).builtAt = 2;   // the website's hourly rebuild
  assert.equal(await refresh(settings(), 6 * HOUR), "unchanged");
  assert.deepEqual(redisReads, ["design-index:search:index:v2"]);
  setIndex("m2");
  assert.notEqual(await refresh(settings(), 12 * HOUR), "unchanged");
  assert.equal(await refresh(settings(), 18 * HOUR), "unchanged");
  assert.notEqual(await refresh(settings(), 36 * HOUR), "unchanged");
});

test("a missing part, or no tools, fails and leaves the old copy", async () => {
  await refresh(settings(), 0);
  const before = await readFile(settings().location);
  setIndex("m2");
  delete redis.c0;
  await assert.rejects(refresh(settings(), HOUR), /missing/);
  setIndex("m2");
  rows = [];
  await assert.rejects(refresh(settings(), HOUR), /no tools/);
  redis = {};
  await assert.rejects(refresh(settings(), HOUR), /no search index/);
  assert.deepEqual(await readFile(settings().location), before);
});

test("the server picks up a new copy, downloads once for many requests, and keeps the old copy when storage fails", async () => {
  const copy = (name: string) => encode({ savedAt: 0, mark: null, tools: [{ ...tool, tool_name: name }], details: [] });
  const { location } = settings();
  await writeStored(location, copy("Old"));
  let time = 0, reads = 0, broken = false;
  const errors: string[] = [];
  const load = createSnapshotStore(async (known) => {
    reads++;
    if (broken) throw new Error("down");
    return readStored(location, known);
  }, (message) => errors.push(message), () => time);
  const name = async () => (await load()).tools[0].tool_name;

  assert.deepEqual(await Promise.all([name(), name(), name()]), ["Old", "Old", "Old"]);
  assert.equal(reads, 1);
  await new Promise((r) => setTimeout(r, 20));   // a different modification time
  await writeStored(location, copy("New"));
  assert.equal(await name(), "Old");
  time += HOUR;
  assert.equal(await name(), "New");
  time += HOUR;
  assert.equal(await name(), "New");   // unchanged
  broken = true;
  time += HOUR;
  assert.equal(await name(), "New");
  await name();
  assert.equal(errors.length, 1);   // tried again after 10 minutes, not on every request
});
