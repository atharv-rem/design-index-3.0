// Data layer for the programmatic SEO articles, for every category:
//   /alternatives/{slug}  (e.g. "Best Lucide Alternatives", "Best Coolors Alternatives")
//   /best/{slug}          (e.g. "Best Animated Icon Libraries", "Best Free Font Websites")
//
// Which pages exist, and which tools appear on each, comes from one plan per
// category in src/data/articles/{category}.json. Tool details are read
// (read-only) from the `design_index` table. Nothing here writes to Supabase.

import iconPlan from "@/data/articles/icon.json";
import fontPlan from "@/data/articles/font.json";
import colourPlan from "@/data/articles/colour.json";
import mockupPlan from "@/data/articles/mockup.json";
import illustrationPlan from "@/data/articles/illustration.json";
import uiPlan from "@/data/articles/ui.json";
import inspirationPlan from "@/data/articles/design_inspiration.json";
import toolPlan from "@/data/articles/tool.json";
import skillPlan from "@/data/articles/skill.json";
import { logWarn, timed } from "@/lib/logger";
import { supabase } from "@/lib/supabase";

export const SITE_URL = "https://designindex.xyz";
export const PAGE_YEAR = new Date().getFullYear();

// Shown in the article header. The date is a fixed publish date, not the build date.
export const ARTICLE_AUTHOR = "Atharv Remeshan";
export const ARTICLE_PUBLISHED = { iso: "2026-10-03", label: "03.10.2026" };

/** Astro cache tag on every article page (lives in page-cache so the webhook needn't load this file). */
export { ARTICLES_CACHE_TAG } from "@/lib/page-cache";

const MAX_TITLE_LENGTH = 59; // "under 60 chars"
const META_MIN = 140;
const META_MAX = 155;
const MIN_ALTERNATIVES = 3;
const MIN_ROUNDUP_TOOLS = 2;

// --- Categories -------------------------------------------------------------

export type CategoryKey = "icon" | "font" | "colour" | "mockup" | "illustration" | "ui" | "design_inspiration" | "tool" | "skill";

type BestForRule = [RegExp, string];

type CategoryConfig = {
  key: CategoryKey;
  /** `category` values in design_index that the "best free" list draws from. */
  dbCategories: string[];
  /** Breadcrumb label and path of the category page. */
  label: string;
  path: string;
  /** Prefix of the article number in the header: "" gives "A03", "F" gives "FA03". */
  codePrefix: string;
  /** "an icon library" */
  singularWithArticle: string;
  singular: string;
  plural: string;
  /** Used in "choose the right {short} quickly". */
  short: string;
  /** "icon lists": headings read "Best icon lists" and "More icon lists". */
  lists: string;
  /** Heading of this category's section on /alternatives. */
  alternativesHeading: string;
  /** Finishes "People usually look for an alternative to X when they want …". */
  reasonFree: string;
  reasonPaid: string;
  keywords: string;
  bestFor: BestForRule[];
};

