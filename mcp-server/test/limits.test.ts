import { test } from "node:test";
import assert from "node:assert/strict";
import { callerAddress, createApp } from "../src/app.ts";
import { countedAs, createRateLimiter } from "../src/rate-limit.ts";

const noBlock = { refusalsBeforeBlock: Infinity, blockMinutes: 60 };
const NOON = Date.UTC(2026, 0, 1, 12);

test("an address over its limit waits for the next minute; others are not affected", () => {
  let time = NOON;
  const limit = createRateLimiter({ perAddressPerMinute: 2, perMinute: 100, perDay: 100, ...noBlock }, () => time);
  assert.deepEqual([limit("a"), limit("a"), limit("a"), limit("b")], [0, 0, 60, 0]);
  time += 45_000;
  assert.equal(limit("a"), 15);
  time += 15_000;
  assert.equal(limit("a"), 0);
});

test("refused requests do not use up the shared limits", () => {
  const limit = createRateLimiter({ perAddressPerMinute: 1, perMinute: 2, perDay: 100, ...noBlock }, () => NOON);
  limit("a");
  for (let i = 0; i < 50; i++) assert.ok(limit("a") > 0);
  assert.equal(limit("b"), 0);
  assert.ok(limit("c") > 0);   // everyone together: 2 a minute
});

test("the daily limit holds across minutes and ends at midnight UTC", () => {
  let time = NOON;
  const limit = createRateLimiter({ perAddressPerMinute: 10, perMinute: 10, perDay: 2, ...noBlock }, () => time);
  limit("a"); limit("a");
  time += 3_600_000;
  assert.equal(limit("b"), 11 * 3600);
  time += 11 * 3_600_000;
  assert.equal(limit("b"), 0);
});

test("the caller's address is the one Google added, not one the caller made up", () => {
  assert.equal(callerAddress(new Headers({ "X-Forwarded-For": "1.1.1.1, 9.9.9.9" })), "9.9.9.9");
  assert.equal(callerAddress(new Headers()), "unknown");
});

test("the app limits /mcp, sends browsers elsewhere to the website, and refuses other addresses", async () => {
  const app = createApp(
    { load: async () => ({ tools: [], details: new Map() }) },
    createRateLimiter({ perAddressPerMinute: 1, perMinute: 10, perDay: 10, ...noBlock }),
    async (address) => address === "6.6.6.6",
    new Uint8Array(),
  );
  const list = (from: string) => app(new Request("https://x/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "X-Forwarded-For": from },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  }));
  assert.equal((await list("fake1, 9.9.9.9")).status, 200);
  const challenge = await app(new Request("https://x/.well-known/openai-apps-challenge"));
  assert.equal(challenge.status, 200);
  assert.match(await challenge.text(), /^[\w-]{43}$/);   // the token alone, without a line break
  const refused = await list("fake2, 9.9.9.9");
  assert.equal(refused.status, 429);
  assert.ok(Number(refused.headers.get("Retry-After")) > 0);
  assert.equal((await list("9.9.9.9, 6.6.6.6")).status, 403);
  assert.equal((await list("6.6.6.6, 8.8.8.8")).status, 200);   // a made-up address blocks nobody
  assert.equal((await app(new Request("https://x/"))).headers.get("Location"), "https://designindex.xyz/");
  assert.equal((await app(new Request("https://x/other", { method: "POST" }))).status, 404);
});

test("an address that keeps going after being refused is blocked for an hour; assistants on the list never are", () => {
  let time = NOON;
  const told: string[] = [];
  const limit = createRateLimiter(
    { perAddressPerMinute: 2, perMinute: 100, perDay: 1000, refusalsBeforeBlock: 3, blockMinutes: 60 },
    () => time,
    { neverBlock: (address) => address === "c", onBlock: (address) => told.push(address) },
  );
  assert.deepEqual(Array.from({ length: 6 }, () => limit("a")), [0, 0, 60, 60, 3600, 3600]);
  for (let i = 0; i < 50; i++) limit("c");
  assert.deepEqual(told, ["a"]);
  time += 60_000;
  assert.deepEqual([limit("a"), limit("b"), limit("c")], [3540, 0, 0]);
  time += 3_540_000;
  assert.equal(limit("a"), 0);
});

test("being refused because everyone together is over the limit blocks nobody", () => {
  const limit = createRateLimiter({ perAddressPerMinute: 5, perMinute: 1, perDay: 1000, refusalsBeforeBlock: 2, blockMinutes: 60 }, () => NOON);
  limit("a");
  for (let i = 0; i < 20; i++) assert.equal(limit("b"), 60);
});

test("IPv6 addresses of one /64 count as one", () => {
  assert.equal(countedAs("2001:db8:1:2::9"), "2001:db8:1:2::/64");
  assert.equal(countedAs("2001:0db8:0001:0002:aaaa:bbbb:cccc:dddd"), "2001:db8:1:2::/64");
  assert.equal(countedAs("2001:db8::1"), "2001:db8:0:0::/64");
  assert.equal(countedAs("::1"), "0:0:0:0::/64");
  assert.equal(countedAs("1.2.3.4"), "1.2.3.4");
  assert.equal(countedAs("unknown"), "unknown");
});
