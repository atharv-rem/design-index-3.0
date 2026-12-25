// Run with: npm test (in mcp-server)
// Drives the real MCP server through HTTP requests, on a few made-up tools.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDesignIndexMcp, type McpData } from "../src/server.ts";
import type { ToolDetail } from "../../src/lib/tools.ts";
import type { IndexTool } from "../../src/lib/search-engine.ts";

const tool = (primary_key: number, tool_name: string, category: string, website: string, seo_keywords: string[]): IndexTool =>
  ({ primary_key, tool_name, category, website, seo_keywords, description: `About ${tool_name}`, og_image_link: "" });

const tools = [
  tool(1, "React Bits", "ui", "https://reactbits.dev/", ["animation", "react", "free"]),
  tool(2, "Be ui", "ui", "beui.dev", ["animation", "react"]),
  tool(3, "Icon Set", "icon", "https://icons.example/", ["icon", "svg", "free"]),
  // more than the 50-result limit, all matching "svg" as well as the icon set does
  ...Array.from({ length: 60 }, (_, i) => tool(100 + i, `Kit ${i}`, "illustration", `https://kit${i}.example/`, ["svg", "free", "vector"])),
];

const details = new Map(tools.map((t): [number, ToolDetail] => [t.primary_key, {
  id: t.primary_key, tool_name: t.tool_name, category: t.category, pricing: "paid", extended_description: "Long text", og_image_link: "", website_url: t.website,
}]));
const data: McpData = { load: async () => ({ tools, details }) };

const HEADERS = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
const post = (body: unknown, headers = {}, using = data) =>
  createDesignIndexMcp(using)(new Request("https://mcp.designindex.xyz/mcp", {
    method: "POST", headers: { ...HEADERS, ...headers }, body: JSON.stringify(body),
  }));

// The reply is plain JSON or one server-sent event, depending on the client's protocol version.
const read = async (response: Response) => {
  const text = await response.text();
  return JSON.parse(text.startsWith("{") ? text : text.split("\n").find((l) => l.startsWith("data: {"))!.slice(6));
};
const rpc = async (method: string, params: object = {}, using = data) =>
  read(await post({ jsonrpc: "2.0", id: 1, method, params }, { "MCP-Protocol-Version": "2025-06-18" }, using));
const call = async (name: string, args: object, using = data) => (await rpc("tools/call", { name, arguments: args }, using)).result;

test("an older client can connect and list the tools", async () => {
  const { result } = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  assert.equal(result.serverInfo.name, "design-index");
  assert.match(result.instructions, /search_design_tools/);
  assert.deepEqual(result.serverInfo.icons, [{ src: "https://mcp.designindex.xyz/icon.png", mimeType: "image/png", sizes: ["512x512"] }]);
  const list = (await rpc("tools/list")).result.tools;
  assert.deepEqual(list.map((t: any) => t.name).sort(), ["get_design_tool", "search_design_tools"]);
  assert.ok(list.every((t: any) => t.annotations.readOnlyHint === true));
  assert.deepEqual(list.find((t: any) => t.name === "search_design_tools").inputSchema.required, ["query"]);
});

