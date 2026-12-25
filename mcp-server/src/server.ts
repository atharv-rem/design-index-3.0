// The Design Index MCP server: the tools AI assistants (Claude, Cursor, ChatGPT ...) can call at /mcp.
// Only the protocol side lives here. The data is passed in by index.ts, so the tests (test/server.test.ts) run the real server on a few made-up tools.
//
// The SDK's handler keeps no sessions: every request gets a fresh server, so Cloud Run can stop and start ours at any
// time. It answers clients of the 2026-07-28 spec and older ones from the same address.
import { AsyncLocalStorage } from "node:async_hooks";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { searchQuery, type SearchOutcome } from "../../src/lib/search-engine.ts";
import type { ToolDetail } from "../../src/lib/tools.ts";
import { withUtm } from "../../src/lib/utm.ts";
import type { Snapshot } from "./snapshot.ts";

const SITE = "https://designindex.xyz";
// Served by app.ts. Clients only accept an icon from the server's own address, without a redirect.
const ICON = { src: "https://mcp.designindex.xyz/icon.png", mimeType: "image/png", sizes: ["512x512"] };
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 25;
const MAX_BODY_BYTES = 64 * 1024;   // a search is a few hundred bytes

const CATEGORIES = ["icon", "font", "colour", "mockup", "illustration", "ui", "design_inspiration", "tool", "skill"] as const;

export type McpData = {
  load: () => Promise<Snapshot>;
  onSearch?: (outcome: SearchOutcome) => void;
  onTool?: (id: number, tool: ToolDetail | undefined) => void;
  onError?: (message: string, error: unknown) => void;
  /** The caller's mistake, not ours: a badly formed request, or a protocol version that does not exist. */
  onRefused?: (message: string, error: unknown) => void;
};

const INSTRUCTIONS = `Design Index (${SITE}) is a hand-curated directory of design resources: icon sets, fonts, colour tools, mockups, illustrations, UI component libraries, design inspiration galleries, design tools and agent skills for design work.
Use search_design_tools when someone needs a design resource or an alternative to one, then get_design_tool for the full write-up of a result.`;

const pricing = z.enum(["free", "paid", "free,paid"]).describe("\"free,paid\" means there is a free and a paid version.");

const searchOutput = z.object({
  notes: z.array(z.string()).describe("What the search did with the query, such as a corrected typo."),
  results: z.array(z.object({
    id: z.number().describe("The tool's id in Design Index."),
    name: z.string(),
    category: z.string(),
    description: z.string(),
    pricing: pricing.optional(),
    website: z.string(),
    best_page: z.string().optional().describe("The page of the website that fits the query best, when it is not the homepage."),
    matched_words: z.array(z.string()),
    design_index_url: z.string(),
  })),
});

const toolOutput = z.object({
  id: z.number(),
  name: z.string(),
  category: z.string().optional(),
  pricing,
  description: z.string(),
  website: z.string(),
  design_index_url: z.string(),
});

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const pageUrl = (id: number, name: string) => `${SITE}/${id}/${encodeURIComponent(name)}`;
const outbound = (url: string) => withUtm(/^[a-z][a-z\d+.-]*:/i.test(url) || !url ? url : `https://${url}`, { content: "mcp" });

const success = <T extends Record<string, unknown>>(data: T) => ({
  // the same data as text, for clients that do not read structured results
  content: [{ type: "text" as const, text: JSON.stringify(data) }],
  structuredContent: data,
});
const failure = (text: string) => ({ content: [{ type: "text" as const, text }], isError: true });

