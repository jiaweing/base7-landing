import { Client } from "@notionhq/client";
import type { BlockObjectResponse } from "@notionhq/client/build/src/api-endpoints";
import { unstable_cache } from "next/cache";

let notion: any = null; // Typing as any to support dataSources

export const getNotionClient = () => {
  if (!process.env.NOTION_API_KEY) {
    console.error("❌ NOTION_API_KEY is missing from environment variables!");
  }

  if (!notion) {
    try {
      const client = new Client({
        auth: process.env.NOTION_API_KEY,
      });
      notion = client;
    } catch (e) {
      console.error("Error initializing Notion Client:", e);
    }
  }
  return notion;
};

// Types
export interface Project {
  id: string;
  slug: string;
  title: string;
  description: string;
  url?: string;
  github?: string;
  techStack: string[];
  cover?: string;
  year: string;
  screenshots: string[];
  badges?: { name: string; color: string }[];
  logo?: string;
  status?: string;
  blocks?: BlockObjectResponse[];
}

// Helper: Block to Plain Text
export function blockToPlainText(block: any): string {
  if (!block) return "";

  const type = block.type;
  const blockData = block[type];

  if (!blockData) return "";

  switch (type) {
    case "paragraph":
    case "heading_1":
    case "heading_2":
    case "heading_3":
    case "bulleted_list_item":
    case "numbered_list_item":
    case "quote":
    case "callout":
      return (
        blockData.rich_text?.map((text: any) => text.plain_text).join("") || ""
      );
    case "code":
      return (
        blockData.rich_text?.map((text: any) => text.plain_text).join("") || ""
      );
    default:
      return "";
  }
}

export function extractDescriptionFromBlocks(
  blocks: BlockObjectResponse[],
  maxLength = 160
): string {
  const texts: string[] = [];
  for (const block of blocks) {
    const text = blockToPlainText(block).trim();
    if (text) {
      texts.push(text);
      if (texts.join(" ").length >= maxLength) break;
    }
  }
  const combined = texts.join(" ");
  return combined.length > maxLength
    ? `${combined.slice(0, maxLength).trimEnd()}…`
    : combined;
}

// --- Fetching Logic ---

async function fetchBlockChildren(blockId: string): Promise<any[]> {
  const notion = getNotionClient();
  const allBlocks: any[] = [];
  let cursor: string | undefined;

  do {
    const response = await notion.blocks.children.list({
      block_id: blockId,
      start_cursor: cursor,
      page_size: 100,
    });
    allBlocks.push(...response.results);
    cursor = response.has_more ? response.next_cursor : undefined;
  } while (cursor);

  return Promise.all(
    allBlocks.map(async (block) => {
      if (block.has_children) {
        const children = await fetchBlockChildren(block.id);
        return { ...block, children };
      }
      return block;
    })
  );
}

async function fetchPageBlocks(pageId: string): Promise<BlockObjectResponse[]> {
  return fetchBlockChildren(pageId) as Promise<BlockObjectResponse[]>;
}

// Transform Helper
const getRichText = (richText: any[]) =>
  richText?.map((t) => t.plain_text).join("") || "";

const getProperty = (
  page: any,
  prop: string,
  type:
    | "title"
    | "rich_text"
    | "date"
    | "multi_select"
    | "select"
    | "url"
    | "people" = "rich_text"
) => {
  const p = page.properties?.[prop];
  if (!p) return null;

  if (type === "title") return getRichText(p.title);
  if (type === "rich_text") return getRichText(p.rich_text);
  if (type === "date") return p.date?.start || "";
  if (type === "multi_select")
    return p.multi_select?.map((o: any) => o.name) || [];
  if (type === "select") return p.select?.name || "";
  if (type === "url") return p.url || "";
  if (type === "people")
    return (
      p.people?.map((person: any) => ({
        name: person.name,
        avatar: person.avatar_url,
      })) || []
    );

  return "";
};

