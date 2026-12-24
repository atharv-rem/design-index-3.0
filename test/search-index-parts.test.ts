// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { addPages, groupByWords, mapLimit, pack, unpack } from "../src/lib/search-index-parts.ts";
import type { IndexTool } from "../src/lib/search-engine.ts";

const tool = (primary_key: number, words: number): IndexTool => ({
  primary_key, tool_name: `T${primary_key}`, website: "", category: "ui", description: "", og_image_link: "",
  seo_keywords: Array.from({ length: words }, (_, i) => `w${i}`),
});

test("groups hold about maxWords keywords; a bigger tool is alone; tools without keywords are skipped", () => {
  const groups = groupByWords([tool(1, 40), tool(2, 50), tool(3, 20), tool(4, 500), tool(5, 0), tool(6, 10)], 100);
  assert.deepEqual(groups, [[1, 2], [3], [4], [6]]);
  assert.deepEqual(groupByWords([], 100), []);
});

test("mapLimit keeps the order, never runs more than the limit, and stops after a failure", async () => {
  let running = 0, most = 0;
  const out = await mapLimit([30, 5, 20, 1, 10], 2, async (ms) => {
    most = Math.max(most, ++running);
    await new Promise((r) => setTimeout(r, ms));
    running--;
    return ms * 2;
  });
  assert.deepEqual(out, [60, 10, 40, 2, 20]);
  assert.equal(most, 2);

  let started = 0;
  await assert.rejects(mapLimit([1, 2, 3, 4, 5, 6], 2, async () => { started++; throw new Error("timeout"); }), /timeout/);
  assert.ok(started <= 2);
});

test("page data goes on its tool; a tool without any gets null", () => {
  const [a, b] = addPages([tool(1, 1), tool(2, 1)], [{ primary_key: 1, tool_pages: 9, words: { w0: [3, "https://a.com/x", 0] } }]);
  assert.deepEqual(a.pages, { size: 9, words: { w0: [3, "https://a.com/x", 0] } });
  assert.equal(b.pages, null);
});

test("pack and unpack give the same tools back, in pieces under the length asked for", () => {
  const tools = [{ ...tool(1, 3000), description: "café ✓" }, tool(2, 5)];
  const pieces = pack(tools, 1000);
  assert.ok(pieces.length > 1 && pieces.every((p) => p.length <= 1000));
  assert.deepEqual(unpack(pieces), tools);
  assert.throws(() => unpack(pieces.slice(1)));
});