const CATEGORIES: CategoryConfig[] = [
  {
    key: "icon",
    dbCategories: ["icon"],
    label: "Icons",
    path: "/icons",
    codePrefix: "",
    singularWithArticle: "an icon library",
    singular: "icon library",
    plural: "icon libraries",
    short: "icons",
    lists: "icon lists",
    alternativesHeading: "Icon library alternatives",
    reasonFree: "a different visual style or a larger catalogue",
    reasonPaid: "different pricing or licensing",
    keywords: "icon libraries, icon sets",
    bestFor: [
      [/animat|lottie/i, "Animated icons"],
      [/\b3d\b|3d-|isometric/i, "3D icons"],
      [/pixel/i, "Pixel art"],
      [/hand[- ]?(crafted|drawn)|handcrafted/i, "Hand-crafted icons"],
      [/emoji/i, "Emoji"],
      [/logo/i, "Brand logos"],
      [/figma/i, "Figma workflows"],
      [/react/i, "React projects"],
    ],
  },
  {
    key: "font",
    dbCategories: ["font"],
    label: "Fonts",
    path: "/fonts",
    codePrefix: "F",
    singularWithArticle: "a font site",
    singular: "font site",
    plural: "font sites",
    short: "fonts",
    lists: "font lists",
    alternativesHeading: "Font site alternatives",
    reasonFree: "a different selection of typefaces or clearer licensing",
    reasonPaid: "lower prices, free fonts or different licensing",
    keywords: "fonts, typefaces, font foundries",
    bestFor: [
      [/identif|browser extension/i, "Identifying fonts"],
      [/pair/i, "Font pairing"],
      [/self-host/i, "Self-hosting"],
      [/experimental|weird|edgy/i, "Experimental type"],
      [/variable/i, "Variable fonts"],
      [/in progress|early access/i, "Fonts in progress"],
      [/brand/i, "Branding"],
    ],
  },
  {
    key: "colour",
    dbCategories: ["colour"],
    label: "Colours",
    path: "/colours",
    codePrefix: "C",
    singularWithArticle: "a color tool",
    singular: "color tool",
    plural: "color tools",
    short: "colors",
    lists: "color lists",
    alternativesHeading: "Color tool alternatives",
    reasonFree: "a different way to build palettes or more export options",
    reasonPaid: "a free tool or different pricing",
    keywords: "color palettes, color tools, gradients",
    bestFor: [
      [/\bAI\b|machine learning|\bML\b/, "AI palettes"],
      [/contrast|accessib|a11y/i, "Accessible contrast"],
      [/gradient/i, "Gradients"],
      [/pattern|background|blob|svg shape/i, "Backgrounds"],
      [/brand/i, "Brand colors"],
      [/palette/i, "Color palettes"],
    ],
  },
  {
    key: "mockup",
    dbCategories: ["mockup"],
    label: "Mockups",
    path: "/mockups",
    codePrefix: "M",
    singularWithArticle: "a mockup resource",
    singular: "mockup resource",
    plural: "mockup resources",
    short: "mockups",
    lists: "mockup lists",
    alternativesHeading: "Mockup alternatives",
    reasonFree: "a different style of mockup or a larger catalogue",
    reasonPaid: "free mockups or different licensing",
    keywords: "mockups, PSD mockups, mockup generators",
    bestFor: [
      [/\bAI\b/, "AI mockups"],
      [/\b3d\b/i, "3D mockups"],
      [/video|animat|motion|movies/i, "Video mockups"],
      [/device|iphone|phone|laptop/i, "Device mockups"],
      [/packag/i, "Packaging"],
      [/apparel|t-shirt|clothing/i, "Apparel"],
      [/print|stationery|poster/i, "Print"],
      [/\bpsd\b|photoshop/i, "Photoshop files"],
      [/browser|online|web-based/i, "Online editing"],
    ],
  },
  {
    key: "illustration",
    dbCategories: ["illustration", "illustrations"],
    label: "Illustrations",
    path: "/illustrations",
    codePrefix: "I",
    singularWithArticle: "an illustration library",
    singular: "illustration library",
    plural: "illustration libraries",
    short: "illustrations",
    lists: "illustration lists",
    alternativesHeading: "Illustration alternatives",
    reasonFree: "a different illustration style or a larger catalogue",
    reasonPaid: "free illustrations or different licensing",
    keywords: "illustrations, illustration libraries, vector illustrations",
    bestFor: [
      [/\b3d\b/i, "3D"],
      [/avatar/i, "Avatars"],
      [/hand[- ]?drawn|doodle|sketch|brush/i, "Hand-drawn style"],
      [/animat|lottie/i, "Animated"],
      [/notion/i, "Notion style"],
      [/character|people|human|folk/i, "Characters"],
      [/customi[sz]/i, "Customisable"],
    ],
  },
  {
    key: "ui",
    dbCategories: ["ui"],
    label: "UI",
    path: "/ui",
    codePrefix: "U",
    singularWithArticle: "a UI component library",
    singular: "UI component library",
    plural: "UI component libraries",
    short: "components",
    lists: "UI lists",
    alternativesHeading: "UI library alternatives",
    reasonFree: "a different visual style or components for a different stack",
    reasonPaid: "free components or different licensing",
    keywords: "UI components, component libraries, React components",
    bestFor: [
      [/animat|motion|transition/i, "Animation"],
      [/shadcn/i, "shadcn/ui"],
      [/tailwind/i, "Tailwind CSS"],
      [/chart|data visuali/i, "Charts"],
      [/\bAI\b|agent/, "AI interfaces"],
      [/sound|audio/i, "Sound"],
      [/react native|expo/i, "React Native"],
      [/figma/i, "Figma workflows"],
      [/react|next\.js/i, "React projects"],
    ],
  },
  {
    key: "design_inspiration",
    dbCategories: ["design_inspiration"],
    label: "Design Inspiration",
    path: "/design-inspo",
    codePrefix: "D",
    singularWithArticle: "a design inspiration site",
    singular: "design inspiration site",
    plural: "design inspiration sites",
    short: "inspiration",
    lists: "inspiration lists",
    alternativesHeading: "Design inspiration alternatives",
    reasonFree: "a different mix of examples or a better way to save them",
    reasonPaid: "a free gallery or different pricing",
    keywords: "design inspiration, UI inspiration, web design galleries",
    bestFor: [
      [/mobile|\bapps?\b|\bios\b|app store/i, "Mobile apps"],
      [/landing/i, "Landing pages"],
      [/saas/i, "SaaS"],
      [/portfolio/i, "Portfolios"],
      [/brand|logo|identity/i, "Branding"],
      [/e-?commerce|storefront/i, "E-commerce"],
      [/animation|interaction|motion/i, "Interactions"],
      [/dark/i, "Dark mode"],
      [/\bsave\b|organi[sz]e|moodboard/i, "Saving references"],
    ],
  },
  {
    key: "tool",
    dbCategories: ["tool"],
    label: "Tools",
    path: "/tools",
    codePrefix: "T",
    singularWithArticle: "a design tool",
    singular: "design tool",
    plural: "design tools",
    short: "tools",
    lists: "tool lists",
    alternativesHeading: "Design tool alternatives",
    reasonFree: "a different feature set or export options",
    reasonPaid: "a free tool or different pricing",
    keywords: "design tools, online design tools",
    bestFor: [
      [/gradient/i, "Gradients"],
      [/ascii/i, "ASCII art"],
      [/dither|halftone/i, "Dither effects"],
      [/mockup/i, "Mockups"],
      [/font|type/i, "Type"],
    ],
  },
  {
    key: "skill",
    dbCategories: ["skill"],
    label: "Skills",
    path: "/skills",
    codePrefix: "S",
    singularWithArticle: "an agent skill",
    singular: "agent skill",
    plural: "agent skills",
    short: "skills",
    lists: "skill lists",
    alternativesHeading: "Agent skill alternatives",
    reasonFree: "a different visual style, or a skill that covers more of their design work",
    reasonPaid: "a free skill or different licensing",
    keywords: "agent skills, Claude skills, AI design skills, SKILL.md, coding agent skills",
    bestFor: [
      [/isometric/i, "Isometric figures"],
      [/technical (drawing|illustration|figure)|engineering|diagram/i, "Technical figures"],
      [/logo|wordmark/i, "Logos"],
      [/\bfont|typeface|typograph|type scale/i, "Typography"],
      [/\bicons?\b/i, "Icons"],
      [/dither/i, "Dither effects"],
      [/animat|video/i, "Animation"],
      [/review|stress test|every state/i, "Design review"],
      [/layout|alignment/i, "Layout"],
      [/accessib/i, "Accessibility"],
      [/label|error message|copy/i, "UX writing"],
      [/polish|interface quality|design references/i, "UI polish"],
    ],
  },
];

