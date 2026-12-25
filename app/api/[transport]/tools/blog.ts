import { z } from "zod";
import { getAdminClient } from "@/lib/insforge-admin";
import { listAuthorsCore } from "@/lib/blog/authors";
import { createCategoryCore, updateCategoryCore } from "@/lib/blog/categories";
import type { BlogCaller } from "@/lib/blog/door";
import { createPostCore, updatePostCore } from "@/lib/blog/posts";
import {
  BLOG_LIMITS,
  REQUEST_ID_PATTERN,
  SLUG_PATTERN,
  type BlogFailure,
} from "@/lib/blog/schema";
import {
  json,
  defineTool,
  fail,
  text,
  type ToolAuth,
  type ToolResult,
  type ToolServer,
} from "@/lib/mcp/tool";
import { pagingShape, rangeOf, searchTerm } from "@/lib/mcp/paging";

const siteUrl =
  process.env.NEXT_PUBLIC_APP_URL ?? "https://www.essentiawellnessclub.com";

const slugSchema = (max: number) => z.string().regex(SLUG_PATTERN).max(max);

/** An address of an image already hosted somewhere: https only. */
const imageUrl = z.string().url().max(BLOG_LIMITS.url);

/**
 * The fields of a post that can be written, with their limits. Publishing is
 * not among them, and neither is the status: these tools never publish,
 * unpublish or date a post. The blog's server module (`app/lib/blog/posts.ts`)
 * validates again with its own strict schemas, and refuses what these let by.
 */
const postFields = {
  title: z.string().trim().min(1).max(BLOG_LIMITS.title),
  title_es: z.string().trim().min(1).max(BLOG_LIMITS.title),
  slug: slugSchema(BLOG_LIMITS.slug),
  slug_es: slugSchema(BLOG_LIMITS.slug),
  excerpt: z.string().trim().min(1).max(BLOG_LIMITS.excerpt),
  excerpt_es: z.string().trim().min(1).max(BLOG_LIMITS.excerpt),
  content: z.string().trim().min(1).max(BLOG_LIMITS.content),
  content_es: z.string().trim().min(1).max(BLOG_LIMITS.content),
  category_id: z.string().uuid(),
  seo_title: z.string().trim().max(BLOG_LIMITS.seoTitle),
  seo_description: z.string().trim().max(BLOG_LIMITS.seoDescription),
  seo_title_es: z.string().trim().max(BLOG_LIMITS.seoTitle),
  seo_description_es: z.string().trim().max(BLOG_LIMITS.seoDescription),
  seo_og_image_url: imageUrl,
  cover_image_url: imageUrl,
  cover_alt: z
    .string()
    .trim()
    .max(BLOG_LIMITS.coverAlt)
    .describe("What the cover image shows, in English (alternative text)."),
  cover_alt_es: z
    .string()
    .trim()
    .max(BLOG_LIMITS.coverAlt)
    .describe("What the cover image shows, in Spanish (alternative text)."),
};

/** The public byline, as these tools call it (`blog_posts.author_ref`). */
const authorIdField = z
  .string()
  .uuid()
  .describe(
    "The byline: the id of an active author from list_blog_authors. It is the real person the post is signed by, not the account that writes it.",
  );

const POST_COLUMNS =
  "id, title, title_es, slug, slug_es, excerpt, excerpt_es, content, content_es, category_id, status, published_at, created_at, updated_at, seo_title, seo_description, seo_title_es, seo_description_es, seo_og_image_url, cover_image_url, cover_alt, cover_alt_es, author_ref, request_id";

const db = () => getAdminClient().database;

/** Who is asking, for the blog's server module: an assistant, as its token says. */
const assistant = (auth: ToolAuth): BlogCaller => ({
  channel: "mcp",
  userId: auth.userId,
  role: auth.role,
  clientId: auth.clientId ?? null,
});

/** The module's name for a field, as these tools call it. */
const toolField = (field: string | undefined): string | undefined =>
  field === "author_ref" ? "author_id" : field;

/** A refusal of the blog's module, in a sentence an assistant can act on. Never the database's text. */
function refusal(reply: BlogFailure, what: "post" | "category"): ToolResult {
  const field = toolField(reply.field);
  switch (reply.error) {
    case "forbidden":
      return fail(
        "Forbidden: your Essentia account is not allowed to use this tool.",
      );
    case "invalid":
      return fail(
        field
          ? `The value of ${field} was not accepted. Check its format and length.`
          : "The input was not accepted.",
      );
    case "nothing_to_change":
      return fail("Nothing to change: send at least one field.");
    case "not_found":
      return fail(`No ${what} has that id.`);
    case "slug_taken":
      return fail(
        `The ${field ?? "slug"} is already used by another ${what}. Choose another.`,
      );
    case "slug_locked":
      return fail(
        `The post is published, so its ${field ?? "slug"} cannot change: the old address would stop working. Leave it as it is, or ask a person to unpublish the post in the dashboard first.`,
      );
    case "unknown_category":
      return fail(
        "category_id does not match any category (see list_blog_categories).",
      );
    case "unknown_author":
      return fail(
        "author_id does not match any active author (see list_blog_authors).",
      );
    case "changed":
      return fail(
        `The ${what} changed while this was being saved. Read it again and retry.`,
      );
    case "timeout":
      return fail(
        `No answer in time: the ${what} may or may not have been saved. Read it before retrying.`,
      );
    default:
      return fail("Could not save. Try again, or ask a person to look.");
  }
}

