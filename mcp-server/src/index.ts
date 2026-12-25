// The Design Index MCP server: https://mcp.designindex.xyz/mcp
// Runs on Google Cloud Run, apart from the website (Vercel). It shares the website's search code (../src/lib).
import { serve } from "@hono/node-server";
import icon from "../../plugin/.claude-plugin/icon.png";   // built into dist/index.mjs (--loader:.png=binary)
import { searchQuery } from "../../src/lib/search-engine.ts";
import { createApp } from "./app.ts";
import { createBlocklist } from "./blocklist.ts";
import { createRateLimiter } from "./rate-limit.ts";
import { shared } from "./shared-addresses.ts";
import { createSnapshotStore } from "./snapshot.ts";
import { readStored } from "./storage.ts";

const location = process.env.SNAPSHOT_LOCATION;
if (!location) throw new Error("SNAPSHOT_LOCATION is not set.");

// One JSON object per line: Cloud Logging reads `severity` and `message`.
const log = (message: string, fields: object = {}) => console.log(JSON.stringify({ severity: "INFO", message, ...fields }));
const logProblem = (severity: "WARNING" | "ERROR") => (message: string, error: unknown) =>
  console.error(JSON.stringify({ severity, message, error: error instanceof Error ? error.message : String(error) }));
const logError = logProblem("ERROR");

const load = createSnapshotStore((known) => readStored(location, known), logError);
const blocklist = process.env.BLOCKLIST_LOCATION;
const blocked = createBlocklist(async (known) => (blocklist ? readStored(blocklist, known) : null), logError);
const app = createApp(
  {
    load,
    // Never log the search words: they come from someone's conversation, and designindex.xyz/privacy says we don't.
    onSearch: ({ results }) => log("search", { matches: results.length }),
    onTool: (id, tool) => log("tool", { id, name: tool?.tool_name ?? null }),
    onError: logError,
    onRefused: logProblem("WARNING"),
  },
  createRateLimiter(
    { perAddressPerMinute: 300, perMinute: 600, perDay: 20_000, refusalsBeforeBlock: 300, blockMinutes: 60 },
    Date.now,
    { neverBlock: shared.has, onBlock: (address) => log("blocked for an hour: too many requests", { address }) },
  ),
  blocked,
  icon,
);

// Loaded before the first request is let in. If that fails the server starts anyway and tries again on a request.
// The search also prepares its language model and word lists the first time, so that is done here too.
await blocked("");
await load().then(({ tools }) => searchQuery(tools, "icon")).catch((error) => logError("The tools could not be loaded at the start.", error));

const server = serve({ fetch: app, port: Number(process.env.PORT ?? 8080), hostname: "0.0.0.0" }, ({ port }) => log("started", { port }));
process.on("SIGTERM", () => server.close(() => process.exit(0)));