const CATEGORY_BY_KEY = new Map(CATEGORIES.map((category) => [category.key, category]));

/** What a page template needs to know about its category. */
export type CategoryInfo = {
  key: CategoryKey;
  label: string;
  path: string;
  plural: string;
  keywords: string;
  /** "Best icon lists" */
  roundupsHeading: string;
  /** "More icon lists" */
  moreHeading: string;
  alternativesHeading: string;
};

const toCategoryInfo = (config: CategoryConfig): CategoryInfo => ({
  key: config.key,
  label: config.label,
  path: config.path,
  plural: config.plural,
  keywords: config.keywords,
  roundupsHeading: `Best ${config.lists}`,
  moreHeading: `More ${config.lists}`,
  alternativesHeading: config.alternativesHeading,
});

/** Categories in display order, for the /alternatives and /best index pages. */
export const ARTICLE_CATEGORIES: CategoryInfo[] = CATEGORIES.map(toCategoryInfo);

/** The category page a `design_index` category value belongs to ("illustrations" → Illustrations). */
export const categoryInfoForDb = (category: string | undefined): CategoryInfo | null => {
  const config = CATEGORIES.find((item) => item.dbCategories.includes(category ?? ""));
  return config ? toCategoryInfo(config) : null;
};

// --- Plan types -------------------------------------------------------------

type PlanTool = { primary_key: number; tool_name: string; slug: string };

type AlternativesArticle = {
  priority: number;
  slug: string;
  title: string;
  target_tool: string;
  target_in_db: boolean;
  target_primary_key: number | null;
  /** Verified facts. For a target in the table they follow its description; otherwise they are the intro. */
  facts?: string[];
  /** For a target that is not in the table: true when it is a paid product. */
  target_paid?: boolean;
  /** Slug of the most relevant roundup in the same category. */
  roundup: string;
  alternatives: PlanTool[];
};

type RoundupArticle = {
  slug: string;
  title: string;
  /** Set for the "best free" list, which is built from the data, not from `tools`. */
  selection_rule: string | null;
  /** Tools the selection rule leaves out (miscategorised or duplicate rows). */
  exclude?: number[];
  limit?: number;
  pill: { label: string; icon: ArticleIcon };
  tools: PlanTool[];
};

type CategoryPlan = {
  category: string;
  alternatives_articles: AlternativesArticle[];
  roundup_articles: RoundupArticle[];
};

const PLANS = [
  iconPlan,
  fontPlan,
  colourPlan,
  mockupPlan,
  illustrationPlan,
  uiPlan,
  inspirationPlan,
  toolPlan,
  skillPlan,
] as unknown as CategoryPlan[];

const planFor = (key: CategoryKey) => PLANS.find((plan) => plan.category === key);

// --- Page types -------------------------------------------------------------

export type ArticleTool = {
  id: number;
  name: string;
  pricing: { free: boolean; paid: boolean };
  website: string | null;
  description: string | null;
  ogImage: string | null;
  detailHref: string;
  /** design_index category of the row. */
  category: string;
  /** Path of "Best {name} alternatives", when that page exists. */
  alternativesPath: string | null;
  /** Articles this tool is part of, shown as pills under its card. */
  articles: ArticleLink[];
  openSource: boolean;
  bestFor: string | null;
};

