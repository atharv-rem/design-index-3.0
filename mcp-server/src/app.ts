// One request to the public server: the block list, which address it is for, the rate limit, then the MCP server.
import type { createRateLimiter } from "./rate-limit.ts";
import { createDesignIndexMcp, type McpData } from "./server.ts";

const SITE = "https://designindex.xyz/";

// Proves to OpenAI that this address is ours, for the ChatGPT plugin (chatgpt-plugin/). Public, not a secret. Keep it.
const OPENAI_CHALLENGE = "RczzMx-nOFDMMz5jZ5J6ixJeXqCNsjZM-YBpIOqQ_AA";

// Google adds the caller's real address at the end of X-Forwarded-For. Anything before it was sent by the caller and
// can be made up. (Behind Cloudflare's proxy this would be Cloudflare's address: keep the DNS record "DNS only".)
export const callerAddress = (headers: Headers) => headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "unknown";

export function createApp(
  data: McpData,
  limit: ReturnType<typeof createRateLimiter>,
  blocked: (address: string) => Promise<boolean>,
  icon: Uint8Array<ArrayBuffer>,
) {
  const mcp = createDesignIndexMcp(data);

  return async (request: Request): Promise<Response> => {
    const caller = callerAddress(request.headers);
    if (await blocked(caller)) return new Response("This address is blocked.", { status: 403 });

    const { pathname } = new URL(request.url);
    const reading = request.method === "GET" || request.method === "HEAD";
    if (pathname === "/.well-known/openai-apps-challenge" && reading) {
      return new Response(request.method === "HEAD" ? null : OPENAI_CHALLENGE, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
    }
    const wantsIcon = pathname === "/icon.png" && reading;
    if (!wantsIcon && !/^\/mcp\/?$/.test(pathname)) {
      return reading
        ? new Response(null, { status: 302, headers: { Location: SITE } })
        : new Response("Not found. The MCP server is at /mcp.", { status: 404 });
    }

    const wait = limit(caller);
    if (wait) {
      return new Response("Too many requests. Try again later.", {
        status: 429,
        headers: { "Retry-After": String(wait), "Access-Control-Allow-Origin": "*" },
      });
    }
    if (wantsIcon) {
      return new Response(request.method === "HEAD" ? null : icon, {
        headers: {
          "Content-Type": "image/png",
          "Content-Length": String(icon.byteLength),
          "Cache-Control": "public, max-age=86400",
          "Access-Control-Allow-Origin": "*",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    return mcp(request);
  };
}
