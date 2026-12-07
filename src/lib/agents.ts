// Serving pages to AI agents: which visitors get markdown, and the responses that carry it.
// Used by src/middleware.ts. The HTML -> markdown conversion itself lives there too.

// AI crawlers and assistants that are sent markdown even when they don't ask for it.
// Matched case-insensitively against the User-Agent. Search engines (Googlebot, Bingbot) are
// deliberately not here: they index the HTML. Robots.txt-only tokens such as Google-Extended
// never appear in a User-Agent, so they are left out.
// Reference: https://developers.cloudflare.com/ai-crawl-control/reference/bots/
const AI_BOTS = [
  "GPTBot",
  "ChatGPT-User",
  "OAI-SearchBot",
  "ClaudeBot",
  "Claude-User",
  "Claude-SearchBot",
  "Claude-Web",
  "anthropic-ai",
  "PerplexityBot",
  "Perplexity-User",
  "MistralAI-User",
  "cohere-ai",
  "CCBot",
  "Bytespider",
  "DeepSeekBot",
  "Amazonbot",
  "YouBot",
  "Diffbot",
  "ImagesiftBot",
  "Omgilibot",
  "DuckAssistBot",
  "meta-externalagent",
  "meta-externalfetcher",
];

/** The AI crawler's name if the User-Agent belongs to one, otherwise null. */
export function detectAIBot(userAgent: string): string | null {
  const ua = userAgent.toLowerCase();
  return ua ? (AI_BOTS.find((bot) => ua.includes(bot.toLowerCase())) ?? null) : null;
}

type MediaRange = { type: string; subtype: string; q: number };

function parseAccept(header: string): MediaRange[] {
  return header
    .split(",")
    .map((range) => {
      const [mediaType = "", ...params] = range.trim().split(";");
      const [type = "*", subtype = "*"] = mediaType.trim().toLowerCase().split("/");
      const qParam = params.map((p) => p.trim().split("=")).find(([key]) => key?.trim() === "q");
      const q = qParam ? Math.min(1, Math.max(0, Number.parseFloat(qParam[1] ?? "") || 0)) : 1;
      return { type, subtype, q };
    })
    .filter((range) => range.type);
}

// How much the client wants one media type: the most specific matching range decides
// (text/html beats text/* beats */*). -1 when nothing matches.
function quality(ranges: MediaRange[], type: string, subtype: string): number {
  const exact = ranges.find((r) => r.type === type && r.subtype === subtype);
  const anySubtype = ranges.find((r) => r.type === type && r.subtype === "*");
  const anything = ranges.find((r) => r.type === "*");
  return (exact ?? anySubtype ?? anything)?.q ?? -1;
}

/**
 * Which of the two formats this site serves the Accept header prefers. No header means HTML;
 * on a tie HTML wins. `null` when the client accepts neither (answer 406).
 */
export function negotiateFormat(acceptHeader: string): "html" | "markdown" | null {
  const ranges = parseAccept(acceptHeader);
  if (!ranges.length) {
    return "html";
  }

  const html = Math.max(quality(ranges, "text", "html"), quality(ranges, "application", "xhtml+xml"));
  const markdown = quality(ranges, "text", "markdown");

  if (html <= 0 && markdown <= 0) {
    return null;
  }

  return markdown > html ? "markdown" : "html";
}

/** The `.md` copy of a page: `/` -> `/index.md`, `/tools/` -> `/tools.md`. */
export function toMarkdownPath(pathname: string): string {
  const trimmed = pathname.replace(/\/+$/, "");
  return trimmed ? `${trimmed}.md` : "/index.md";
}

/** A markdown reply. Kept out of search indexes: the HTML page is the one to index. */
export function markdownResponse(body: string, cacheControl = "public, max-age=3600"): Response {
  // Invisible characters only cost tokens.
  const text = body.replace(/[​-‍﻿­]/g, "").replace(/ /g, " ");

  return new Response(text, {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      // Rough size for agents deciding whether to read the page (a word count, as Cloudflare does).
      "X-Markdown-Tokens": String(text.split(/\s+/).filter(Boolean).length),
      "X-Robots-Tag": "noindex",
      Vary: "Accept",
      "Cache-Control": cacheControl,
    },
  });
}

/** Adds `Link: <…md>; rel="alternate"` so agents can find the markdown copy, and `Vary: Accept`. */
export function withMarkdownLink(response: Response, pathname: string): Response {
  const headers = new Headers(response.headers);
  headers.append("Link", `<${toMarkdownPath(pathname)}>; rel="alternate"; type="text/markdown"`);

  const vary = headers.get("Vary");
  if (!vary) {
    headers.set("Vary", "Accept");
  } else if (!vary.toLowerCase().split(",").some((v) => v.trim() === "accept")) {
    headers.set("Vary", `${vary}, Accept`);
  }

  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
