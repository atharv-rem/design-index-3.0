import { test } from "node:test";
import assert from "node:assert/strict";
import { createFloodGuard } from "../src/lib/flood-guard.ts";

const setup = () => {
  let time = 60_000_000;
  const guard = createFloodGuard({ readsPerMinute: 3, calmDownMs: 600_000, maxAgeMs: 600_000, maxCopies: 2 }, () => time);
  return { guard, wait: (ms: number) => { time += ms; } };
};

test("normal traffic always reads Redis, so an edit shows at once", () => {
  const { guard, wait } = setup();
  guard.remember("a", 1);
  for (let i = 0; i < 30; i++) {
    assert.equal(guard.read("a"), undefined);
    wait(30_000);
  }
  assert.equal(guard.isFlooded(), false);
});

test("a flood is answered from memory until it has been calm for a while", () => {
  const { guard, wait } = setup();
  guard.remember("a", { n: 1 });
  for (let i = 0; i < 3; i++) assert.equal(guard.read("a"), undefined);
  assert.deepEqual(guard.read("a"), { n: 1 });
  assert.equal(guard.read("not seen before"), undefined);
  wait(60_000);   // a new minute does not end it
  assert.deepEqual(guard.read("a"), { n: 1 });
  wait(600_000);
  assert.equal(guard.isFlooded(), false);
  assert.equal(guard.read("a"), undefined);
});

test("cleared, old and surplus copies are not used, and callers cannot change a copy", () => {
  const { guard, wait } = setup();
  guard.remember("a", [1]);
  guard.remember("b", [1]);
  for (let i = 0; i < 4; i++) guard.read("a");
  guard.read<number[]>("a")!.push(2);
  assert.deepEqual(guard.read("a"), [1]);
  guard.forget(["a"]);
  assert.equal(guard.read("a"), undefined);
  guard.remember("c", [1]);
  guard.remember("d", [1]);
  assert.equal(guard.read("b"), undefined);
  wait(599_000);
  for (let i = 0; i < 4; i++) guard.read("x");
  assert.deepEqual(guard.read("d"), [1]);
  wait(1_000);
  assert.equal(guard.read("d"), undefined);
});
