import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  mock,
  test,
} from "bun:test";
import {
  fakeBlogDb,
  type Answer,
  type Kind,
  type Tables,
} from "./fake-blog-db";
import type { BlogCaller } from "./door";

/**
 * The blog's server module run for real (the door, the posts, the categories,
 * the bylines, the automation and the log), with the session check, the
 * database and Next's cache replaced. What is under test: WHO may write (the
 * role, asked before anything is read), WHAT may be written (strict schemas,
 * no status from an assistant), the rules (unique slugs, the published slug
 * that does not change, the byline that must be switched on, the request id
 * that makes a retry safe), that every call that passed the role check leaves
 * ONE log line with no personal data, that every write carries who and how
 * for the history trigger, and that it always answers, never with the
 * database's words. Modules are put back afterwards: `mock.module` is
 * process-wide.
 */

const ADMIN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const STAFF = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CATEGORY = "c0000000-0000-4000-8000-000000000001";
const AUTHOR = "a0000000-0000-4000-8000-000000000001";
const OFF_AUTHOR = "a0000000-0000-4000-8000-000000000002";
const POST = "b0000000-0000-4000-8000-000000000001";
const DRAFT = "b0000000-0000-4000-8000-000000000002";
const PROFILE = "e0000000-0000-4000-8000-000000000001";

let role: string | null = "admin";
let userId = ADMIN;
let authHangs = false;
let asked: unknown[] = [];
let store: ReturnType<typeof fakeBlogDb>;
let answer: (
  table: string,
  kind: Kind,
) => Answer | undefined | Promise<Answer | undefined> = () => undefined;
let revalidated: string[] = [];

const real = {
  guard: { ...(await import("@/lib/auth-guard")) },
  admin: { ...(await import("@/lib/insforge-admin")) },
  cache: { ...(await import("next/cache")) },
};

let posts: typeof import("./posts");
let categories: typeof import("./categories");
let authors: typeof import("./authors");
let automation: typeof import("./automation");
let actions: typeof import("@/actions/blog");

beforeAll(async () => {
  mock.module("@/lib/auth-guard", () => ({
    ...real.guard,
    requireRole: async (token: unknown, allowed: string[]) => {
      asked.push(token);
      if (authHangs) await new Promise(() => {});
      if (!token || !role) {
        throw new real.guard.AuthError("Authentication required", 401);
      }
      if (!allowed.includes(role)) {
        throw new real.guard.AuthError("Insufficient permissions", 403);
      }
      return { userId, email: null, verifiedEmail: null, role };
    },
  }));
  mock.module("@/lib/insforge-admin", () => ({
    ...real.admin,
    getAdminClient: () => ({ database: store.db }),
  }));
  mock.module("next/cache", () => ({
    ...real.cache,
    revalidatePath: (path: string) => revalidated.push(path),
    revalidateTag: (tag: string) => revalidated.push(`tag:${tag}`),
  }));
  posts = await import("./posts");
  categories = await import("./categories");
  authors = await import("./authors");
  automation = await import("./automation");
  actions = await import("@/actions/blog");
});

afterAll(() => {
  mock.module("@/lib/auth-guard", () => real.guard);
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("next/cache", () => real.cache);
});

function seed(): Tables {
  return {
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
        active: true,
        same_as: [],
      },
      { id: OFF_AUTHOR, name: "Bea", slug: "bea", active: false, same_as: [] },
    ],
    blog_posts: [
      {
        id: POST,
        title: "Published",
        slug: "published-post",
        slug_es: "entrada-publicada",
        status: "published",
        published_at: "2026-12-01T10:00:00.000Z",
        updated_at: "2026-12-01T10:00:00.000Z",
        request_id: null,
        category_id: CATEGORY,
        author_ref: null,
      },
      {
        id: DRAFT,
        title: "A draft",
        slug: "a-draft",
        slug_es: null,
        status: "draft",
        published_at: null,
        updated_at: "2026-12-02T10:00:00.000Z",
        request_id: null,
        category_id: null,
        author_ref: null,
      },
    ],
    blog_audit_events: [],
    profiles: [{ id: PROFILE, role: "staff" }],
    app_settings: [],
  };
}

beforeEach(() => {
  role = "admin";
  userId = ADMIN;
  authHangs = false;
  asked = [];
  revalidated = [];
  answer = () => undefined;
  store = fakeBlogDb(seed(), { answer: (table, kind) => answer(table, kind) });
});

