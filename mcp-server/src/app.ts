// One request to the public server: the block list, which address it is for, the rate limit, then the MCP server.
import type { createRateLimiter } from "./rate-limit.ts";
import { createDesignIndexMcp, type McpData } from "./server.ts";

const SITE = "https://designindex.xyz/";

// Google adds the caller's real address at the end of X-Forwarded-For. Anything before it was sent by the caller and
// can be made up. (Behind Cloudflare's proxy this would be Cloudflare's address: keep the DNS record "DNS only".)
export const callerAddress = (headers: Headers) => headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "unknown";

export function createApp(data: McpData, limit: ReturnType<typeof createRateLimiter>, blocked: (address: string) => Promise<boolean>) {
  const mcp = createDesignIndexMcp(data);

  return async (request: Request): Promise<Response> => {
    const caller = callerAddress(request.headers);
    if (await blocked(caller)) return new Response("This address is blocked.", { status: 403 });

    if (!/^\/mcp\/?$/.test(new URL(request.url).pathname)) {
      return request.method === "GET" || request.method === "HEAD"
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
    return mcp(request);
  };
}