export const getProjects = unstable_cache(
  async (): Promise<Project[]> => {
    const notion = getNotionClient();
    const databaseId = process.env.NOTION_PROJECTS_DATABASE_ID;

    if (!databaseId) return [];

    try {
      let response;
      const sorts = [
        {
          property: "Year", // Assuming 'Year' property exists for sorting
          direction: "descending" as const,
        },
      ];

      if (notion.dataSources) {
        response = await notion.dataSources.query({
          data_source_id: databaseId,
          sorts,
        });
      } else {
        response = await notion.databases.query({
          database_id: databaseId,
          sorts,
        });
      }

      return response.results
        .map((page: any) => {
          const hasCover = !!(
            page.properties?.Banner?.files?.[0] ||
            page.properties?.Image?.files?.[0] ||
            page.cover?.external?.url ||
            page.cover?.file?.url
          );
          const hasLogo = !!page.properties?.Logo?.files?.[0];
          return {
            id: page.id,
            slug: getProperty(page, "Slug", "rich_text") || "",
            title: getProperty(page, "Title", "title") || "Untitled",
            description: getProperty(page, "Description", "rich_text") || "",
            url: getProperty(page, "Link", "url") || "",
            github: getProperty(page, "GitHub", "url") || "",
            techStack: getProperty(page, "Tech Stack", "multi_select") || [],
            year: getProperty(page, "Year", "rich_text") || "",
            cover: hasCover
              ? `/api/notion-image?pageId=${page.id}&prop=cover`
              : undefined,
            logo: hasLogo
              ? `/api/notion-image?pageId=${page.id}&prop=logo`
              : undefined,
            screenshots: [], // List view doesn't need screenshots
          };
        })
        .filter((p: Project) => p.title);
    } catch (e) {
      console.error("Failed to fetch projects", e);
      return [];
    }
  },
  ["projects"],
  { revalidate: 1800 }
);

export const getProject = unstable_cache(
  async (
    slug: string
  ): Promise<{ project: Project | null; blocks: BlockObjectResponse[] }> => {
    const notion = getNotionClient();
    const databaseId = process.env.NOTION_PROJECTS_DATABASE_ID;

    if (!databaseId) return { project: null, blocks: [] };

    try {
      let response;
      const filter = {
        property: "Slug",
        rich_text: {
          equals: slug,
        },
      };

      if (notion.dataSources) {
        response = await notion.dataSources.query({
          data_source_id: databaseId,
          filter,
        });
      } else {
        response = await notion.databases.query({
          database_id: databaseId,
          filter,
        });
      }

      if (response.results.length === 0) return { project: null, blocks: [] };

      const page: any = response.results[0];

      const hasCover = !!(
        page.properties?.Banner?.files?.[0] ||
        page.properties?.Image?.files?.[0] ||
        page.cover?.external?.url ||
        page.cover?.file?.url
      );
      const hasLogo = !!page.properties?.Logo?.files?.[0];
      const screenshotCount = (page.properties?.Screenshots?.files || [])
        .length;

      const project: Project = {
        id: page.id,
        slug: getProperty(page, "Slug", "rich_text") || "",
        title: getProperty(page, "Title", "title") || "Untitled",
        description: getProperty(page, "Description", "rich_text") || "",
        url: getProperty(page, "Link", "url") || "",
        github: getProperty(page, "GitHub", "url") || "",
        techStack: getProperty(page, "Tech Stack", "multi_select") || [],
        year: getProperty(page, "Year", "rich_text") || "",
        cover: hasCover
          ? `/api/notion-image?pageId=${page.id}&prop=cover`
          : undefined,
        logo: hasLogo
          ? `/api/notion-image?pageId=${page.id}&prop=logo`
          : undefined,
        screenshots: Array.from(
          { length: screenshotCount },
          (_, i) =>
            `/api/notion-image?pageId=${page.id}&prop=screenshot&index=${i}`
        ),
      };

      const blocks = await fetchPageBlocks(page.id);

      return { project, blocks };
    } catch (e) {
      console.error(`Failed to fetch project ${slug}`, e);
      return { project: null, blocks: [] };
    }
  },
  ["project"],
  { revalidate: 1800 }
);
