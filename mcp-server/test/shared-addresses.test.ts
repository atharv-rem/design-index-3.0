import assert from "node:assert/strict";
import { test } from "node:test";
import { shared } from "../src/shared-addresses.ts";

test("the addresses Claude's and ChatGPT's users share are recognised, and others are not", () => {
  assert.deepEqual(shared.invalid, []);
  // The ChatGPT ones were seen in our logs on 24 December 2026 (openai-mcp/1.0.0).
  for (const address of ["160.79.104.10", "153.61.208.1", "9.129.55.240", "9.129.55.254"]) assert.equal(shared.has(address), true, address);
  for (const address of ["8.8.8.8", "203.0.113.7", "9.130.0.1", "2001:db8::1", "unknown"]) assert.equal(shared.has(address), false, address);
});
