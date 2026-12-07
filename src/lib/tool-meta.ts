import type { ToolDetail } from "@/lib/tools";

// Search engines show about 150-160 characters; Bing flags anything much shorter.
export const TOOL_META_MIN = 140;
export const TOOL_META_MAX = 160;

const CATEGORY_WORDS: Record<string, { noun: string; plural: string }> = {
  icon: { noun: "icon library", plural: "icon sets" },
  font: { noun: "font resource", plural: "fonts" },
  colour: { noun: "colour tool", plural: "colour tools" },
  mockup: { noun: "mockup resource", plural: "mockups" },
  illustration: { noun: "illustration library", plural: "illustrations" },
  illustrations: { noun: "illustration library", plural: "illustrations" },
  ui: { noun: "UI resource", plural: "UI kits and components" },
  design_inspiration: { noun: "design inspiration site", plural: "inspiration sites" },
  tool: { noun: "design tool", plural: "design tools" },
  skill: { noun: "AI agent skill", plural: "agent skills" },
};

const FALLBACK_WORDS = { noun: "design resource", plural: "design resources" };

/** "icon library" / "icon sets" for a `design_index` category value. */
export const toolCategoryWords = (category: string | undefined) =>
  CATEGORY_WORDS[category ?? ""] ?? FALLBACK_WORDS;

const PRICING_WORDS: Record<ToolDetail["pricing"], string> = {
  free: "free",
  paid: "paid",
  "free,paid": "freemium",
};

/** Tidies a database description into a sentence: one space, capital first letter, closing full stop. */
const toSentence = (text: string) => {
  const clean = text.replace(/\s+/g, " ").trim().replace(/[\s,;:–-]+$/, "");
  if (!clean) return "";
  const capitalised = clean[0].toUpperCase() + clean.slice(1);
  return /[.!?…]$/.test(capitalised) ? capitalised : `${capitalised}.`;
};

/**
 * The meta description for a tool page. The tool's own description comes first; when it is
 * shorter than TOOL_META_MIN, a sentence about the tool (name, category, pricing) is added,
 * choosing the longest one that keeps the whole within TOOL_META_MAX. Long descriptions are
 * left as they are.
 */
export const buildToolMetaDescription = (
  tool: Pick<ToolDetail, "tool_name" | "category" | "pricing" | "extended_description">,
) => {
  const base = toSentence(tool.extended_description);
  if (base.length >= TOOL_META_MIN) return base;

  const name = tool.tool_name;
  const { noun, plural } = CATEGORY_WORDS[tool.category ?? ""] ?? FALLBACK_WORDS;
  const pricing = PRICING_WORDS[tool.pricing] ?? "free";

  const Pricing = pricing[0].toUpperCase() + pricing.slice(1);

  // A sentence saying what the tool is, optionally followed by one saying what the page offers.
  const firsts = [
    `${name} is a ${pricing} ${noun} curated on Design Index.`,
    `${name} is a ${pricing} ${noun} on Design Index.`,
    `A ${pricing} ${noun} on Design Index.`,
    `A ${pricing} ${noun}.`,
    `${Pricing} on Design Index.`,
    `${Pricing}.`,
  ];
  const seconds = [
    "",
    `Compare similar ${plural}.`,
    "Preview it and visit the site.",
    `Preview it, visit the site and compare similar ${plural}.`,
    `See what it offers, preview the site, visit it directly and compare it with similar ${plural}.`,
  ];

  const candidates = firsts.flatMap((first) =>
    seconds.map((second) => [base, first, second].filter(Boolean).join(" ")),
  );

  const target = (TOOL_META_MIN + TOOL_META_MAX) / 2;
  const inRange = candidates.filter((text) => text.length >= TOOL_META_MIN && text.length <= TOOL_META_MAX);
  if (inRange.length) {
    return inRange.reduce((best, text) =>
      Math.abs(text.length - target) < Math.abs(best.length - target) ? text : best,
    );
  }

  const fitting = candidates.filter((text) => text.length <= TOOL_META_MAX);
  return fitting.length
    ? fitting.reduce((best, text) => (text.length > best.length ? text : best))
    : base;
};