export type ArticleIcon =
  | "alternatives"
  | "free"
  | "open-source"
  | "animated"
  | "3d"
  | "premium"
  | "download"
  | "logos"
  | "hand-drawn"
  | "niche"
  | "foundry"
  | "discover"
  | "palette"
  | "ai"
  | "gradient"
  | "pattern"
  | "generator"
  | "device"
  | "character"
  | "avatar"
  | "shapes"
  | "blocks"
  | "chart"
  | "sound"
  | "web"
  | "portfolio"
  | "bookmark";

export type ArticleLink = { href: string; label: string; icon: ArticleIcon };

export type Faq = { question: string; answer: string };
export type PageLink = { href: string; label: string };

export type AlternativesPage = {
  kind: "alternatives";
  category: CategoryInfo;
  /** Article number shown in the header, e.g. "A03" or "FA03". */
  code: string;
  slug: string;
  path: string;
  title: string;
  seoTitle: string;
  metaDescription: string;
  targetName: string;
  targetTool: ArticleTool | null;
  intro: string[];
  alternatives: ArticleTool[];
  faqs: Faq[];
  related: PageLink[];
  roundup: PageLink;
};

export type RoundupPage = {
  kind: "roundup";
  category: CategoryInfo;
  /** Article number shown in the header, e.g. "B02" or "FB02". */
  code: string;
  slug: string;
  path: string;
  title: string;
  seoTitle: string;
  metaDescription: string;
  intro: string[];
  tools: ArticleTool[];
  related: PageLink[];
};

export type ArticlePages = {
  alternatives: AlternativesPage[];
  roundups: RoundupPage[];
  /** Tools left out of generated pages because the database has no copy for them. */
  skippedTools: { id: number; name: string }[];
  /** Pages dropped because too little data resolved. */
  skippedPages: string[];
};

export type CompareRow = {
  id: number;
  name: string;
  href: string;
  pricing: string;
  website: string | null;
  hostname: string | null;
  bestFor: string | null;
  alternativesHref: string | null;
};

export const buildCompareRows = (tools: ArticleTool[]): CompareRow[] =>
  tools.map((tool) => {
    let hostname: string | null = null;
    try {
      hostname = tool.website ? new URL(tool.website).hostname.replace(/^www\./, "") : null;
    } catch {
      hostname = null;
    }

    return {
      id: tool.id,
      name: tool.name,
      href: tool.detailHref,
      pricing: tool.pricing.free && tool.pricing.paid ? "Free + paid" : tool.pricing.paid ? "Paid" : "Free",
      website: tool.website,
      hostname,
      bestFor: tool.bestFor,
      alternativesHref: tool.alternativesPath,
    };
  });

// --- Display names ----------------------------------------------------------

// Display-only cleanup. Database rows are never modified.
const NAME_MAP: Record<string, string> = {
  // Icons
  "hero icons": "Heroicons",
  "Box icons": "Boxicons",
  "Google icons": "Google Material Icons",
  "Remix Icons": "Remix Icon",
  "Css gg": "css.gg",
  "Lord icon": "Lordicon",
  // Fonts
  "Google fonts": "Google Fonts",
  Fonstsource: "Fontsource",
  "best free fonts": "Best Free Fonts",
  "type lol": "type.lol",
  "klim type foundry": "Klim Type Foundry",
  "Atipo foundry": "Atipo Foundry",
  "Anrt nancy": "ANRT Nancy",
  // Illustrations
  UnDraw: "unDraw",
  Opendoodles: "Open Doodles",
  // Mockups
  "Mockup zone": "Mockup Zone",
  rotato: "Rotato",
  // UI
  "21st ui": "21st.dev",
  "React bits": "React Bits",
  "Coss ui": "coss ui",
  "Coss UI": "coss ui",
  // Design inspiration
  "Land book": "Land-book",
  // Skills: kept lowercase, as their authors write them (displayName would capitalise them).
  ...Object.fromEntries(
    [
      "make-logo",
      "make-font",
      "draw-icons",
      "dithercn",
      "state-machine",
      "break",
      "variant",
      "better-ui",
      "better-typography",
      "better-layout",
      "better-writing",
      "interface-review",
      "fun-isometric",
      "iso-glow",
    ].map((name) => [name, name]),
  ),
};

/** Names not in NAME_MAP: a lone "ui" word becomes "UI" and the first letter is capitalised. */
const displayName = (dbName: string) =>
  NAME_MAP[dbName] ??
  dbName.replace(/\bui\b/g, "UI").replace(/^\p{Ll}/u, (letter) => letter.toUpperCase());

// --- Small helpers ----------------------------------------------------------

export const jsonLd = (data: unknown) => JSON.stringify(data).replace(/</g, "\\u003c");

const clean = (value: string | null | undefined) => {
  const text = (value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[,;:\s]+$/, "");
  return text || null;
};

const stripEndPunctuation = (text: string) => text.replace(/[.!?]+$/, "");

const parsePricing = (value: string | null | undefined) => {
  const parts = (value ?? "")
    .toLowerCase()
    .split(",")
    .map((part) => part.trim());
  return { free: parts.includes("free"), paid: parts.includes("paid") };
};

