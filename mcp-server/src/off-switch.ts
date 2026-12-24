// Turns off billing for this Google Cloud project when a month's cost reaches the budget. The MCP server then goes
// offline until billing is turned on again by hand. A private service of its own: only Google's Pub/Sub may call it,
// each time the budget reports the cost (a few times a day). Set up by off-switch.sh.
import { createServer } from "node:http";
import { googleToken } from "./storage.ts";

export type BudgetReport = { costAmount: number; budgetAmount: number; currencyCode?: string };

/** Reads the budget's report out of a Pub/Sub message. Null when it is anything else. */
export function readReport(body: string): BudgetReport | null {
  try {
    const report = JSON.parse(Buffer.from(JSON.parse(body).message.data, "base64").toString("utf8"));
    return Number.isFinite(report.costAmount) && report.budgetAmount > 0 ? report : null;
  } catch {
    return null;
  }
}

/** Returns the HTTP status for Pub/Sub: anything but a 2xx makes it send the report again. */
export async function handleReport(
  body: string,
  billing: { turnOff: () => Promise<void>; allowed: () => Promise<boolean> },
  log: (severity: "INFO" | "WARNING" | "ERROR", message: string, fields?: object) => void,
): Promise<number> {
  const report = readReport(body);
  if (!report) {
    log("ERROR", "This is not a budget report. It was ignored.");
    return 204;
  }
  const { costAmount: cost, budgetAmount: budget, currencyCode: currency } = report;
  try {
    if (cost >= budget) {
      log("WARNING", "The cost reached the budget. Turning off billing.", { cost, budget, currency });
      await billing.turnOff();
      log("WARNING", "Billing is off. The MCP server goes offline.", { cost, budget, currency });
    } else if (await billing.allowed()) {
      log("INFO", "The cost is under the budget. The off switch is ready.", { cost, budget, currency });
    } else {
      // found out now, while nothing is wrong, and not on the day it is needed
      log("ERROR", "The off switch has lost its permission to turn off billing. Run off-switch.sh again.");
    }
    return 204;
  } catch (error) {
    log("ERROR", "The off switch failed. Google will send the report again.", { error: String(error) });
    return 500;
  }
}

function googleBilling(project: string) {
  const call = async (method: string, url: string, body: object) => {
    const response = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${await googleToken()}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error(`Google answered ${response.status}: ${(await response.text()).slice(0, 300)}`);
    return response.json() as Promise<{ billingEnabled?: boolean; permissions?: string[] }>;
  };
  return {
    turnOff: async () => {
      const after = await call("PUT", `https://cloudbilling.googleapis.com/v1/projects/${project}/billingInfo`, { billingAccountName: "" });
      if (after.billingEnabled) throw new Error("Billing is still on.");
    },
    allowed: async () => {
      const permission = "resourcemanager.projects.deleteBillingAssignment";
      const answer = await call("POST", `https://cloudresourcemanager.googleapis.com/v1/projects/${project}:testIamPermissions`, { permissions: [permission] });
      return answer.permissions?.includes(permission) ?? false;
    },
  };
}

if (process.env.OFF_SWITCH_PROJECT) {
  const billing = googleBilling(process.env.OFF_SWITCH_PROJECT);
  createServer(async (request, response) => {
    let body = "";
    for await (const part of request) if ((body += part).length > 100_000) break;
    response.statusCode = await handleReport(body, billing, (severity, message, fields) =>
      console.log(JSON.stringify({ severity, message, ...fields })));
    response.end();
  }).listen(Number(process.env.PORT ?? 8080));
}
