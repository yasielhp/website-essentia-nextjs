import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";
import { z } from "zod";
import { fakeBlogDb, type Answer, type Kind } from "@/lib/blog/fake-blog-db";
import { TOOL_ACCESS } from "@/lib/mcp/access";
import type { ToolResult, ToolServer } from "@/lib/mcp/tool";

/**
 * The blog's MCP tools run for real through the role gate (`defineTool`) over
 * the blog's server module and an in-memory database. What is under test:
 * that every write goes through the module with the channel `mcp` and the
 * connection's OAuth client (a log line, a signed write), that the inputs the
 * tools always had still work, that `create_blog_draft` takes an idempotency
 * key and a byline, that `update_blog_post` refuses to change the slug of a
 * published post, and that a refusal is a sentence, never the database's text.
 * Modules are put back afterwards.
 */

const STAFF = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CATEGORY = "c0000000-0000-4000-8000-000000000001";
const AUTHOR = "a0000000-0000-4000-8000-000000000001";
const OFF_AUTHOR = "a0000000-0000-4000-8000-000000000002";
const POST = "b0000000-0000-4000-8000-000000000001";

const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
  cache: { ...(await import("next/cache")) },
};

let store: ReturnType<typeof fakeBlogDb>;
let answer: (table: string, kind: Kind) => Answer | undefined = () => undefined;

type Registered = {
  config: { description: string; inputSchema: z.ZodRawShape };
  run: (args: unknown, extra: unknown) => Promise<ToolResult>;
};
const tools = new Map<string, Registered>();

beforeAll(async () => {
  mock.module("@/lib/insforge-admin", () => ({
    ...real.admin,
    getAdminClient: () => ({ database: store.db }),
  }));
  mock.module("next/cache", () => ({
    ...real.cache,
    revalidatePath: () => {},
    revalidateTag: () => {},
  }));
  const { registerBlogTools } = await import("./blog");
  const server: ToolServer = {
    registerTool(name, config, callback) {
      tools.set(name, {
        config: config as Registered["config"],
        run: async (args, extra) =>
          (await (callback as (a: unknown, e: unknown) => Promise<ToolResult>)(
            args,
            extra,
          )) as ToolResult,
      });
    },
  };
  registerBlogTools(server);
});

afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("next/cache", () => real.cache);
});

beforeEach(() => {
  answer = () => undefined;
  store = fakeBlogDb(
    {
      blog_categories: [
        {
          id: CATEGORY,
          name: "Longevity",
          name_es: "Longevidad",
          slug: "longevity",
          slug_es: "longevidad",
        },
      ],
      blog_authors: [
        {
          id: AUTHOR,
          name: "Dra. Ana",
          slug: "dra-ana",
          role_en: "Physio",
          role_es: "Fisio",
          active: true,
          bio_en: "Private bio",
          profile_id: STAFF,
        },
        {
          id: OFF_AUTHOR,
          name: "Bea",
          slug: "bea",
          role_en: null,
          role_es: null,
          active: false,
        },
      ],
      blog_posts: [
        {
          id: POST,
          title: "Published",
          title_es: "Publicada",
          slug: "published-post",
          slug_es: "entrada-publicada",
          status: "published",
          published_at: "2026-12-01T10:00:00.000Z",
          updated_at: "2026-12-01T10:00:00.000Z",
          request_id: null,
          category_id: CATEGORY,
          author_id: STAFF,
          author_ref: AUTHOR,
          cover_alt: null,
          cover_alt_es: null,
        },
      ],
      blog_audit_events: [],
    },
    { answer: (table, kind) => answer(table, kind) },
  );
});

const as = (role: string, scopes = ["mcp:read", "blog:write"]) => ({
  authInfo: {
    scopes,
    clientId: "chatgpt-connector",
    extra: { userId: STAFF, role },
  },
});

const run = (name: string, args: unknown, extra: unknown = as("staff")) =>
  tools.get(name)!.run(args, extra);
const say = (result: ToolResult) => result.content[0]!.text;