const deriveBestFor = (rules: BestForRule[], text: string) => {
  const matches = rules.filter(([pattern]) => pattern.test(text)).map(([, label]) => label);
  return matches.length ? matches.slice(0, 2).join(", ") : null;
};

/** "a" or "an", by the first sound: "an Adobe Color alternative", "a Coolors alternative", "a UI Skills alternative". */
const withArticle = (name: string) =>
  `${/^[aeiou]/i.test(name) && !/^(u[A-Z]|UI\b|uni|use)/.test(name) ? "an" : "a"} ${name}`;

const joinNames = (names: string[]) =>
  names.length <= 1
    ? names.join("")
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/** First candidate within [min, max]; otherwise the closest one, trimmed at a word boundary. */
const fitLength = (candidates: string[], min: number, max: number) => {
  const fitting = candidates.find((text) => text.length >= min && text.length <= max);
  if (fitting) return fitting;

  const closest = candidates.toSorted(
    (a, b) => Math.abs(a.length - (min + max) / 2) - Math.abs(b.length - (min + max) / 2),
  )[0];

  if (closest.length <= max) return closest;

  const cut = closest.slice(0, max - 1);
  return `${cut.slice(0, cut.lastIndexOf(" "))}…`;
};

const pricingSuffix = (tools: ArticleTool[]) => {
  const hasFree = tools.some((tool) => tool.pricing.free);
  const hasPaid = tools.some((tool) => tool.pricing.paid);
  return hasFree && hasPaid ? "Free & Paid" : hasPaid ? "Paid" : "Free";
};

const buildSeoTitle = (title: string, count: number, tools: ArticleTool[]) => {
  // Long titles can carry a trailing parenthetical ("... (Health, Futuristic, ...)"); drop it as a last resort.
  const short = title.replace(/\s*\([^)]*\)\s*$/, "") || title;

  return (
    [
      `${title} (${PAGE_YEAR}): ${count} ${pricingSuffix(tools)} Options`,
      `${title} (${PAGE_YEAR}): ${count} Options`,
      `${title} (${PAGE_YEAR})`,
      title,
      `${short} (${PAGE_YEAR}): ${count} Options`,
      short,
    ].find((candidate) => candidate.length <= MAX_TITLE_LENGTH) ?? short
  );
};

// --- Database loading -------------------------------------------------------

type ToolRow = {
  primary_key: number;
  tool_name: string | null;
  category: string | null;
  pricing: string | null;
  website: string | null;
  description: string | null;
  extended_description: string | null;
  og_image_link: string | null;
  seo_keywords: string[] | null;
};

// A tool's "best for" uses its own category's rules, so a tool shown in another
// category's article (a mockup app in a mockup list, say) still reads correctly.
const configForRow = (category: string | null) =>
  CATEGORIES.find((config) => config.dbCategories.includes(category ?? "")) ?? CATEGORY_BY_KEY.get("tool")!;

const toArticleTool = (row: ToolRow): ArticleTool | null => {
  const dbName = clean(row.tool_name);
  const description = clean(row.description) ?? clean(row.extended_description);

  // No copy in the database: leave the tool out until it has a description.
  if (!dbName || !description) return null;

  const searchable = [row.description, row.extended_description, ...(row.seo_keywords ?? [])]
    .filter(Boolean)
    .join(" ");

  return {
    id: row.primary_key,
    name: displayName(dbName),
    pricing: parsePricing(row.pricing),
    website: clean(row.website),
    description,
    ogImage: clean(row.og_image_link),
    detailHref: `/${row.primary_key}/${encodeURIComponent(dbName)}`,
    category: row.category ?? "",
    alternativesPath: null,
    articles: [],
    openSource: /open.?source|\bMIT\b|\bCC0\b|open-licensed/i.test(searchable),
    bestFor: deriveBestFor(configForRow(row.category).bestFor, searchable),
  };
};

type LoadedTools = { tools: Map<number, ArticleTool>; skipped: { id: number; name: string }[] };

// Every category the plans use. Articles may list a tool from another category
// (a mockup app filed under "tool", a chart library filed under "illustration").
const ALL_DB_CATEGORIES = [...new Set(CATEGORIES.flatMap((config) => config.dbCategories))];

const loadTools = async (): Promise<LoadedTools> => {
  const { data, error } = await timed("db", "the article tools", () =>
    supabase
      .from("design_index")
      .select(
        "primary_key, tool_name, category, pricing, website, description, extended_description, og_image_link, seo_keywords",
      )
      .in("category", ALL_DB_CATEGORIES),
  );

  if (error) {
    throw new Error(`Failed to load article tools from Supabase: ${error.message}`);
  }

  const tools = new Map<number, ArticleTool>();
  const skipped: { id: number; name: string }[] = [];

  for (const row of (data ?? []) as ToolRow[]) {
    const tool = toArticleTool(row);
    if (tool) {
      tools.set(tool.id, tool);
    } else {
      skipped.push({ id: row.primary_key, name: row.tool_name ?? `#${row.primary_key}` });
    }
  }

  return { tools, skipped };
};