test("a client of the 2026-07-28 spec can call a tool without connecting first", async () => {
  const response = await post({
    jsonrpc: "2.0", id: 1, method: "tools/call",
    params: {
      name: "search_design_tools", arguments: { query: "react animation" },
      _meta: {
        "io.modelcontextprotocol/protocolVersion": "2026-07-28",
        "io.modelcontextprotocol/clientCapabilities": {},
        "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
      },
    },
  }, { "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "tools/call", "Mcp-Name": "search_design_tools" });
  assert.equal(response.status, 200);
  const { result } = await read(response);
  assert.deepEqual(result.structuredContent.results.map((r: any) => r.name), ["React Bits", "Be ui"]);
});

test("a search result has pricing, tagged website and Design Index page, as data and as text", async () => {
  const result = await call("search_design_tools", { query: "react animation" });
  const [first, second] = result.structuredContent.results;
  assert.equal(first.pricing, "paid");
  assert.equal(first.design_index_url, "https://designindex.xyz/1/React%20Bits");
  assert.equal(first.website, "https://reactbits.dev/?utm_source=designindex.xyz&utm_medium=referral&utm_content=mcp");
  assert.match(second.website, /^https:\/\/beui\.dev\//);   // stored without https://
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
});

test("category finds tools that would fall outside the 50-result limit", async () => {
  const all = await call("search_design_tools", { query: "vector svg free", limit: 25 });
  assert.equal(all.structuredContent.results.length, 25);
  assert.ok(!all.structuredContent.results.some((r: any) => r.category === "icon"));
  const icons = await call("search_design_tools", { query: "vector svg free", category: "icon" });
  assert.deepEqual(icons.structuredContent.results.map((r: any) => r.name), ["Icon Set"]);
});

test("alternatives to a tool leave that tool out", async () => {
  const { structuredContent } = await call("search_design_tools", { query: "alternatives to react bits" });
  assert.deepEqual(structuredContent.results.map((r: any) => r.name), ["Be ui"]);
});

test("nothing found is an answer, not an error", async () => {
  const result = await call("search_design_tools", { query: "zzzxqj" });
  assert.ok(!result.isError);
  assert.deepEqual(result.structuredContent.results, []);
  assert.match(result.structuredContent.notes.at(-1), /Nothing matched/);
});

test("get_design_tool returns the write-up, and says so when the id is unknown", async () => {
  assert.equal((await call("get_design_tool", { id: 1 })).structuredContent.description, "Long text");
  const missing = await call("get_design_tool", { id: 999 });
  assert.equal(missing.isError, true);
  assert.match(missing.content[0].text, /no tool with id 999/);
});

test("bad arguments are refused", async () => {
  for (const args of [{}, { query: "  " }, { query: "icons", limit: 500 }, { query: "icons", category: "nope" }]) {
    const reply = await rpc("tools/call", { name: "search_design_tools", arguments: args });
    assert.ok(reply.error || reply.result.isError, JSON.stringify(args));
  }
});

test("a database failure is reported without its details; missing pricing does not fail the search", async () => {
  const errors: string[] = [];
  const onError = (message: string) => void errors.push(message);
  const broken = await call("search_design_tools", { query: "react" }, { ...data, onError, load: async () => { throw new Error("secret host"); } });
  assert.equal(broken.isError, true);
  assert.doesNotMatch(JSON.stringify(broken), /secret host/);
  assert.equal(errors.length, 1);

  const noPrices = await call("search_design_tools", { query: "react" }, { ...data, onError, load: async () => ({ tools, details: new Map() }) });
  assert.equal(noPrices.structuredContent.results.length, 2);
  assert.equal(errors.length, 1);
  assert.ok(!("pricing" in noPrices.structuredContent.results[0]));
});

const modern = (method: string, params: object, version = "2026-07-28") => [{
  jsonrpc: "2.0", id: 1, method,
  params: {
    ...params,
    _meta: {
      "io.modelcontextprotocol/protocolVersion": version,
      "io.modelcontextprotocol/clientCapabilities": {},
      "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
    },
  },
}, { "MCP-Protocol-Version": version, "Mcp-Method": method }] as const;

test("waiting for changes to the tools ends at once: there are none", { timeout: 5000 }, async () => {
  const { result } = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  assert.equal(result.capabilities.tools.listChanged, false);
  const response = await post(...modern("subscriptions/listen", { notifications: { toolsListChanged: true } }));
  assert.equal(response.status, 200);
  assert.match(await response.text(), /"resultType":"complete"/);   // text() only returns when the server ends the answer
});

test("a request that is not valid is reported as refused, a failure of ours as an error", async () => {
  const errors: string[] = [], refused: string[] = [];
  const using = { ...data, onError: (m: string) => void errors.push(m), onRefused: (_: string, e: unknown) => void refused.push(String(e)) };
  const [body, headers] = modern("tools/list", {}, "2025-06-18");
  assert.equal((await post(body, headers, using)).status, 400);
  const noType = await createDesignIndexMcp(using)(new Request("https://mcp.designindex.xyz/mcp", { method: "POST", body: "x" }));
  assert.equal(noType.status, 415);
  assert.equal(refused.length, 2);
  assert.match(refused[0], /Unsupported protocol version: 2025-06-18/);
  assert.equal(errors.length, 0);
  await rpc("tools/call", { name: "get_design_tool", arguments: { id: 1 } }, { ...using, load: async () => { throw new Error("down"); } });
  assert.equal(errors.length, 1);
  assert.equal(refused.length, 2);
});

test("browsers on other sites may call it, and oversized requests are refused", async () => {
  const preflight = await createDesignIndexMcp(data)(new Request("https://mcp.designindex.xyz/mcp", { method: "OPTIONS" }));
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("Access-Control-Allow-Origin"), "*");
  const big = await post({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { x: "y".repeat(70_000) } });
  assert.equal(big.status, 413);
  assert.equal(big.headers.get("Access-Control-Allow-Origin"), "*");
});