const draft = (over: Record<string, unknown> = {}) => ({
  title: "Lymphatic drainage, explained",
  title_es: "El drenaje linfático, explicado",
  slug: "lymphatic-drainage-explained",
  slug_es: "drenaje-linfatico-explicado",
  excerpt: "What it is.",
  excerpt_es: "Qué es.",
  content: "# Body",
  content_es: "# Cuerpo",
  category_id: CATEGORY,
  seo_title: "Lymphatic drainage",
  seo_description: "What it is.",
  seo_title_es: "Drenaje linfático",
  seo_description_es: "Qué es.",
  ...over,
});

describe("the tools", () => {
  test("are the blog's nine, each with its roles, the new byline list among them", () => {
    expect([...tools.keys()].sort()).toEqual([
      "create_blog_category",
      "create_blog_draft",
      "get_blog_post",
      "list_blog_authors",
      "list_blog_categories",
      "list_blog_drafts",
      "list_blog_posts",
      "update_blog_category",
      "update_blog_post",
    ]);
    for (const name of tools.keys()) {
      expect(TOOL_ACCESS[name as keyof typeof TOOL_ACCESS]).toEqual([
        "admin",
        "staff",
      ]);
    }
  });

  test("the draft tool takes a byline, the alternative texts and an idempotency key; no tool takes a status or a date", () => {
    const create = Object.keys(
      tools.get("create_blog_draft")!.config.inputSchema,
    );
    expect(create).toEqual(
      expect.arrayContaining([
        "author_id",
        "cover_alt",
        "cover_alt_es",
        "request_id",
      ]),
    );
    for (const name of ["create_blog_draft", "update_blog_post"]) {
      const keys = Object.keys(tools.get(name)!.config.inputSchema);
      expect(keys).not.toContain("status");
      expect(keys).not.toContain("published_at");
    }
    expect(tools.get("update_blog_post")!.config.description).toContain(
      "the old address then redirects permanently",
    );
  });
});

describe("create_blog_draft", () => {
  test("makes a draft through the module: the byline as author_ref, the account as author_id, a log line with the connection's client", async () => {
    const result = await run(
      "create_blog_draft",
      draft({ author_id: AUTHOR, cover_alt: "Hands" }),
    );
    expect(result.isError).toBeUndefined();
    expect(say(result)).toMatch(/^Draft created \(not published\)\. id: /);
    const made = store.tables.blog_posts!.find(
      (p) => p.slug === "lymphatic-drainage-explained",
    )!;
    expect(made).toMatchObject({
      status: "draft",
      author_ref: AUTHOR,
      author_id: STAFF,
      cover_alt: "Hands",
    });
    expect(store.tables.blog_audit_events).toEqual([
      expect.objectContaining({
        channel: "mcp",
        oauth_client_id: "chatgpt-connector",
        actor_id: STAFF,
        action: "create_post",
        result: "ok",
      }),
    ]);
    expect(
      store.headers.find((h) => h.table === "blog_posts")!.headers,
    ).toEqual({ "x-blog-actor": STAFF, "x-blog-channel": "mcp" });
  });

  test("a retry with the same request_id writes nothing new and says so", async () => {
    const first = await run(
      "create_blog_draft",
      draft({ request_id: "gpt-weekly-batch-01" }),
    );
    const again = await run(
      "create_blog_draft",
      draft({ request_id: "gpt-weekly-batch-01" }),
    );
    const id = say(first).match(/id: (\S+)/)![1];
    expect(say(again)).toContain("nothing new was written");
    expect(say(again)).toContain(`id: ${id}`);
    expect(store.tables.blog_posts).toHaveLength(2);
  });

  test("a switched-off byline, a slug in use and an unknown category are refused in words", async () => {
    expect(
      say(await run("create_blog_draft", draft({ author_id: OFF_AUTHOR }))),
    ).toContain("list_blog_authors");
    expect(
      say(await run("create_blog_draft", draft({ slug: "entrada-publicada" }))),
    ).toContain("already used");
    expect(
      say(
        await run(
          "create_blog_draft",
          draft({ category_id: "c0000000-0000-4000-8000-000000000099" }),
        ),
      ),
    ).toContain("list_blog_categories");
  });

  test("without the write scope, or for a partner, nothing is written", async () => {
    const noScope = await run(
      "create_blog_draft",
      draft(),
      as("staff", ["mcp:read"]),
    );
    expect(noScope.isError).toBe(true);
    expect(say(noScope)).toContain("cannot write");
    const partner = await run("create_blog_draft", draft(), as("partner"));
    expect(say(partner)).toContain("Forbidden");
    expect(store.tables.blog_posts).toHaveLength(1);
    expect(store.tables.blog_audit_events).toEqual([]);
  });

  test("a database error is a plain sentence, never its own words", async () => {
    const error = spyOn(console, "error").mockImplementation(() => {});
    answer = (table, kind) =>
      table === "blog_posts" && kind === "insert"
        ? {
            data: null,
            error: { message: "column SECRET does not exist", code: "42703" },
          }
        : undefined;
    const result = await run("create_blog_draft", draft());
    error.mockRestore();
    expect(result.isError).toBe(true);
    expect(say(result)).not.toContain("SECRET");
  });
});