// --- Copy builders ----------------------------------------------------------

const pricingPhrase = (tool: ArticleTool) =>
  tool.pricing.free && tool.pricing.paid
    ? "with free and paid options"
    : tool.pricing.paid
      ? "listed as paid"
      : "listed as free";

const buildAlternativesIntro = (
  config: CategoryConfig,
  article: AlternativesArticle,
  target: ArticleTool | null,
  count: number,
) => {
  const intro: string[] = [];

  if (target) {
    const description = stripEndPunctuation(target.description ?? "");
    intro.push(
      `${article.target_tool} is ${config.singularWithArticle} on Design Index, ${pricingPhrase(target)}. Its listing describes it as “${description}”.`,
    );
  }
  intro.push(...(article.facts ?? []));

  const paidTarget = target ? target.pricing.paid : Boolean(article.target_paid);
  const reason = paidTarget ? config.reasonPaid : config.reasonFree;
  intro.push(
    `People usually look for an alternative to ${article.target_tool} when they want ${reason}. Here are ${count} ${config.plural} from Design Index to compare.`,
  );

  return intro;
};

const buildAlternativesMeta = (config: CategoryConfig, article: AlternativesArticle, alternatives: ArticleTool[]) => {
  const target = article.target_tool;
  const lookingFor = `Looking for ${withArticle(target)} alternative?`;
  const [a, b, c] = alternatives.map((tool) => tool.name);
  const n = alternatives.length;

  return fitLength(
    [
      `${lookingFor} Compare ${a}, ${b} and ${c} on pricing, with links and what each is best for. ${n} options reviewed.`,
      `${lookingFor} Compare ${n} ${config.plural} including ${a}, ${b} and ${c}, with pricing, links and what each one is best for.`,
      `${lookingFor} See ${n} options like ${a}, ${b} and ${c}, with pricing and links to each ${config.singular} on Design Index.`,
      `Compare the best ${target} alternatives on Design Index: ${a}, ${b}, ${c} and more, with pricing, descriptions and direct links to every ${config.singular}.`,
    ],
    META_MIN,
    META_MAX,
  );
};

const buildFaqs = (
  config: CategoryConfig,
  article: AlternativesArticle,
  target: ArticleTool | null,
  alternatives: ArticleTool[],
): Faq[] => {
  const faqs: Faq[] = [];
  const name = article.target_tool;

  if (target) {
    const price =
      target.pricing.free && target.pricing.paid
        ? `${name} has both free and paid options on Design Index.`
        : target.pricing.paid
          ? `Design Index lists ${name} as a paid ${config.singular}.`
          : `Yes, Design Index lists ${name} as free.`;
    faqs.push({ question: `Is ${name} free?`, answer: price });
  } else {
    const free = alternatives.filter((tool) => tool.pricing.free).map((tool) => tool.name);
    if (free.length) {
      faqs.push({
        question: `Which ${name} alternatives are free?`,
        answer: `Design Index lists ${joinNames(free)} as free or with a free option.`,
      });
    }
  }

  const first = alternatives[0];
  faqs.push({
    question: `What is the best alternative to ${name}?`,
    answer: `It depends on what you need, so compare them on this page. Design Index lists ${first.name} first: ${stripEndPunctuation(first.description ?? "")}. Other options include ${joinNames(alternatives.slice(1, 4).map((tool) => tool.name))}.`,
  });

  const openSource = alternatives.filter((tool) => tool.openSource).map((tool) => tool.name);
  if (openSource.length) {
    faqs.push({
      question: `Which ${name} alternatives are open source?`,
      answer: `According to their Design Index listings, ${joinNames(openSource)} ${openSource.length === 1 ? "is" : "are"} open source or openly licensed.`,
    });
  }

  return faqs;
};

const buildRoundupIntro = (config: CategoryConfig, tools: ArticleTool[]) => {
  const free = tools.filter((tool) => tool.pricing.free).length;
  const paid = tools.filter((tool) => tool.pricing.paid).length;
  // A zero count is left out: "12 offer paid plans", never "0 offer a free option and 12 offer paid plans".
  const bits: string[] = [];
  if (free) bits.push(`${free} offer${free === 1 ? "s" : ""} a free option`);
  if (paid) bits.push(`${paid} offer${paid === 1 ? "s" : ""} paid plans`);

  return [
    `These ${tools.length} ${config.plural} are all listed on Design Index. ${bits.join(" and ")}.`,
    "Each entry links to the official site, and to a list of alternatives where we have one.",
  ];
};

const buildRoundupMeta = (config: CategoryConfig, title: string, tools: ArticleTool[]) => {
  const [a, b, c] = tools.map((tool) => tool.name);
  const n = tools.length;
  const examples = n >= 3 ? `${a}, ${b} and ${c}` : joinNames(tools.map((tool) => tool.name));

  return fitLength(
    [
      `${title}: ${n} picks including ${examples}, with pricing, descriptions and links to each one. Browse the full list on Design Index.`,
      `${title}. Compare ${n} ${config.plural} such as ${examples}, with pricing and direct links, curated on Design Index to help you choose faster.`,
      `${title}: see ${n} options like ${examples}, with pricing and links. Curated by Design Index so you can compare and choose the right ${config.short} quickly.`,
    ],
    META_MIN,
    META_MAX,
  );
};

