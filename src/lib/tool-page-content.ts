// The written content of a tool detail page: an "about" paragraph, quick facts, the articles
// the tool appears in, and a short FAQ. Everything is built from the tool's own row, its
// category and the article plans, so no claim goes beyond what Design Index already lists.

import type { CategoryInfo, PageLink, ToolArticles } from "@/lib/article-pages";
import { toolCategoryWords } from "@/lib/tool-meta";
import type { ToolCard, ToolDetail } from "@/lib/tools";

export type ToolFact = { label: string; value: string; href?: string };
export type ToolFaq = { question: string; answer: string };

export type ToolPageContent = {
  about: string[];
  facts: ToolFact[];
  /** Plain-text guidance for the tool's kind of resource. */
  checklist: string | null;
  similarIntro: string | null;
  alternativesPage: PageLink | null;
  categoryLink: PageLink | null;
  featuredIn: PageLink[];
  faqs: ToolFaq[];
};

// What is worth checking before using a resource of this kind. General advice, not claims about the tool.
const CHECKLIST: Record<string, string> = {
  icon: "Before adding an icon set to a project, check its licence, the formats it ships in (SVG, icon font, React components or a Figma library), and whether its stroke weight and corner style match the icons you already use.",
  font: "Before using a typeface, check its licence for the use you have in mind (web, app, print or logo), the weights and styles included, and whether it covers the languages and characters your project needs.",
  colour: "When choosing colours, check the contrast of text against its background, how the palette exports (HEX, RGB, CSS variables or design tokens), and how the colours look in both light and dark interfaces.",
  mockup: "Before using a mockup, check its licence for commercial work, the file format it needs (PSD, Figma, Sketch or a browser editor), and the export resolution, so your screenshots stay sharp.",
  illustration: "Before using illustrations, check the licence and whether attribution is required, the formats offered (SVG, PNG or Figma), and whether you can change colours to match your brand.",
  illustrations: "Before using illustrations, check the licence and whether attribution is required, the formats offered (SVG, PNG or Figma), and whether you can change colours to match your brand.",
  ui: "Before adopting UI components, check which framework and styling approach they are built on (React, Tailwind CSS, shadcn/ui), their licence, accessibility support, and whether you copy the code or install a package.",
  design_inspiration: "Inspiration sites differ in what they collect (whole websites, single sections or app screens), how often they add new examples, and whether you can filter, search and save references for later.",
  tool: "Before relying on a design tool, check what it exports, whether it runs in the browser or needs an install, and what the free version includes compared with any paid plan.",
  skill: "Before installing an agent skill, read its SKILL.md to see what it asks the agent to do, which agents it supports, and whether it fits the design work you want help with.",
};

const PRICING_LABEL: Record<ToolDetail["pricing"], string> = {
  free: "Free",
  paid: "Paid",
  "free,paid": "Free and paid",
};

const toSentence = (text: string) => {
  const clean = text.replace(/\s+/g, " ").trim().replace(/[\s,;:–-]+$/, "");
  if (!clean) return "";
  const capitalised = clean[0].toUpperCase() + clean.slice(1);
  return /[.!?…]$/.test(capitalised) ? capitalised : `${capitalised}.`;
};

const withArticle = (noun: string) => `${/^[aeiou]/i.test(noun) ? "an" : "a"} ${noun}`;

const joinNames = (names: string[]) =>
  names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

const hostname = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};

export const buildToolPageContent = (
  tool: ToolDetail,
  category: CategoryInfo | null,
  suggested: Pick<ToolCard, "tool_name">[],
  articles: ToolArticles,
): ToolPageContent => {
  const name = tool.tool_name;
  const { noun, plural } = toolCategoryWords(tool.category);
  const domain = hostname(tool.website_url);
  const description = toSentence(tool.extended_description);
  const similarNames = suggested.map((item) => item.tool_name);

  const pricingSentence =
    tool.pricing === "free"
      ? `Design Index lists ${name} as free to use.`
      : tool.pricing === "paid"
        ? `Design Index lists ${name} as a paid ${noun}.`
        : `${name} has a free option as well as paid plans or products.`;

  const intro = category
    ? `${name} is ${withArticle(tool.pricing === "free,paid" ? `freemium ${noun}` : `${tool.pricing} ${noun}`)} in the ${category.label} collection on Design Index.`
    : `${name} is ${withArticle(noun)} listed on Design Index.`;

  const about = [
    [intro, description].filter(Boolean).join(" "),
    [
      pricingSentence,
      domain ? `You can open it at ${domain}, or preview the site on this page before you visit.` : "",
      articles.featuredIn.length
        ? `It is featured in ${articles.featuredIn.length === 1 ? "one of our curated lists" : `${articles.featuredIn.length} of our curated lists`}.`
        : "",
    ]
      .filter(Boolean)
      .join(" "),
  ];

  const facts: ToolFact[] = [
    ...(category ? [{ label: "Category", value: category.label, href: category.path }] : []),
    { label: "Pricing", value: PRICING_LABEL[tool.pricing] },
    ...(domain ? [{ label: "Website", value: domain }] : []),
    ...(articles.bestFor ? [{ label: "Best for", value: articles.bestFor }] : []),
    ...(articles.openSource ? [{ label: "Licence", value: "Open source or openly licensed" }] : []),
  ];

  const similarIntro = similarNames.length
    ? `If ${name} is not quite right, Design Index also lists ${joinNames(similarNames)} among its ${plural}.`
    : null;

  const faqs: ToolFaq[] = [];

  if (description) {
    faqs.push({
      question: `What is ${name}?`,
      answer: `${description}${category ? ` It is listed under ${category.label} on Design Index.` : ""}`,
    });
  }

  faqs.push({
    question: `Is ${name} free?`,
    answer:
      tool.pricing === "free"
        ? `Yes. ${name} is listed as free on Design Index.${domain ? ` Check ${domain} for its current terms and licence.` : ""}`
        : tool.pricing === "paid"
          ? `No. ${name} is listed as paid on Design Index.${domain ? ` Check ${domain} for current prices.` : ""}`
          : `${name} has a free option and paid plans or products.${domain ? ` Check ${domain} to see what each one includes.` : ""}`,
  });

  if (similarNames.length) {
    faqs.push({
      question: `What are some alternatives to ${name}?`,
      answer: `Similar ${plural} on Design Index include ${joinNames(similarNames)}.${
        articles.alternativesPage ? ` For a longer comparison, read ${articles.alternativesPage.label}.` : ""
      }`,
    });
  }

  if (articles.openSource) {
    faqs.push({
      question: `Is ${name} open source?`,
      answer: `According to its Design Index listing, ${name} is open source or openly licensed. Check its licence before using it in a commercial project.`,
    });
  }

  return {
    about: about.filter(Boolean),
    facts,
    checklist: CHECKLIST[tool.category ?? ""] ?? null,
    similarIntro,
    alternativesPage: articles.alternativesPage,
    categoryLink: category ? { href: category.path, label: `More ${category.label} on Design Index` } : null,
    featuredIn: articles.featuredIn.filter((link) => link.href !== articles.alternativesPage?.href),
    faqs,
  };
};
