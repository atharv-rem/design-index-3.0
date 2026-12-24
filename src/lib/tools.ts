export type ToolPricing =
  | "free"
  | "paid"
  | "free,paid";

export type SupabaseToolRow = {
  id?: number;
  primary_key?: number;
  tool_name?: string;
  category?: string;
  pricing?: string;
  description?: string;
  extended_description?: string;
  og_image_link?: string;
  website?: string;
  website_url?: string;
};

export type ToolCard = {
  id: number;
  tool_name: string;
  description: string;
  og_image_link: string;
  pricing: ToolPricing;
};

export type ToolDetail = {
  id: number;
  tool_name: string;
  category?: string;
  pricing: ToolPricing;
  extended_description: string;
  og_image_link: string;
  website_url: string;
};

const isToolPricing = (
  value: string,
): value is ToolPricing => {
  return (
    value === "free" ||
    value === "paid" ||
    value === "free,paid"
  );
};

export const normalizeToolDetail = (
  item: SupabaseToolRow,
): ToolDetail => {
  // Some rows store "free, paid" with a space.
  const rawPricing =
    (item.pricing ?? "free").replace(/\s+/g, "").toLowerCase();

  return {
    id: item.primary_key ?? item.id ?? 0,

    tool_name:
      item.tool_name?.trim() ||
      "Untitled Tool",

    category: item.category?.trim() || undefined,

    pricing: isToolPricing(rawPricing)
      ? rawPricing
      : "free",

    extended_description:
      item.extended_description?.trim() ||
      "",

    og_image_link:
      item.og_image_link || "",

    website_url: ensureProtocol(
      item.website_url ||
      item.website ||
      "",
    ),
  };
};

// A scheme-less value like "uiarc.dev/?ref=x" is treated as a relative path by
// iframes and anchors, so it resolves against our own site instead of the tool's.
function ensureProtocol(url: string): string {
  const trimmed = url.trim();
  if (!trimmed || /^https?:/i.test(trimmed) || trimmed.startsWith("//")) {
    return trimmed;
  }
  // Tool pages show this address in a frame and in links, where "javascript:" would run on our own site.
  if (/^[a-z][a-z\d+.-]*:(?!\d)/i.test(trimmed)) {
    return "";
  }
  return `https://${trimmed}`;
}


export const normalizeToolCard = (
  item: SupabaseToolRow,
): ToolCard => {
  const rawPricing =
    (item.pricing ?? "free").replace(/\s+/g, "").toLowerCase();

  return {
    id: item.primary_key ?? item.id ?? 0,

    tool_name:
      item.tool_name?.trim() ||
      "Untitled Tool",

    description:
      item.description?.trim() || "",

    og_image_link:
      item.og_image_link || "",

    pricing: isToolPricing(rawPricing)
      ? rawPricing
      : "free",
  };
};

export const normalizeToolCards = (
  rows:
    | SupabaseToolRow[]
    | null
    | undefined,
): ToolCard[] => {
  if (!rows?.length) {
    return [];
  }

  return rows.map(normalizeToolCard);
};

export async function getToolsByCategory(
  category: string,
): Promise<ToolCard[]> {
  const response = await fetch(
    `${import.meta.env.SITE}/api/tools?category=${encodeURIComponent(category)}`,
  );

  if (!response.ok) {
    throw new Error(
      "Failed to fetch tools",
    );
  }

  return response.json();
}