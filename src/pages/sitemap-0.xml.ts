import type { APIRoute } from "astro";
import { supabase } from "@/lib/supabase";
import { getArticlePages } from "@/lib/article-pages";
import { logError, logWarn, note, timed } from "@/lib/logger";

export const prerender = false;

const staticPages = [
  "",
  "/about",
  "/colours",
  "/design-inspo",
  "/feedback",
  "/fonts",
  "/icons",
  "/illustrations",
  "/mcp",
  "/mockups",
  "/privacy",
  "/skills",
  "/submit-tool",
  "/terms",
  "/tools",
  "/ui",
  "/alternatives",
  "/best",
];

// Only pages that actually render; pages skipped at build time would 404.
const getArticlePagePaths = async (): Promise<string[]> => {
  try {
    const { alternatives, roundups } = await getArticlePages();
    return [...alternatives, ...roundups].map((page) => page.path);
  } catch (err) {
    logWarn("sitemap", "Could not load the article pages, so the sitemap leaves them out.", {
      error: err instanceof Error ? err.message : String(err),
    });
    return [];
  }
};

export const GET: APIRoute = async ({ locals }) => {
  const { log } = locals;

  try {
    // Fetch dynamic tools from Supabase to include in sitemap
    const { data: tools, error } = await timed("db", "every tool name", () =>
      supabase
        .from("design_index")
        .select("primary_key, tool_name")
        .order("primary_key", { ascending: true }),
    );

    if (error) {
      logWarn(
        "sitemap",
        "Could not load the tools from the database, so the sitemap only lists the fixed pages.",
        { databaseErrorCode: error.code },
      );
    }

    let dynamicUrls = "";
    if (!error && tools) {
      dynamicUrls = tools
        .map((tool) => {
          const id = tool.primary_key ?? 0;
          // Untrimmed, exactly as the tool page and internal links build it: a trimmed name
          // would not match the page's canonical check and every crawl would hit a 301.
          const name = tool.tool_name?.trim() ? encodeURIComponent(tool.tool_name) : "";
          if (!name) return "";
          return `  <url><loc>https://designindex.xyz/${id}/${name}</loc></url>\n`;
        })
        .filter(Boolean)
        .join("");
    }

    const iconPaths = await getArticlePagePaths();
    const staticUrls = [...staticPages, ...iconPaths]
      .map((path) => `  <url><loc>https://designindex.xyz${path}</loc></url>\n`)
      .join("");

    log.set({
      sitemap: {
        fixedPages: staticPages.length + iconPaths.length,
        toolPages: tools?.length ?? 0,
      },
    });
    note(`Listed ${staticPages.length + iconPaths.length} fixed pages and ${tools?.length ?? 0} tool pages.`);

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1" xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">
${staticUrls}${dynamicUrls}</urlset>`;

    return new Response(xml, {
      headers: {
        "Content-Type": "application/xml",
        "Cache-Control": "public, max-age=3600, s-maxage=86400",
      },
    });
  } catch (err) {
    logError("Could not build the full sitemap, so only the fixed pages are listed.", err);
    // Fallback sitemap containing only static pages
    const staticUrls = staticPages
      .map((path) => `  <url><loc>https://designindex.xyz${path}</loc></url>\n`)
      .join("");

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${staticUrls}</urlset>`;

    return new Response(xml, {
      headers: {
        "Content-Type": "application/xml",
      },
    });
  }
};
