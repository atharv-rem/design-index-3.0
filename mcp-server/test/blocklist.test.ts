import { test } from "node:test";
import assert from "node:assert/strict";
import { createBlocklist, parseBlocklist } from "../src/blocklist.ts";
import type { Stored } from "../src/storage.ts";

const stored = (version: string, text: string): Stored => ({ version, bytes: new TextEncoder().encode(text) });

test("addresses, ranges and comments; one IPv6 address stands for its /64", () => {
  const { has, invalid } = parseBlocklist("# list\r\n1.2.3.4  # 2026-01-01 spam\n10.1.0.0/16\n\n2001:db8:1:2::9\n");
  assert.deepEqual(invalid, []);
  assert.deepEqual(["1.2.3.4", "10.1.200.3", "2001:db8:1:2:aaaa::1", "::ffff:1.2.3.4"].map(has), [true, true, true, true]);
  assert.deepEqual(["1.2.3.5", "10.2.0.1", "2001:db8:1:3::9", "unknown", ""].map(has), [false, false, false, false, false]);
});

test("mistakes are skipped and reported, and do not block the internet", () => {
  const { has, invalid } = parseBlocklist("0.0.0.0/0\n::/0\nhello\n1.2.3.4/\n1.2.3.4/33\n1.2.3.4/24/1\n5.5.5.5");
  assert.equal(invalid.length, 6);
  assert.deepEqual([has("8.8.8.8"), has("1.2.3.4"), has("5.5.5.5")], [false, false, true]);
});

test("a changed list is picked up after 2 minutes; a failed read keeps the old one; a removed file unblocks", async () => {
  let time = 0;
  let next: () => Stored | "unchanged" | null = () => null;
  const errors: string[] = [];
  let reads = 0;
  const blocked = createBlocklist(async () => { reads++; return next(); }, (message) => errors.push(message), () => time);
  assert.equal(await blocked("1.2.3.4"), false);
  next = () => stored("1", "1.2.3.4");
  assert.equal(await blocked("1.2.3.4"), false);
  time += 120_000;
  assert.deepEqual(await Promise.all([blocked("1.2.3.4"), blocked("4.4.4.4")]), [true, false]);
  assert.equal(reads, 2);
  time += 120_000;
  next = () => { throw new Error("down"); };
  assert.equal(await blocked("1.2.3.4"), true);
  assert.equal(errors.length, 1);
  time += 120_000;
  next = () => null;
  assert.equal(await blocked("1.2.3.4"), false);
});
