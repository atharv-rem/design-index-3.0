import { test } from "node:test";
import assert from "node:assert/strict";
import { handleReport } from "../src/off-switch.ts";

const message = (report: unknown) => JSON.stringify({ message: { data: Buffer.from(JSON.stringify(report)).toString("base64") } });

async function run(body: string, { allowed = true, fails = false } = {}) {
  let turnedOff = 0;
  const levels: string[] = [];
  const status = await handleReport(body, {
    turnOff: async () => { if (fails) throw new Error("down"); turnedOff++; },
    allowed: async () => allowed,
  }, (severity) => levels.push(severity));
  return { status, turnedOff, last: levels.at(-1) };
}

test("billing is turned off when the cost reaches the budget, not before", async () => {
  assert.deepEqual(await run(message({ costAmount: 92.99, budgetAmount: 93 })), { status: 204, turnedOff: 0, last: "INFO" });
  assert.deepEqual(await run(message({ costAmount: 0, budgetAmount: 93 })), { status: 204, turnedOff: 0, last: "INFO" });
  assert.deepEqual(await run(message({ costAmount: 93, budgetAmount: 93 })), { status: 204, turnedOff: 1, last: "WARNING" });
});

test("anything that is not a budget report changes nothing", async () => {
  for (const body of ["", "{}", "null", message("hello"), message({ costAmount: "99", budgetAmount: 1 }), message({ costAmount: 5 }), message({ costAmount: 5, budgetAmount: 0 })]) {
    assert.deepEqual(await run(body), { status: 204, turnedOff: 0, last: "ERROR" });
  }
});

test("a failure is sent again, and a lost permission is reported while the cost is still low", async () => {
  assert.deepEqual(await run(message({ costAmount: 100, budgetAmount: 93 }), { fails: true }), { status: 500, turnedOff: 0, last: "ERROR" });
  assert.deepEqual(await run(message({ costAmount: 1, budgetAmount: 93 }), { allowed: false }), { status: 204, turnedOff: 0, last: "ERROR" });
});