describe("update_blog_post", () => {
  test("renames a published post, keeping its old slug as a redirect to it", async () => {
    const result = await run("update_blog_post", { id: POST, slug: "renamed" });
    expect(result.isError).toBeUndefined();
    expect(store.tables.blog_posts![0]!.slug).toBe("renamed");
    expect(store.tables.blog_slug_redirects).toEqual([
      expect.objectContaining({ old_slug: "published-post", post_id: POST }),
    ]);
    expect(store.tables.blog_audit_events![0]).toMatchObject({
      action: "update_post",
      result: "ok",
      detail: { fields: ["slug"], slugs: ["published-post", "renamed"] },
    });
  });

  test("changes other fields of a published post, and takes the byline away with author_id null", async () => {
    const result = await run("update_blog_post", {
      id: POST,
      title: "Published, edited",
      author_id: null,
    });
    expect(say(result)).toMatch(/^Post updated\./);
    expect(store.tables.blog_posts![0]).toMatchObject({
      title: "Published, edited",
      author_ref: null,
      status: "published",
    });
  });

  test("nothing to change is said as such", async () => {
    expect(say(await run("update_blog_post", { id: POST }))).toContain(
      "Nothing to change",
    );
  });
});

describe("the readers", () => {
  test("get_blog_post shows the byline as author_id, never the account", async () => {
    const result = await run("get_blog_post", { id: POST });
    const post = JSON.parse(say(result));
    expect(post.author_id).toBe(AUTHOR);
    expect(post).not.toHaveProperty("author_ref");
    expect(JSON.stringify(post)).not.toContain(STAFF);
  });

  test("list_blog_authors lists the bylines that are switched on, with no biography or linked account", async () => {
    const result = await run("list_blog_authors", {});
    expect(JSON.parse(say(result))).toEqual([
      {
        id: AUTHOR,
        name: "Dra. Ana",
        slug: "dra-ana",
        role_en: "Physio",
        role_es: "Fisio",
      },
    ]);
  });
});

describe("categories", () => {
  test("created and edited through the module, logged with the assistant's channel", async () => {
    const made = await run("create_blog_category", {
      name: "Facials",
      name_es: "Faciales",
      slug: "facials",
      slug_es: "faciales",
    });
    const id = say(made).match(/id: (\S+)/)![1];
    expect(
      say(await run("update_blog_category", { id, name: "Facial care" })),
    ).toBe("Category updated.");
    expect(
      store.tables.blog_audit_events!.map((l) => [
        l.channel,
        l.action,
        l.result,
      ]),
    ).toEqual([
      ["mcp", "create_category", "ok"],
      ["mcp", "update_category", "ok"],
    ]);
  });
});
