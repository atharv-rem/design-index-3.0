import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { createApp } from "../src/app.ts";
import { createRateLimiter } from "../src/rate-limit.ts";

const file = new Uint8Array(await readFile(new URL("../../plugin/.claude-plugin/icon.png", import.meta.url)));
const app = (perAddressPerMinute = 100) => createApp(
  { load: async () => ({ tools: [], details: new Map() }) },
  createRateLimiter({ perAddressPerMinute, perMinute: 100, perDay: 100, refusalsBeforeBlock: Infinity, blockMinutes: 60 }),
  async () => false,
  file,
);
// No sign-in details of any kind are sent.
const ask = (method: string, path = "/icon.png") => new Request(`https://mcp.designindex.xyz${path}`, { method });

test("the logo is a 512x512 PNG", () => {
  const view = new DataView(file.buffer, file.byteOffset);
  assert.deepEqual([...file.slice(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.deepEqual([view.getUint32(16), view.getUint32(20)], [512, 512]);   // width and height in the PNG header
});

test("anyone can get the logo at /icon.png, without a redirect", async () => {
  for (const method of ["GET", "HEAD"]) {
    const response = await app()(ask(method));
    assert.equal(response.status, 200, method);
    assert.equal(response.headers.get("Location"), null);
    assert.equal(response.headers.get("WWW-Authenticate"), null);
    assert.equal(response.headers.get("Content-Type"), "image/png");
    assert.equal(response.headers.get("Content-Length"), String(file.byteLength));
    assert.equal(response.headers.get("Cache-Control"), "public, max-age=86400");
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()), method === "GET" ? file : new Uint8Array());
  }
});

test("the logo counts toward the rate limit, and other addresses still behave as before", async () => {
  const limited = app(1);
  assert.equal((await limited(ask("GET"))).status, 200);
  assert.equal((await limited(ask("GET"))).status, 429);
  assert.equal((await app()(ask("POST"))).status, 404);
  assert.equal((await app()(ask("GET", "/other.png"))).status, 302);
});