function createServer(data: McpData): McpServer {
  const server = new McpServer(
    { name: "design-index", title: "Design Index", version: "1.0.0", websiteUrl: SITE, icons: [ICON] },
    {
      instructions: INSTRUCTIONS,
      // The tools only change with a deploy. Without this the SDK says it will announce changes, and Claude then keeps a
      // request open to wait for them, again and again, until Cloud Run cuts it off after 30 seconds.
      capabilities: { tools: { listChanged: false } },
    },
  );

  server.registerTool(
    "search_design_tools",
    {
      title: "Search design tools",
      description:
        "Search a hand-curated directory of design resources: icon sets, fonts, colour tools, mockups, illustrations, UI component libraries, design inspiration, design tools and agent skills. " +
        "Use it when someone wants to find a design resource, or an alternative to one they know. " +
        "Results come best match first, with name, description, pricing and website.",
      inputSchema: z.object({
        query: z.string().trim().min(1).max(300).describe(
          "What to look for, in a few plain words: \"free svg icons\", \"animated react components\", \"serif font\". " +
          "\"alternatives to Mobbin\" finds similar tools. A tool's name or website finds that tool. " +
          "A category alone (\"fonts\") lists it.",
        ),
        category: z.enum(CATEGORIES).optional().describe(
          "Only return this category. Leave it out unless the category is certain: the query's own words already put the right one first. " +
          "ui = component libraries and UI kits, skill = skills for AI agents, tool = everything else, such as generators and editors.",
        ),
        limit: z.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT).describe("The most results to return."),
      }),
      outputSchema: searchOutput,
      annotations: { title: "Search design tools", ...READ_ONLY },
    },
    async ({ query, category, limit }) => {
      try {
        const { tools, details } = await data.load();
        const outcome = searchQuery(tools, query, { only: category });
        data.onSearch?.(outcome);

        const top = outcome.results.slice(0, limit);
        const websites = new Map(tools.map((t) => [t.primary_key, t.website]));

        return success({
          notes: outcome.results.length ? outcome.notes : [...outcome.notes, "Nothing matched. Try fewer or more general words."],
          results: top.map((r) => {
            const price = details.get(r.primary_key)?.pricing;   // the index has no pricing
            return {
              id: r.primary_key,
              name: r.tool_name,
              category: r.category,
              description: r.description,
              ...(price && { pricing: price }),
              website: outbound(websites.get(r.primary_key) ?? ""),
              ...(r.matchedPage && { best_page: outbound(r.matchedPage.url) }),
              matched_words: r.matched,
              design_index_url: pageUrl(r.primary_key, r.tool_name),
            };
          }),
        });
      } catch (error) {
        data.onError?.("An AI assistant's search failed: the tools could not be loaded or ranked.", error);
        return failure("The search is not available right now. Try again in a minute.");
      }
    },
  );

  server.registerTool(
    "get_design_tool",
    {
      title: "Get a design tool",
      description: "Get the full write-up of one tool in Design Index: what it offers, its pricing and its website. Takes the id of a search result.",
      inputSchema: z.object({ id: z.number().int().positive().describe("The id of a search result.") }),
      outputSchema: toolOutput,
      annotations: { title: "Get a design tool", ...READ_ONLY },
    },
    async ({ id }) => {
      try {
        const tool = (await data.load()).details.get(id);
        data.onTool?.(id, tool);
        if (!tool) return failure(`There is no tool with id ${id}. Use search_design_tools to find the right id.`);

        return success({
          id: tool.id,
          name: tool.tool_name,
          ...(tool.category && { category: tool.category }),
          pricing: tool.pricing,
          description: tool.extended_description,
          website: outbound(tool.website_url),
          design_index_url: pageUrl(tool.id, tool.tool_name),
        });
      } catch (error) {
        data.onError?.(`Could not load tool ${id} for an AI assistant.`, error);
        return failure("The tool could not be loaded right now. Try again in a minute.");
      }
    },
  );

  return server;
}

// Browser-based clients (MCP Inspector, web chat apps) call from other origins. Everything here is public and
// read-only and uses no cookies, so any origin may.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "*",
  "Access-Control-Max-Age": "86400",
};

/** Answers any request to the MCP address. */
export function createDesignIndexMcp(data: McpData): (request: Request) => Promise<Response> {
  // The SDK reports refused requests and real failures the same way. The status of the answer tells them apart, so what
  // it reports is kept until the answer is there.
  const reports = new AsyncLocalStorage<{ errors: unknown[]; answered: boolean }>();
  const failed = (error: unknown) => data.onError?.("The MCP server could not answer a request.", error);
  const handler = createMcpHandler(() => createServer(data), {
    maxRequestBodySize: MAX_BODY_BYTES,
    onerror: (error) => {
      const report = reports.getStore();
      if (report && !report.answered) report.errors.push(error);
      else failed(error);
    },
  });

  return async (request) => {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

    const report = { errors: [] as unknown[], answered: false };
    const response = await reports.run(report, () => handler.fetch(request));
    report.answered = true;
    const refused = response.status >= 400 && response.status < 500;
    for (const error of report.errors) {
      if (refused) data.onRefused?.("Refused a request that was not valid.", error);
      else failed(error);
    }
    const headers = new Headers(response.headers);
    for (const [name, value] of Object.entries(CORS)) headers.set(name, value);
    if (!headers.has("Cache-Control")) headers.set("Cache-Control", "no-store");
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  };
}
