import type { APIRoute } from "astro";

// https://llmstxt.org: a short guide to the site for AI agents. Built once at build time.
export const prerender = true;

const SITE = "https://designindex.xyz";

type Link = { title: string; href: string; description?: string };
type Section = { title: string; description?: string; links: Link[] };

const sections: Section[] = [
  {
    title: "Browse Categories",
    description: "Curated, hand-picked design resources grouped by type.",
    links: [
      { title: "All Tools", href: "/tools", description: "Every design tool in the index" },
      { title: "Mockups", href: "/mockups", description: "Device, print and packaging mockups" },
      { title: "Icons", href: "/icons", description: "Icon sets and libraries" },
      { title: "Fonts", href: "/fonts", description: "Web fonts and typefaces" },
      { title: "Colours", href: "/colours", description: "Color palettes and generators" },
      { title: "Illustrations", href: "/illustrations", description: "Illustration packs and generators" },
      { title: "UI Components", href: "/ui", description: "UI kits and component libraries" },
      { title: "Design Inspiration", href: "/design-inspo", description: "Galleries and inspiration sources" },
      { title: "Skills", href: "/skills", description: "AI agent skills for design work" },
    ],
  },
  {
    title: "Guides",
    links: [
      { title: "Alternatives", href: "/alternatives", description: "Best alternatives to popular design tools, by category" },
      { title: "Best Of", href: "/best", description: "Curated lists such as the best free font websites" },
    ],
  },
  {
    title: "Agent Resources",
    links: [
      { title: "Search API", href: "/api/search?q=minimal portfolio", description: "GET with a plain-language query in `q`; returns ranked tools as JSON" },
      { title: "MCP server", href: "https://mcp.designindex.xyz/mcp", description: "Remote MCP server (Streamable HTTP, no sign-in) with the tools `search_design_tools` and `get_design_tool`" },
      { title: "MCP server guide", href: "/mcp", description: "How to connect the MCP server, example prompts and troubleshooting" },
      { title: "Agent Skill", href: "/SKILL.md", description: "design-search skill instructions" },
      { title: "Markdown pages", href: "/index.md", description: "Add `.md` to any page URL, or send `Accept: text/markdown`, to get the page as markdown" },
      { title: "Sitemap", href: "/sitemap-index.xml" },
    ],
  },
  {
    title: "About",
    links: [
      { title: "About Design Index", href: "/about" },
      { title: "Submit a Tool", href: "/submit-tool" },
      { title: "Privacy Policy", href: "/privacy" },
    ],
  },
];

export const GET: APIRoute = () => {
  const lines = [
    "# Design Index",
    "",
    "> Curated design tools, mockups, icons, fonts, color resources, and inspiration.",
    "",
  ];

  for (const section of sections) {
    lines.push(`## ${section.title}`, "");
    if (section.description) {
      lines.push(section.description, "");
    }
    for (const link of section.links) {
      const href = encodeURI(link.href.startsWith("https://") ? link.href : `${SITE}${link.href}`);
      lines.push(`- [${link.title}](${href})${link.description ? `: ${link.description}` : ""}`);
    }
    lines.push("");
  }

  return new Response(lines.join("\n").trimEnd() + "\n", {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
};