/** The input of the module from what the tool received: only the keys sent, `author_id` as `author_ref`. */
function moduleInput(args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (value === undefined) continue;
    out[key === "author_id" ? "author_ref" : key] = value;
  }
  return out;
}

/**
 * The blog: read everything, write drafts and edits. Nothing here publishes —
 * `status` and `published_at` are not inputs anywhere — so a person always
 * reviews and publishes from /dashboard/blog. Images cannot be uploaded through
 * MCP; they are added from the post's page in the dashboard.
 *
 * Every write goes through the blog's server module (`app/lib/blog/`) with the
 * channel `mcp`: the same rules as the dashboard, a line in the blog's log
 * with the connection's OAuth client, and a copy in the post's history.
 */
export function registerBlogTools(server: ToolServer): void {
  defineTool(
    server,
    "list_blog_categories",
    {
      title: "List Blog Categories",
      description:
        "List the blog categories (id, English and Spanish name and slug). Use the id as category_id when creating or updating a post.",
    },
    async () => {
      const { data, error } = await db()
        .from("blog_categories")
        .select("id, name, name_es, slug, slug_es")
        .order("name");
      if (error) return fail("Could not read the categories.");
      return json(data ?? []);
    },
  );

  defineTool(
    server,
    "create_blog_category",
    {
      title: "Create Blog Category",
      description:
        "Create a blog category. Requires the blog:write scope. Slugs are lowercase-with-hyphens and unique.",
      annotations: { destructiveHint: false },
      needsWrite: true,
      inputSchema: {
        name: z.string().trim().min(1).max(BLOG_LIMITS.categoryName),
        name_es: z.string().trim().min(1).max(BLOG_LIMITS.categoryName),
        slug: slugSchema(BLOG_LIMITS.categorySlug),
        slug_es: slugSchema(BLOG_LIMITS.categorySlug),
      },
    },
    async (input, auth) => {
      const reply = await createCategoryCore(assistant(auth), input);
      if (!reply.ok) return refusal(reply, "category");
      return text(`Category created. id: ${reply.id}`);
    },
  );

  defineTool(
    server,
    "update_blog_category",
    {
      title: "Update Blog Category",
      description:
        "Change a blog category's name, Spanish name or slugs. Send only what changes. Requires the blog:write scope.",
      needsWrite: true,
      inputSchema: {
        id: z.string().uuid(),
        name: z.string().trim().min(1).max(BLOG_LIMITS.categoryName).optional(),
        name_es: z
          .string()
          .trim()
          .min(1)
          .max(BLOG_LIMITS.categoryName)
          .optional(),
        slug: slugSchema(BLOG_LIMITS.categorySlug).optional(),
        slug_es: slugSchema(BLOG_LIMITS.categorySlug).optional(),
      },
    },
    async ({ id, ...changes }, auth) => {
      const reply = await updateCategoryCore(
        assistant(auth),
        id,
        moduleInput(changes),
      );
      if (!reply.ok) return refusal(reply, "category");
      return text("Category updated.");
    },
  );

  defineTool(
    server,
    "list_blog_authors",
    {
      title: "List Blog Authors",
      description:
        "List the active blog authors (the public byline of a post): id, name, slug and role in English and Spanish. Use the id as author_id when creating or updating a post. An author is a real person who reviews the article, not the account that writes it.",
    },
    async (_input, auth) => {
      const reply = await listAuthorsCore(assistant(auth), {
        activeOnly: true,
      });
      if (!reply.ok) {
        return reply.error === "forbidden"
          ? refusal(reply, "post")
          : fail("Could not read the authors.");
      }
      return json(
        reply.authors.map(({ id, name, slug, role_en, role_es }) => ({
          id,
          name,
          slug,
          role_en,
          role_es,
        })),
      );
    },
  );

  defineTool(
    server,
    "list_blog_posts",
    {
      title: "List Blog Posts",
      description:
        "List blog posts, newest edit first: id, titles, slugs, status, category, published and updated dates. Filter by status (draft, published or all) and by a word in the title. Use get_blog_post for the full text.",
      inputSchema: {
        status: z.enum(["draft", "published", "all"]).default("all"),
        q: z.string().max(80).optional().describe("A word in either title."),
        ...pagingShape,
      },
    },
    async ({ status, q, limit, offset }) => {
      let query = db()
        .from("blog_posts")
        .select(
          "id, title, title_es, slug, slug_es, status, published_at, updated_at, category_id, blog_categories(name, name_es)",
        );
      if (status !== "all") query = query.eq("status", status);
      const term = q ? searchTerm(q) : "";
      if (term)
        query = query.or(`title.ilike.*${term}*,title_es.ilike.*${term}*`);
      const [from, to] = rangeOf(limit, offset);
      const { data, error } = await query
        .order("updated_at", { ascending: false })
        .range(from, to);
      if (error) return fail("Could not read the posts.");
      return json(
        ((data ?? []) as unknown as Record<string, unknown>[]).map((p) => {
          const { blog_categories, ...rest } = p;
          return { ...rest, category: blog_categories };
        }),
      );
    },
  );

  defineTool(
    server,
    "get_blog_post",
    {
      title: "Get Blog Post",
      description:
        "Read one blog post completely — both languages, the body, the SEO fields, the cover's alternative texts and the byline (author_id) — by id or by slug (English or Spanish).",
      inputSchema: {
        id: z.string().uuid().optional(),
        slug: slugSchema(BLOG_LIMITS.slug).optional(),
      },
    },
    async ({ id, slug }) => {
      if (!id && !slug) return fail("Give an id or a slug.");
      let query = db().from("blog_posts").select(POST_COLUMNS);
      query = id
        ? query.eq("id", id)
        : query.or(`slug.eq.${slug},slug_es.eq.${slug}`);
      const { data, error } = await query.limit(1);
      if (error) return fail("Could not read the post.");
      const post = ((data ?? []) as Record<string, unknown>[])[0];
      if (!post) return fail("No post matches.");
      // The byline is `author_id` in these tools (the column is `author_ref`;
      // the table's own `author_id` is the account, never shown here).
      const { author_ref, ...rest } = post;
      return json({ ...rest, author_id: author_ref ?? null });
    },
  );

  defineTool(
    server,
    "create_blog_draft",
    {
      title: "Create Blog Draft",
      description:
        "Create a blog post as a DRAFT (never published) in English and Spanish. Requires the blog:write scope. category_id must be an existing category; author_id (optional) an active author from list_blog_authors. Send a request_id (8-120 letters, digits, '.', '_', ':' or '-') to make a retry safe: a second call with the same request_id returns the draft the first one created and writes nothing. Returns the id and the dashboard URL where a person reviews, uploads the cover image (images cannot be uploaded through this tool; cover_image_url and seo_og_image_url only accept an already-hosted https image) and publishes. Slugs are lowercase-with-hyphens and unique.",
      annotations: { destructiveHint: false },
      needsWrite: true,
      inputSchema: {
        ...postFields,
        seo_og_image_url: postFields.seo_og_image_url.optional(),
        cover_image_url: postFields.cover_image_url.optional(),
        cover_alt: postFields.cover_alt.optional(),
        cover_alt_es: postFields.cover_alt_es.optional(),
        author_id: authorIdField.optional(),
        request_id: z
          .string()
          .regex(REQUEST_ID_PATTERN)
          .optional()
          .describe(
            "An idempotency key of your own for this draft: the same key always returns the same draft.",
          ),
      },
    },
    async (input, auth) => {
      const reply = await createPostCore(assistant(auth), moduleInput(input));
      if (!reply.ok) return refusal(reply, "post");
      const { id } = reply.post;
      return text(
        reply.post.replayed
          ? `Draft already created by an earlier call with this request_id; nothing new was written. id: ${id}\nReview: ${siteUrl}/dashboard/blog/${id}`
          : `Draft created (not published). id: ${id}\nReview: ${siteUrl}/dashboard/blog/${id}`,
      );
    },
  );

  defineTool(
    server,
    "update_blog_post",
    {
      title: "Update Blog Post",
      description:
        "Change fields of an existing post (draft or published). Send only what changes. It never publishes, unpublishes or changes the publication date: that stays a manual step in the dashboard. The slug of a PUBLISHED post cannot change (the old address would stop working); a Spanish slug can be added to a published post that has none. author_id sets the byline (an active author from list_blog_authors), or null to remove it. Every change is kept in the post's history. Requires the blog:write scope.",
      needsWrite: true,
      inputSchema: {
        id: z.string().uuid(),
        ...(Object.fromEntries(
          Object.entries(postFields).map(([k, v]) => [k, v.optional()]),
        ) as {
          [K in keyof typeof postFields]: z.ZodOptional<(typeof postFields)[K]>;
        }),
        author_id: authorIdField.nullable().optional(),
      },
    },
    async ({ id, ...changes }, auth) => {
      const reply = await updatePostCore(
        assistant(auth),
        id,
        moduleInput(changes),
      );
      if (!reply.ok) return refusal(reply, "post");
      return text(`Post updated. Review: ${siteUrl}/dashboard/blog/${id}`);
    },
  );

  defineTool(
    server,
    "list_blog_drafts",
    {
      title: "List Blog Drafts",
      description:
        "List the 20 most recent blog drafts. Requires the blog:write scope: drafts are unpublished work. For more, use list_blog_posts with status=draft.",
      needsWrite: true,
    },
    async () => {
      const { data, error } = await db()
        .from("blog_posts")
        .select("id, title, slug, created_at")
        .eq("status", "draft")
        .order("created_at", { ascending: false })
        .limit(20);
      if (error) return fail("Could not read the drafts.");
      return json(data ?? []);
    },
  );
}