// --- Page assembly ----------------------------------------------------------

let pagesPromise: Promise<ArticlePages> | undefined;

// The loaded data is reused for a few minutes, then re-read from Supabase, so a warm
// serverless instance never serves stale data for long. A failed load is not remembered.
const MEMO_TTL_MS = 5 * 60 * 1000;
let loadedAt = 0;

export const getArticlePages = () => {
  if (pagesPromise && Date.now() - loadedAt > MEMO_TTL_MS) {
    pagesPromise = undefined;
  }

  if (!pagesPromise) {
    loadedAt = Date.now();
    pagesPromise = buildPages().catch((error) => {
      pagesPromise = undefined;
      throw error;
    });
  }

  return pagesPromise;
};

type ResolvedAlternatives = {
  config: CategoryConfig;
  article: AlternativesArticle;
  target: ArticleTool | null;
  alternatives: ArticleTool[];
};

const buildPages = async (): Promise<ArticlePages> => {
  const { tools, skipped } = await loadTools();

  const skippedPages: string[] = [];
  const skippedToolIds = new Set(skipped.map((tool) => tool.id));

  const resolveTool = (entry: PlanTool) => {
    const tool = tools.get(entry.primary_key);
    if (!tool && !skippedToolIds.has(entry.primary_key)) {
      logWarn(
        "articles",
        `${entry.tool_name} (tool ${entry.primary_key}) is mentioned in an article but is not in the database.`,
        { primaryKey: entry.primary_key, toolName: entry.tool_name },
      );
    }
    return tool ? [tool] : [];
  };

  // First pass, every category: resolve tools so links only point at pages that exist.
  const resolved: ResolvedAlternatives[] = CATEGORIES.flatMap((config) =>
    (planFor(config.key)?.alternatives_articles ?? []).flatMap((article) => {
      const alternatives = article.alternatives.flatMap(resolveTool);
      const target = article.target_primary_key ? (tools.get(article.target_primary_key) ?? null) : null;

      if (article.target_in_db && !target) {
        skippedPages.push(`${article.slug} (target ${article.target_tool} missing or has no description)`);
        return [];
      }

      if (alternatives.length < MIN_ALTERNATIVES) {
        skippedPages.push(`${article.slug} (only ${alternatives.length} alternatives resolved)`);
        return [];
      }

      return [{ config, article, target, alternatives }];
    }),
  );

  // Every tool that has its own alternatives page links to it from cards and roundups.
  for (const { article, target } of resolved) {
    if (target) target.alternativesPath = `/alternatives/${article.slug}`;
  }

  const roundupTitle = new Map(
    PLANS.flatMap((plan) => plan.roundup_articles.map((article) => [article.slug, article.title] as const)),
  );

  const alternatives: AlternativesPage[] = resolved.map(({ config, article, target, alternatives: list }) => {
    const alternativeIds = new Set(list.map((tool) => tool.id));

    // Siblings in the same category that share the most alternatives are the most relevant to link to.
    const related = resolved
      .filter(({ config: other, article: otherArticle }) => other.key === config.key && otherArticle.slug !== article.slug)
      .map(({ article: other, alternatives: otherTools }) => ({
        slug: other.slug,
        label: `${other.target_tool} alternatives`,
        score:
          otherTools.filter((tool) => alternativeIds.has(tool.id)).length +
          (other.target_primary_key && alternativeIds.has(other.target_primary_key) ? 3 : 0),
        priority: other.priority,
      }))
      .sort((x, y) => y.score - x.score || x.priority - y.priority)
      .slice(0, 4)
      .map(({ slug, label }) => ({ href: `/alternatives/${slug}`, label }));

    return {
      kind: "alternatives",
      category: toCategoryInfo(config),
      code: `${config.codePrefix}A${String(article.priority).padStart(2, "0")}`,
      slug: article.slug,
      path: `/alternatives/${article.slug}`,
      title: article.title,
      seoTitle: buildSeoTitle(article.title, list.length, list),
      metaDescription: buildAlternativesMeta(config, article, list),
      targetName: article.target_tool,
      targetTool: target,
      intro: buildAlternativesIntro(config, article, target, list.length),
      alternatives: list,
      faqs: buildFaqs(config, article, target, list),
      related,
      roundup: {
        href: `/best/${article.roundup}`,
        label: roundupTitle.get(article.roundup) ?? `Best ${config.plural}`,
      },
    };
  });

  // Roundups. The "best free" list of each category is built from the data, not the plan.
  const roundups: RoundupPage[] = [];
  const pills = new Map<string, RoundupArticle["pill"]>();

  for (const config of CATEGORIES) {
    const plan = planFor(config.key);
    if (!plan) continue;

    const popularityOrder = new Map(
      resolved
        .filter((entry) => entry.config.key === config.key)
        .map(({ article }, index) => [article.target_primary_key, index]),
    );

    const categoryRoundups: RoundupPage[] = [];

    plan.roundup_articles.forEach((article, index) => {
      let list: ArticleTool[];

      if (article.selection_rule) {
        const exclude = new Set(article.exclude ?? []);
        list = [...tools.values()]
          .filter((tool) => config.dbCategories.includes(tool.category) && tool.pricing.free && !exclude.has(tool.id))
          .sort((a, b) => {
            const aRank = popularityOrder.get(a.id) ?? Number.MAX_SAFE_INTEGER;
            const bRank = popularityOrder.get(b.id) ?? Number.MAX_SAFE_INTEGER;
            return aRank - bRank || Number(a.pricing.paid) - Number(b.pricing.paid) || a.id - b.id;
          });
        if (article.limit) list = list.slice(0, article.limit);
      } else {
        list = article.tools.flatMap(resolveTool);
      }

      if (list.length < MIN_ROUNDUP_TOOLS) {
        skippedPages.push(`${article.slug} (only ${list.length} tools resolved)`);
        return;
      }

      pills.set(article.slug, article.pill);
      categoryRoundups.push({
        kind: "roundup",
        category: toCategoryInfo(config),
        code: `${config.codePrefix}B${String(index + 1).padStart(2, "0")}`,
        slug: article.slug,
        path: `/best/${article.slug}`,
        title: article.title,
        seoTitle: buildSeoTitle(article.title, list.length, list),
        metaDescription: buildRoundupMeta(config, article.title, list),
        intro: buildRoundupIntro(config, list),
        tools: list,
        related: [],
      });
    });

    for (const page of categoryRoundups) {
      page.related = categoryRoundups
        .filter((other) => other.slug !== page.slug)
        .slice(0, 4)
        .map((other) => ({ href: other.path, label: other.title }));
    }

    roundups.push(...categoryRoundups);
  }

  // Article links per tool: its own alternatives page first, then every roundup it is part of.
  for (const tool of tools.values()) {
    if (tool.alternativesPath) {
      tool.articles.push({ href: tool.alternativesPath, label: `${tool.name} alternatives`, icon: "alternatives" });
    }
  }

  for (const page of roundups) {
    const pill = pills.get(page.slug);
    if (!pill) continue;

    for (const tool of page.tools) {
      tool.articles.push({ href: page.path, label: pill.label, icon: pill.icon });
    }
  }

  if (skippedPages.length) {
    logWarn("articles", `These article pages were skipped: ${skippedPages.join("; ")}.`, { skippedPages });
  }
  if (skipped.length) {
    logWarn(
      "articles",
      `These tools were left out because they have no article text yet: ${skipped
        .map((tool) => `${tool.name} (tool ${tool.id})`)
        .join(", ")}.`,
      { skippedTools: skipped.map((tool) => ({ id: tool.id, name: tool.name })) },
    );
  }

  return { alternatives, roundups, skippedTools: skipped, skippedPages };
};