const panel: BlogCaller = { channel: "panel", accessToken: "token" };
const assistant = (as = "staff"): BlogCaller => ({
  channel: "mcp",
  userId: STAFF,
  role: as,
  clientId: "chatgpt-connector",
});

const audit = () => store.tables.blog_audit_events!;
/** The headers of the last write of a table (the log line is written after it). */
const lastWrite = (table: string) =>
  store.headers.filter((h) => h.table === table).at(-1);
const post = (id: string) => store.tables.blog_posts!.find((p) => p.id === id);

const draftInput = (over: Record<string, unknown> = {}) => ({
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
  seo_description: "What it is and who it is for.",
  seo_title_es: "Drenaje linfático",
  seo_description_es: "Qué es y para quién.",
  ...over,
});

describe("who may write", () => {
  test("a partner, a client and a session that does not check out are refused, before anything is read or logged", async () => {
    for (const who of ["partner", "member", null]) {
      role = who;
      const reply = await posts.createPostCore(panel, {
        title: "x",
        slug: "x",
        status: "draft",
      });
      expect(reply).toEqual({ ok: false, error: "forbidden" });
    }
    expect(store.log).toEqual([]);
    expect(audit()).toEqual([]);
  });

  test("an assistant whose token carries another role is refused the same way", async () => {
    const reply = await posts.createPostCore(
      assistant("partner"),
      draftInput(),
    );
    expect(reply).toEqual({ ok: false, error: "forbidden" });
    expect(store.log).toEqual([]);
  });

  test("staff write posts and categories; the bylines and the automation are the administrators'", async () => {
    role = "staff";
    userId = STAFF;
    expect(
      (
        await posts.createPostCore(panel, {
          title: "Staff",
          slug: "staff-post",
          status: "draft",
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await categories.createCategoryCore(panel, {
          name: "A",
          name_es: "A",
          slug: "a-cat",
          slug_es: "a-cat-es",
        })
      ).ok,
    ).toBe(true);
    expect((await authors.listAuthorsCore(panel)).ok).toBe(true);
    expect(await authors.listAuthorsFullCore(panel)).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(
      await authors.createAuthorCore(panel, {
        name: "X",
        slug: "x",
        role_en: null,
        role_es: null,
        bio_en: null,
        bio_es: null,
        credentials: null,
        photo_url: null,
        same_as: [],
        profile_id: null,
        active: true,
      }),
    ).toEqual({ ok: false, error: "forbidden" });
    expect(await automation.getBlogAutomationCore(panel)).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(await automation.saveBlogAutomationCore(panel, {})).toEqual({
      ok: false,
      error: "forbidden",
    });
  });
});

describe("a new post", () => {
  test("from the panel: what the form sent, the status chosen, signed for the history, logged and shown on the site", async () => {
    const reply = await posts.createPostCore(panel, {
      title: "  New post  ",
      slug: "new-post",
      excerpt: "",
      category_id: CATEGORY,
      author_ref: AUTHOR,
      cover_alt: "A bowl of fruit",
      status: "published",
    });
    expect(reply.ok).toBe(true);
    if (!reply.ok) return;
    const row = post(reply.post.id)!;
    expect(row).toMatchObject({
      title: "New post",
      slug: "new-post",
      excerpt: null,
      author_ref: AUTHOR,
      cover_alt: "A bowl of fruit",
      status: "published",
    });
    expect(typeof row.published_at).toBe("string");
    // The panel never sets the account column nor a request id.
    expect(row.author_id).toBeUndefined();
    expect(row.request_id).toBeUndefined();
    expect(lastWrite("blog_posts")).toEqual({
      table: "blog_posts",
      kind: "insert",
      headers: { "x-blog-actor": ADMIN, "x-blog-channel": "panel" },
    });
    expect(audit()).toHaveLength(1);
    expect(audit()[0]).toMatchObject({
      actor_id: ADMIN,
      actor_role: "admin",
      oauth_client_id: null,
      channel: "panel",
      action: "create_post",
      target_type: "post",
      target_id: reply.post.id,
      result: "ok",
      reason: null,
      detail: {
        slugs: ["new-post"],
        to_status: "published",
        fields: expect.arrayContaining(["title", "slug", "author_ref"]),
      },
    });
    expect(revalidated).toEqual(
      expect.arrayContaining(["/blog", "/es/blog", "/blog/new-post"]),
    );
  });

  test("from an assistant: always a draft, owned by the account that connected it, the cover as sharing image, its client in the log", async () => {
    const reply = await posts.createPostCore(
      assistant(),
      draftInput({
        cover_image_url: "https://cdn.example.org/a.webp",
        author_ref: AUTHOR,
      }),
    );
    expect(reply.ok).toBe(true);
    if (!reply.ok) return;
    expect(post(reply.post.id)).toMatchObject({
      status: "draft",
      published_at: null,
      author_id: STAFF,
      author_ref: AUTHOR,
      seo_og_image_url: "https://cdn.example.org/a.webp",
    });
    expect(lastWrite("blog_posts")!.headers).toEqual({
      "x-blog-actor": STAFF,
      "x-blog-channel": "mcp",
    });
    expect(audit()[0]).toMatchObject({
      channel: "mcp",
      actor_role: "staff",
      oauth_client_id: "chatgpt-connector",
      result: "ok",
    });
  });

  test("an assistant cannot send a status, a date or the account: the whole call is refused", async () => {
    for (const extra of [
      { status: "published" },
      { published_at: "2026-12-10T00:00:00Z" },
      { author_id: ADMIN },
    ]) {
      const reply = await posts.createPostCore(assistant(), draftInput(extra));
      expect(reply).toMatchObject({ ok: false, error: "invalid" });
    }
    expect(store.tables.blog_posts).toHaveLength(2);
    expect(audit().map((l) => [l.result, l.reason])).toEqual([
      ["refused", "invalid"],
      ["refused", "invalid"],
      ["refused", "invalid"],
    ]);
  });

  test("the same request id twice makes ONE draft: the retry is answered with the first", async () => {
    const first = await posts.createPostCore(
      assistant(),
      draftInput({ request_id: "chatgpt-2026-12-10-a" }),
    );
    const again = await posts.createPostCore(
      assistant(),
      draftInput({ request_id: "chatgpt-2026-12-10-a" }),
    );
    expect(first.ok && again.ok).toBe(true);
    if (!first.ok || !again.ok) return;
    expect(again.post).toEqual({ ...first.post, replayed: true });
    expect(store.tables.blog_posts).toHaveLength(3);
    expect(audit().at(-1)).toMatchObject({
      result: "ok",
      request_id: "chatgpt-2026-12-10-a",
      detail: { replayed: true },
    });
  });

  test("two calls with one request id that race: the loser is answered with the winner's draft", async () => {
    let raced = false;
    answer = (table, kind) => {
      if (table === "blog_posts" && kind === "insert" && !raced) {
        raced = true;
        store.tables.blog_posts!.push({
          id: "b0000000-0000-4000-8000-000000000099",
          slug: "the-winner",
          slug_es: null,
          status: "draft",
          request_id: "chatgpt-race-0001",
        });
        return { data: null, error: { message: "duplicate", code: "23505" } };
      }
      return undefined;
    };
    const reply = await posts.createPostCore(
      assistant(),
      draftInput({ request_id: "chatgpt-race-0001" }),
    );
    expect(reply).toMatchObject({
      ok: true,
      post: { id: "b0000000-0000-4000-8000-000000000099", replayed: true },
    });
  });

  test("a slug another post uses, in either language and either column, is refused and named", async () => {
    expect(
      await posts.createPostCore(
        assistant(),
        draftInput({ slug: "entrada-publicada" }),
      ),
    ).toEqual({ ok: false, error: "slug_taken", field: "slug" });
    expect(
      await posts.createPostCore(
        assistant(),
        draftInput({ slug_es: "a-draft" }),
      ),
    ).toEqual({ ok: false, error: "slug_taken", field: "slug_es" });
  });

  test("a category that does not exist and a byline that is switched off are refused", async () => {
    expect(
      await posts.createPostCore(
        assistant(),
        draftInput({ category_id: "c0000000-0000-4000-8000-000000000099" }),
      ),
    ).toEqual({ ok: false, error: "unknown_category", field: "category_id" });
    expect(
      await posts.createPostCore(
        assistant(),
        draftInput({ author_ref: OFF_AUTHOR }),
      ),
    ).toEqual({ ok: false, error: "unknown_author", field: "author_ref" });
  });

  test("an image that is not https, a slug with a trailing hyphen and an SEO title past 65 are refused, naming the field", async () => {
    expect(
      await posts.createPostCore(
        assistant(),
        draftInput({ cover_image_url: "javascript:alert(1)" }),
      ),
    ).toEqual({ ok: false, error: "invalid", field: "cover_image_url" });
    expect(
      await posts.createPostCore(panel, {
        title: "x",
        slug: "x-",
        status: "draft",
      }),
    ).toEqual({ ok: false, error: "invalid", field: "slug" });
    expect(
      await posts.createPostCore(
        assistant(),
        draftInput({ seo_title: "a".repeat(66) }),
      ),
    ).toEqual({ ok: false, error: "invalid", field: "seo_title" });
  });
});

describe("an edit", () => {
  test("only what changed is written, conditioned on the status read, signed, logged by field name", async () => {
    const reply = await posts.updatePostCore(panel, DRAFT, {
      title: "A draft",
      excerpt: "Now it has one",
      slug: "a-better-draft",
    });
    expect(reply).toMatchObject({ ok: true, post: { slug: "a-better-draft" } });
    const write = store.log.find(
      (q) =>
        q.table === "blog_posts" && q.chain.some((s) => s.name === "update"),
    )!;
    const patch = write.chain.find((s) => s.name === "update")!
      .args[0] as Record<string, unknown>;
    expect(Object.keys(patch).sort()).toEqual([
      "excerpt",
      "slug",
      "updated_at",
    ]);
    expect(
      write.chain.filter((s) => s.name === "eq").map((s) => s.args),
    ).toEqual([
      ["id", DRAFT],
      ["status", "draft"],
    ]);
    expect(audit()[0]).toMatchObject({
      action: "update_post",
      target_id: DRAFT,
      detail: { slugs: ["a-draft", "a-better-draft"] },
    });
    expect((audit()[0]!.detail as { fields: string[] }).fields.sort()).toEqual([
      "excerpt",
      "slug",
    ]);
    // No text of the post in the log.
    expect(JSON.stringify(audit())).not.toContain("Now it has one");
  });

  test("THE SLUG OF A PUBLISHED POST DOES NOT CHANGE, from the panel or from an assistant", async () => {
    for (const caller of [panel, assistant()]) {
      expect(
        await posts.updatePostCore(caller, POST, { slug: "renamed" }),
      ).toEqual({ ok: false, error: "slug_locked", field: "slug" });
      expect(
        await posts.updatePostCore(caller, POST, { slug_es: "renombrada" }),
      ).toEqual({ ok: false, error: "slug_locked", field: "slug_es" });
      expect(
        await posts.updatePostCore(caller, POST, { slug_es: null }),
      ).toMatchObject({ ok: false, error: "slug_locked" });
    }
    expect(post(POST)).toMatchObject({
      slug: "published-post",
      slug_es: "entrada-publicada",
    });
    expect(audit().every((l) => l.reason === "slug_locked")).toBe(true);
  });

  test("a published post with no Spanish slug may be given one, and the same slug sent again is no change", async () => {
    post(POST)!.slug_es = null;
    expect(
      await posts.updatePostCore(assistant(), POST, {
        slug: "published-post",
        slug_es: "nueva-entrada-es",
      }),
    ).toMatchObject({ ok: true });
    expect(post(POST)!.slug_es).toBe("nueva-entrada-es");
  });

  test("the panel publishes and unpublishes; publishing dates it, unpublishing undates it", async () => {
    await posts.updatePostCore(panel, DRAFT, { status: "published" });
    expect(post(DRAFT)!.status).toBe("published");
    expect(typeof post(DRAFT)!.published_at).toBe("string");
    expect(audit().at(-1)!.detail).toMatchObject({
      from_status: "draft",
      to_status: "published",
    });
    await posts.updatePostCore(panel, DRAFT, { status: "draft" });
    expect(post(DRAFT)).toMatchObject({ status: "draft", published_at: null });
  });

  test("an assistant cannot publish or unpublish: a status is refused", async () => {
    expect(
      await posts.updatePostCore(assistant(), DRAFT, { status: "published" }),
    ).toMatchObject({ ok: false, error: "invalid" });
    expect(post(DRAFT)!.status).toBe("draft");
  });

  test("nothing to change, and nothing that differs, write nothing", async () => {
    expect(await posts.updatePostCore(assistant(), DRAFT, {})).toEqual({
      ok: false,
      error: "nothing_to_change",
    });
    expect(
      await posts.updatePostCore(assistant(), DRAFT, { title: "A draft" }),
    ).toMatchObject({ ok: true });
    expect(
      store.log.some((q) => q.chain.some((s) => s.name === "update")),
    ).toBe(false);
  });

  test("a post published meanwhile by somebody else is not renamed: the conditional write matches nothing and it is `changed`", async () => {
    answer = (table, kind) =>
      table === "blog_posts" && kind === "update"
        ? { data: [], error: null }
        : undefined;
    expect(
      await posts.updatePostCore(panel, DRAFT, { slug: "renamed-draft" }),
    ).toEqual({ ok: false, error: "changed" });
  });

  test("a post that is not there, and an id that is not one", async () => {
    expect(
      await posts.updatePostCore(
        panel,
        "b0000000-0000-4000-8000-000000000077",
        { title: "x" },
      ),
    ).toEqual({ ok: false, error: "not_found" });
    expect(await posts.updatePostCore(panel, "nope", { title: "x" })).toEqual({
      ok: false,
      error: "invalid",
      field: "id",
    });
  });

  test("a byline is given only if it is switched on, and can be taken away", async () => {
    expect(
      await posts.updatePostCore(panel, DRAFT, { author_ref: OFF_AUTHOR }),
    ).toEqual({ ok: false, error: "unknown_author", field: "author_ref" });
    await posts.updatePostCore(panel, DRAFT, { author_ref: AUTHOR });
    expect(post(DRAFT)!.author_ref).toBe(AUTHOR);
    await posts.updatePostCore(assistant(), DRAFT, { author_ref: null });
    expect(post(DRAFT)!.author_ref).toBeNull();
  });
});

describe("a deletion", () => {
  test("from the panel: gone, signed, logged; an assistant's call is refused", async () => {
    expect(await posts.deletePostCore(assistant(), DRAFT)).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(await posts.deletePostCore(panel, DRAFT)).toEqual({ ok: true });
    expect(post(DRAFT)).toBeUndefined();
    expect(lastWrite("blog_posts")).toMatchObject({
      kind: "delete",
      headers: { "x-blog-channel": "panel" },
    });
    expect(audit().at(-1)).toMatchObject({
      action: "delete_post",
      result: "ok",
    });
  });
});

describe("it always answers, and never with the database's words", () => {
  test("a database error is `failed`, logged as such, its text kept out of the answer and the log line", async () => {
    const error = spyOn(console, "error").mockImplementation(() => {});
    answer = (table, kind) =>
      table === "blog_posts" && kind === "insert"
        ? {
            data: null,
            error: {
              message: 'relation "blog_posts" violates SECRET_DETAIL',
              code: "XX000",
            },
          }
        : undefined;
    const reply = await posts.createPostCore(panel, {
      title: "x",
      slug: "x-y",
      status: "draft",
    });
    error.mockRestore();
    expect(reply).toEqual({ ok: false, error: "failed" });
    expect(JSON.stringify(reply)).not.toContain("SECRET_DETAIL");
    expect(audit().at(-1)).toMatchObject({
      result: "failed",
      reason: "failed",
    });
    expect(JSON.stringify(audit())).not.toContain("SECRET_DETAIL");
  });

  test("a database that never answers is `timeout`, within the limit, and the log says so", async () => {
    const error = spyOn(console, "error").mockImplementation(() => {});
    answer = (table) =>
      table === "blog_posts" ? new Promise<Answer>(() => {}) : undefined;
    const started = Date.now();
    const reply = await posts.updatePostCore(
      panel,
      DRAFT,
      { title: "x" },
      { deadlineMs: 50 },
    );
    error.mockRestore();
    expect(reply).toEqual({ ok: false, error: "timeout" });
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(audit().at(-1)).toMatchObject({
      result: "timeout",
      reason: "timeout",
    });
  });

  test("a session check that never answers is `timeout`, and nothing is read or logged", async () => {
    const error = spyOn(console, "error").mockImplementation(() => {});
    authHangs = true;
    const reply = await posts.createPostCore(
      panel,
      { title: "x", slug: "x", status: "draft" },
      { deadlineMs: 50 },
    );
    error.mockRestore();
    expect(reply).toEqual({ ok: false, error: "timeout" });
    expect(store.log).toEqual([]);
  });

  test("a log line that cannot be written does not undo the write", async () => {
    const error = spyOn(console, "error").mockImplementation(() => {});
    answer = (table) =>
      table === "blog_audit_events"
        ? { data: null, error: { message: "no" } }
        : undefined;
    const reply = await posts.createPostCore(panel, {
      title: "Kept",
      slug: "kept",
      status: "draft",
    });
    error.mockRestore();
    expect(reply.ok).toBe(true);
    expect(store.tables.blog_posts!.some((p) => p.slug === "kept")).toBe(true);
  });
});

describe("categories", () => {
  test("created and edited by the team, slugs unique across both columns, logged", async () => {
    const made = await categories.createCategoryCore(panel, {
      name: "Facials",
      name_es: "Faciales",
      slug: "facials",
      slug_es: "faciales",
    });
    expect(made.ok).toBe(true);
    expect(
      await categories.createCategoryCore(assistant(), {
        name: "Other",
        name_es: "Otra",
        slug: "longevidad",
        slug_es: "otra",
      }),
    ).toEqual({ ok: false, error: "slug_taken", field: "slug" });
    if (!made.ok) return;
    expect(
      await categories.updateCategoryCore(assistant(), made.id, {
        name: "Facial therapies",
      }),
    ).toEqual({ ok: true, id: made.id });
    expect(audit().map((l) => [l.channel, l.action, l.result])).toEqual([
      ["panel", "create_category", "ok"],
      ["mcp", "create_category", "refused"],
      ["mcp", "update_category", "ok"],
    ]);
  });

  test("deleting one its posts point at leaves them without a category; a refusal of the database is `in_use`", async () => {
    expect(await categories.deleteCategoryCore(panel, CATEGORY)).toEqual({
      ok: true,
    });
    expect(post(POST)!.category_id).toBeNull();
    expect(lastWrite("blog_categories")).toMatchObject({
      table: "blog_categories",
      kind: "delete",
      headers: { "x-blog-channel": "panel" },
    });
    store = fakeBlogDb(seed(), {
      answer: (table, kind) =>
        table === "blog_categories" && kind === "delete"
          ? { data: null, error: { message: "fk", code: "23503" } }
          : undefined,
    });
    expect(await categories.deleteCategoryCore(panel, CATEGORY)).toEqual({
      ok: false,
      error: "in_use",
    });
    expect(await categories.deleteCategoryCore(assistant(), CATEGORY)).toEqual({
      ok: false,
      error: "invalid",
    });
  });
});

describe("the bylines", () => {
  const author = (over: Record<string, unknown> = {}) => ({
    name: "Dra. Carla Ruiz",
    slug: "dra-carla-ruiz",
    role_en: "Physiotherapist",
    role_es: "Fisioterapeuta",
    bio_en: null,
    bio_es: null,
    credentials: "Colegiada 1234",
    photo_url: "https://cdn.example.org/carla.jpg",
    same_as: ["https://www.linkedin.com/in/carla"],
    profile_id: PROFILE,
    active: true,
    ...over,
  });

  test("an administrator creates and edits one; the slug is hers alone; a linked account must exist", async () => {
    const made = await authors.createAuthorCore(panel, author());
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    expect(
      store.tables.blog_authors!.find((a) => a.id === made.id),
    ).toMatchObject({
      name: "Dra. Carla Ruiz",
      created_by: ADMIN,
      updated_by: ADMIN,
    });
    expect(await authors.createAuthorCore(panel, author())).toEqual({
      ok: false,
      error: "slug_taken",
      field: "slug",
    });
    expect(
      await authors.createAuthorCore(
        panel,
        author({
          slug: "other",
          profile_id: "e0000000-0000-4000-8000-000000000099",
        }),
      ),
    ).toEqual({ ok: false, error: "unknown_profile", field: "profile_id" });
    expect(
      await authors.updateAuthorCore(panel, made.id, { active: false }),
    ).toEqual({
      ok: true,
      id: made.id,
    });
    // The log names the fields, never her name, her biography or her links.
    expect(JSON.stringify(audit())).not.toContain("Carla");
    expect(JSON.stringify(audit())).not.toContain("linkedin");
  });

  test("links are https, at most 10 and not repeated; a photo is https", async () => {
    for (const bad of [
      { same_as: ["http://example.org"] },
      { same_as: Array.from({ length: 11 }, (_, i) => `https://x.org/${i}`) },
      { same_as: ["https://x.org", "https://x.org"] },
      { photo_url: "data:image/png;base64,AAAA" },
    ]) {
      expect(
        await authors.createAuthorCore(panel, author({ slug: "z", ...bad })),
      ).toMatchObject({
        ok: false,
        error: "invalid",
      });
    }
  });

  test("the editor's list is every byline or only those switched on, summary fields only", async () => {
    role = "staff";
    const all = await authors.listAuthorsCore(panel);
    const on = await authors.listAuthorsCore(panel, { activeOnly: true });
    expect(all.ok && all.authors.map((a) => a.slug)).toEqual([
      "bea",
      "dra-ana",
    ]);
    expect(on.ok && on.authors.map((a) => a.slug)).toEqual(["dra-ana"]);
    // A read is not logged.
    expect(audit()).toEqual([]);
  });
});

describe("the automation setting", () => {
  test("never saved: the proposed values, said to be so", async () => {
    expect(await automation.getBlogAutomationCore(panel)).toEqual({
      ok: true,
      stored: false,
      setting: {
        enabled: false,
        requireApproval: true,
        maxPerDay: 1,
        maxPerMonth: 16,
        maxImagesPerMonth: 40,
        imageBudgetCentsPerMonth: 1000,
      },
    });
  });

  test("saved by an administrator, read back, logged without values", async () => {
    const value = {
      enabled: true,
      requireApproval: true,
      maxPerDay: 2,
      maxPerMonth: 20,
      maxImagesPerMonth: 50,
      imageBudgetCentsPerMonth: 1500,
    };
    expect(await automation.saveBlogAutomationCore(panel, value)).toEqual({
      ok: true,
      stored: true,
      setting: value,
    });
    expect(store.tables.app_settings).toEqual([
      expect.objectContaining({
        key: "blog_automation",
        value,
        updated_by: ADMIN,
      }),
    ]);
    expect(await automation.getBlogAutomationCore(panel)).toMatchObject({
      ok: true,
      stored: true,
      setting: value,
    });
    expect(audit().at(-1)).toMatchObject({
      action: "save_automation",
      target_type: "settings",
      result: "ok",
      detail: { to_status: "enabled" },
    });
    const effective = await automation.readBlogAutomationEffective();
    expect(effective).toEqual({ setting: value, source: "stored" });
  });

  test("a day above the month, a fraction, a negative and an unknown key are refused", async () => {
    const base = {
      enabled: false,
      requireApproval: true,
      maxPerDay: 1,
      maxPerMonth: 16,
      maxImagesPerMonth: 40,
      imageBudgetCentsPerMonth: 1000,
    };
    for (const bad of [
      { ...base, maxPerDay: 17 },
      { ...base, maxPerMonth: 1.5 },
      { ...base, maxImagesPerMonth: -1 },
      { ...base, extra: true },
    ]) {
      expect(await automation.saveBlogAutomationCore(panel, bad)).toMatchObject(
        {
          ok: false,
          error: "invalid",
        },
      );
    }
    expect(store.tables.app_settings).toEqual([]);
  });

  test("a stored value the schema refuses is `unreadable` for the card, and SWITCHED OFF for whoever must obey it", async () => {
    store.tables.app_settings!.push({
      key: "blog_automation",
      value: { enabled: true, maxPerDay: "lots" },
    });
    expect(await automation.getBlogAutomationCore(panel)).toEqual({
      ok: false,
      error: "unreadable",
    });
    expect(await automation.readBlogAutomationEffective()).toMatchObject({
      setting: { enabled: false },
      source: "unreadable",
    });
  });
});

describe("the Server Actions are doors with the channel decided on the server", () => {
  test("each hands the module the session's token as the panel's call", async () => {
    role = "staff";
    userId = STAFF;
    const reply = await actions.createBlogPost("browser-token", {
      title: "From the action",
      slug: "from-the-action",
      status: "draft",
    });
    expect(reply.ok).toBe(true);
    expect(asked).toEqual(["browser-token"]);
    expect(audit()[0]).toMatchObject({ channel: "panel", actor_id: STAFF });
  });
});
