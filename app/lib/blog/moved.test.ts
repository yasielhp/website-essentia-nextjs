import { beforeEach, describe, expect, test } from "bun:test";
import { fakeBlogDb, type FakeBlogDb } from "./fake-blog-db";
import { movedPostPath } from "./moved";

/**
 * Where an address that no longer finds a post should send the reader: the
 * post's current address, in the tree asked for, read through the public key
 * (a redirect's row, then the post it names, published only).
 */
const POST = "b0000000-0000-4000-8000-000000000001";
const DRAFT = "b0000000-0000-4000-8000-000000000002";

let store: FakeBlogDb;
let failing = false;

beforeEach(() => {
  failing = false;
  store = fakeBlogDb(
    {
      blog_posts: [
        {
          id: POST,
          slug: "renamed",
          slug_es: "renombrada",
          status: "published",
        },
        { id: DRAFT, slug: "hidden", slug_es: null, status: "draft" },
      ],
      blog_slug_redirects: [
        { old_slug: "published-post", post_id: POST },
        { old_slug: "entrada-publicada", post_id: POST },
        { old_slug: "once-public", post_id: DRAFT },
      ],
    },
    {
      answer: () =>
        failing
          ? { data: null, error: { message: "connection refused" } }
          : undefined,
    },
  );
});

const db = () => store.db as unknown as Parameters<typeof movedPostPath>[0];

describe("movedPostPath", () => {
  test("an old English slug goes to the post's English address; an old Spanish one to the Spanish tree", async () => {
    expect(await movedPostPath(db(), "published-post", "en")).toBe(
      "/blog/renamed",
    );
    expect(await movedPostPath(db(), "entrada-publicada", "es")).toBe(
      "/es/blog/renombrada",
    );
  });

  test("the tree asked for decides, whichever language the old slug was", async () => {
    expect(await movedPostPath(db(), "published-post", "es")).toBe(
      "/es/blog/renombrada",
    );
    expect(await movedPostPath(db(), "entrada-publicada", "en")).toBe(
      "/blog/renamed",
    );
  });

  test("a post with no Spanish slug is served at its English slug in the Spanish tree", async () => {
    store.tables.blog_posts![0]!.slug_es = null;
    expect(await movedPostPath(db(), "entrada-publicada", "es")).toBe(
      "/es/blog/renamed",
    );
  });

  test("nothing for a slug nobody had, for a post that is no longer published, or when the database fails", async () => {
    expect(await movedPostPath(db(), "never-was", "en")).toBeNull();
    expect(await movedPostPath(db(), "once-public", "en")).toBeNull();
    failing = true;
    expect(await movedPostPath(db(), "published-post", "en")).toBeNull();
  });
});