export type ToolArticles = {
  /** "Best {name} Alternatives", when that page exists. */
  alternativesPage: PageLink | null;
  /** Every list and alternatives article the tool appears on. */
  featuredIn: PageLink[];
  openSource: boolean;
  bestFor: string | null;
};

const NO_TOOL_ARTICLES: ToolArticles = { alternativesPage: null, featuredIn: [], openSource: false, bestFor: null };

/** The articles that mention a tool, for its detail page. Only pages that actually render are returned. */
export const getToolArticles = async (id: number): Promise<ToolArticles> => {
  const { alternatives, roundups } = await getArticlePages();

  const own = alternatives.find((page) => page.targetTool?.id === id);
  const listing = [...roundups, ...alternatives].flatMap((page) =>
    (page.kind === "roundup" ? page.tools : page.alternatives).some((tool) => tool.id === id) ? [page] : [],
  );
  const tool =
    own?.targetTool ??
    listing
      .flatMap((page) => (page.kind === "roundup" ? page.tools : page.alternatives))
      .find((item) => item.id === id);

  if (!own && !listing.length) return NO_TOOL_ARTICLES;

  return {
    alternativesPage: own ? { href: own.path, label: own.title } : null,
    featuredIn: listing.map((page) => ({ href: page.path, label: page.title })),
    openSource: tool?.openSource ?? false,
    bestFor: tool?.bestFor ?? null,
  };
};

/** Sync lookup from the plans, for places that cannot await the database (tool pages, sitemap). */
export const ALTERNATIVES_SLUG_BY_TOOL_ID: ReadonlyMap<number, string> = new Map(
  PLANS.flatMap((plan) =>
    plan.alternatives_articles.flatMap((article) =>
      article.target_primary_key ? [[article.target_primary_key, article.slug] as const] : [],
    ),
  ),
);

export const ALL_PAGE_PATHS: string[] = [
  "/alternatives",
  "/best",
  ...PLANS.flatMap((plan) => plan.alternatives_articles.map((article) => `/alternatives/${article.slug}`)),
  ...PLANS.flatMap((plan) => plan.roundup_articles.map((article) => `/best/${article.slug}`)),
];
