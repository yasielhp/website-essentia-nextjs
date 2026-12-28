import { z } from "zod";
import {
  asBlogCall,
  BLOG_EDITOR_ROLES,
  codeOf,
  FOREIGN_KEY_VIOLATION,
  UNIQUE_VIOLATION,
  type BlogCall,
  type BlogCaller,
  type BlogOutcome,
} from "./door";
import { refreshBlog } from "./refresh";
import {
  assistantPostPatchSchema,
  draftCreateSchema,
  firstField,
  panelPostCreateSchema,
  panelPostPatchSchema,
  POST_WRITABLE_COLUMNS,
  type BlogReply,
  type PostColumn,
  type PostStatus,
} from "./schema";

/**
 * Writing a post (`blog_posts`): creating one, editing one, deleting one.
 * SERVER ONLY, and THE ONLY MODULE THAT WRITES THE TABLE: the panel's Server
 * Actions (`app/actions/blog.ts`) and the assistants' tools
 * (`app/api/[transport]/tools/blog.ts`) are thin doors onto these three
 * functions, and every call goes through `asBlogCall` (who may ask, the
 * deadline, the log line). The history of the post is not written here: the
 * database's trigger keeps a copy of every change, from any path.
 *
 * The rules, the same for every path:
 *
 *  - WHAT may be written is a strict schema (`schema.ts`). An assistant's
 *    schemas have no `status` and no `published_at`: nothing it sends can
 *    publish, unpublish or date a post. The panel's carry the status the
 *    editor chose, as the editor always could.
 *  - A slug is unique across both languages and both columns.
 *  - A slug a published post leaves behind is kept in `blog_slug_redirects`,
 *    pointing at the post: the old address sends the reader to the current
 *    one (the public page looks there when it finds no post), and no other
 *    post may take it. A slug the post takes back drops its redirect. A draft
 *    renamed leaves nothing: it never had a public address.
 *  - The category must exist and the byline (`author_ref`) must be an author
 *    who is switched on, whenever either changes.
 *  - An edit writes only what changed, conditioned on the status it read, so
 *    a post published meanwhile by somebody else is never renamed: that is
 *    `changed`, and the screen reads again.
 *  - An assistant's draft may carry a `request_id`: a retry with the same key
 *    answers with the post the first call made, and writes nothing.
 */

const POST_STATE = [
  "id",
  "status",
  "published_at",
  "updated_at",
  "request_id",
  ...POST_WRITABLE_COLUMNS,
].join(", ");

type PostRow = {
  id: string;
  status: PostStatus;
  published_at: string | null;
  updated_at: string;
  request_id: string | null;
} & Record<PostColumn, unknown>;

/** What a write answers: where the post now lives. */
export type PostSaved = {
  id: string;
  slug: string;
  slug_es: string | null;
  status: PostStatus;
  /** A creation answered with the post an earlier call with the same request id made. */
  replayed: boolean;
};

export type PostReply = BlogReply<{ post: PostSaved }>;

type Opts = { deadlineMs?: number };

const saved = (row: PostRow, replayed = false): PostSaved => ({
  id: row.id,
  slug: String(row.slug),
  slug_es: (row.slug_es as string | null) ?? null,
  status: row.status,
  replayed,
});

const unwrap = (reply: BlogReply<{ value: PostSaved }>): PostReply =>
  reply.ok ? { ok: true, post: reply.value } : reply;

/** The slug of `slugs` another post already uses, in either column, or once had. */
async function slugClash(
  call: BlogCall,
  slugs: string[],
  exceptId?: string,
): Promise<string | null> {
  const wanted = [...new Set(slugs)];
  if (wanted.length === 0) return null;
  let moved = call.db
    .from("blog_slug_redirects")
    .select("old_slug, post_id")
    .in("old_slug", wanted)
    .limit(5);
  if (exceptId) moved = moved.neq("post_id", exceptId);
  const retired = ((await call.rows("check the old slugs", moved)) ??
    []) as Array<{ old_slug: string }>;
  if (retired[0]) return retired[0].old_slug;
  for (const column of ["slug", "slug_es"] as const) {
    let query = call.db
      .from("blog_posts")
      .select("id, slug, slug_es")
      .in(column, wanted)
      .limit(5);
    if (exceptId) query = query.neq("id", exceptId);
    const rows = ((await call.rows(`check the ${column}`, query)) ??
      []) as Array<{ slug: string; slug_es: string | null }>;
    for (const row of rows) {
      const hit = wanted.find((s) => s === row.slug || s === row.slug_es);
      if (hit) return hit;
    }
  }
  return null;
}

type Slugs = { slug: string; slug_es: string | null };

/**
 * The slugs a published post leaves behind become redirects to it; one it
 * takes back stops being one. Written after the rename landed: a redirect
 * that could not be written leaves the post renamed and the call `failed`.
 */
async function keepOldSlugs(
  call: BlogCall,
  postId: string,
  before: Slugs,
  after: Slugs,
): Promise<void> {
  const current = [after.slug, after.slug_es].filter(
    (s): s is string => typeof s === "string",
  );
  const left = [before.slug, before.slug_es].filter(
    (s): s is string => typeof s === "string" && !current.includes(s),
  );
  if (left.length === 0) return;
  await call.run(
    "drop the redirects taken back",
    call.db
      .from("blog_slug_redirects")
      .delete()
      .eq("post_id", postId)
      .in("old_slug", current),
  );
  await call.rows(
    "keep the old slugs",
    call.db
      .from("blog_slug_redirects")
      .insert(left.map((old_slug) => ({ old_slug, post_id: postId })))
      .select("old_slug"),
  );
}

async function categoryExists(call: BlogCall, id: string): Promise<boolean> {
  const row = await call.rows(
    "read the category",
    call.db.from("blog_categories").select("id").eq("id", id).maybeSingle(),
  );
  return Boolean(row);
}

/** Whether the byline is an author who exists and is switched on. */
async function authorUsable(call: BlogCall, id: string): Promise<boolean> {
  const row = (await call.rows(
    "read the author",
    call.db
      .from("blog_authors")
      .select("id, active")
      .eq("id", id)
      .maybeSingle(),
  )) as { active?: boolean } | null;
  return row?.active === true;
}

async function postByRequestId(
  call: BlogCall,
  requestId: string,
): Promise<PostRow | null> {
  return (await call.rows(
    "read the post of the request",
    call.db
      .from("blog_posts")
      .select(POST_STATE)
      .eq("request_id", requestId)
      .maybeSingle(),
  )) as PostRow | null;
}

/** Only the keys that were sent, the way they are stored. */
function definedColumns(values: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(values).filter(
      ([key, value]) =>
        value !== undefined &&
        (POST_WRITABLE_COLUMNS as readonly string[]).includes(key),
    ),
  ) as Partial<Record<PostColumn, unknown>>;
}

/**
 * A new post. From the panel, with the status the editor chose (published
 * now, or a draft); from an assistant, always a draft, with both languages,
 * owned by the account that connected it (`author_id`).
 */
export async function createPostCore(
  caller: BlogCaller,
  input: unknown,
  { deadlineMs }: Opts = {},
): Promise<PostReply> {
  const run = await asBlogCall<PostSaved>(
    caller,
    {
      roles: BLOG_EDITOR_ROLES,
      action: "create_post",
      target: "post",
      deadlineMs,
    },
    async (call): Promise<BlogOutcome<PostSaved>> => {
      const fromPanel = call.actor.channel === "panel";
      const parsed = fromPanel
        ? panelPostCreateSchema.safeParse(input)
        : draftCreateSchema.safeParse(input);
      if (!parsed.success) {
        return { ok: false, error: "invalid", field: firstField(parsed.error) };
      }
      const data = parsed.data as Record<string, unknown> & {
        slug: string;
        slug_es?: string | null;
        category_id?: string | null;
        author_ref?: string | null;
        cover_image_url?: string | null;
        seo_og_image_url?: string | null;
        status?: PostStatus;
        request_id?: string;
      };
      const requestId = data.request_id ?? null;

      if (requestId) {
        const earlier = await postByRequestId(call, requestId);
        if (earlier) {
          return {
            ok: true,
            value: saved(earlier, true),
            targetId: earlier.id,
            requestId,
            detail: { replayed: true, slugs: [String(earlier.slug)] },
          };
        }
      }

      const slugs = [data.slug, data.slug_es].filter(
        (s): s is string => typeof s === "string" && s.length > 0,
      );
      const clash = await slugClash(call, slugs);
      if (clash) {
        return {
          ok: false,
          error: "slug_taken",
          field: clash === data.slug ? "slug" : "slug_es",
          requestId,
        };
      }
      if (data.category_id && !(await categoryExists(call, data.category_id))) {
        return {
          ok: false,
          error: "unknown_category",
          field: "category_id",
          requestId,
        };
      }
      if (data.author_ref && !(await authorUsable(call, data.author_ref))) {
        return {
          ok: false,
          error: "unknown_author",
          field: "author_ref",
          requestId,
        };
      }

      const status: PostStatus = fromPanel ? (data.status ?? "draft") : "draft";
      const columns = definedColumns(data);
      const row: Record<string, unknown> = {
        ...columns,
        status,
        published_at: status === "published" ? new Date().toISOString() : null,
      };
      if (!fromPanel) {
        // The assistant's draft: the cover doubles as the sharing image unless
        // one was given, and it belongs to the person who connected it.
        row.seo_og_image_url =
          data.seo_og_image_url ?? data.cover_image_url ?? null;
        row.author_id = call.actor.userId;
        if (requestId) row.request_id = requestId;
      }

      call.wrote = true;
      const answer = (await call.run(
        "create the post",
        call.signed(
          call.db
            .from("blog_posts")
            .insert(row)
            .select("id, slug, slug_es, status")
            .single(),
        ),
      )) as { data: unknown; error: unknown };
      if (answer.error) {
        call.wrote = false;
        const code = codeOf(answer.error);
        if (code === UNIQUE_VIOLATION) {
          // Two calls with one request id raced: the other one made it.
          const earlier = requestId
            ? await postByRequestId(call, requestId)
            : null;
          if (earlier) {
            return {
              ok: true,
              value: saved(earlier, true),
              targetId: earlier.id,
              requestId,
              detail: { replayed: true, slugs: [String(earlier.slug)] },
            };
          }
          return { ok: false, error: "slug_taken", field: "slug", requestId };
        }
        if (code === FOREIGN_KEY_VIOLATION) {
          return { ok: false, error: "changed", requestId };
        }
        call.fail("create the post", answer.error);
      }
      const made = answer.data as PostRow;
      refreshBlog({
        slug: made.slug as string,
        slug_es: made.slug_es as string,
      });
      return {
        ok: true,
        value: saved(made),
        targetId: made.id,
        requestId,
        detail: {
          fields: Object.keys(columns),
          slugs,
          to_status: status,
        },
      };
    },
  );
  return unwrap(run.reply);
}

const same = (a: unknown, b: unknown) => (a ?? null) === (b ?? null);

/**
 * An edit of a post: only what changed is written. From the panel it may
 * also publish (a draft becomes published now) or unpublish (it goes back to
 * a draft and loses its date), as the editor always could; from an assistant
 * it never touches the status.
 */
export async function updatePostCore(
  caller: BlogCaller,
  postId: unknown,
  input: unknown,
  { deadlineMs }: Opts = {},
): Promise<PostReply> {
  const run = await asBlogCall<PostSaved>(
    caller,
    {
      roles: BLOG_EDITOR_ROLES,
      action: "update_post",
      target: "post",
      targetId: typeof postId === "string" ? postId : null,
      deadlineMs,
    },
    async (call): Promise<BlogOutcome<PostSaved>> => {
      const id = z.uuid().safeParse(postId);
      if (!id.success) return { ok: false, error: "invalid", field: "id" };
      const parsed =
        call.actor.channel === "panel"
          ? panelPostPatchSchema.safeParse(input)
          : assistantPostPatchSchema.safeParse(input);
      if (!parsed.success) {
        return { ok: false, error: "invalid", field: firstField(parsed.error) };
      }
      const sent = parsed.data as Record<string, unknown> & {
        status?: PostStatus;
      };
      if (Object.keys(sent).length === 0) {
        return { ok: false, error: "nothing_to_change" };
      }

      const current = (await call.rows(
        "read the post",
        call.db
          .from("blog_posts")
          .select(POST_STATE)
          .eq("id", id.data)
          .maybeSingle(),
      )) as PostRow | null;
      if (!current) return { ok: false, error: "not_found" };

      const patch: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(definedColumns(sent))) {
        if (!same(value, current[key as PostColumn])) patch[key] = value;
      }

      const published = current.status === "published";
      const newSlugs = (["slug", "slug_es"] as const)
        .map((key) => patch[key])
        .filter((s): s is string => typeof s === "string" && s.length > 0);
      const clash = await slugClash(call, newSlugs, id.data);
      if (clash) {
        return {
          ok: false,
          error: "slug_taken",
          field: clash === patch.slug ? "slug" : "slug_es",
        };
      }
      if (
        typeof patch.category_id === "string" &&
        !(await categoryExists(call, patch.category_id))
      ) {
        return { ok: false, error: "unknown_category", field: "category_id" };
      }
      if (
        typeof patch.author_ref === "string" &&
        !(await authorUsable(call, patch.author_ref))
      ) {
        return { ok: false, error: "unknown_author", field: "author_ref" };
      }

      const fields = Object.keys(patch);
      const moving =
        sent.status !== undefined && sent.status !== current.status;
      if (moving) {
        patch.status = sent.status;
        patch.published_at =
          sent.status === "published" ? new Date().toISOString() : null;
      }
      const before = {
        slug: String(current.slug),
        slug_es: (current.slug_es as string | null) ?? null,
      };
      if (Object.keys(patch).length === 0) {
        // Nothing differs from what is stored: nothing to write.
        return {
          ok: true,
          value: saved(current),
          targetId: current.id,
          detail: { fields: [] },
        };
      }

      patch.updated_at = new Date().toISOString();
      call.wrote = true;
      const answer = (await call.run(
        "save the post",
        call.signed(
          call.db
            .from("blog_posts")
            .update(patch)
            .eq("id", id.data)
            // The status it was judged on: a post published meanwhile is not
            // renamed behind its back.
            .eq("status", current.status)
            .select("id, slug, slug_es, status"),
        ),
      )) as { data: unknown; error: unknown };
      if (answer.error) {
        call.wrote = false;
        const code = codeOf(answer.error);
        if (code === UNIQUE_VIOLATION) {
          return {
            ok: false,
            error: "slug_taken",
            field:
              "slug_es" in patch && !("slug" in patch) ? "slug_es" : "slug",
          };
        }
        if (code === FOREIGN_KEY_VIOLATION)
          return { ok: false, error: "changed" };
        call.fail("save the post", answer.error);
      }
      const rows = (answer.data ?? []) as PostRow[];
      if (rows.length === 0) {
        call.wrote = false;
        return { ok: false, error: "changed" };
      }
      const after = rows[0]!;
      if (published) {
        await keepOldSlugs(call, id.data, before, {
          slug: after.slug as string,
          slug_es: (after.slug_es as string | null) ?? null,
        });
      }
      refreshBlog(before, {
        slug: after.slug as string,
        slug_es: after.slug_es as string | null,
      });
      return {
        ok: true,
        value: saved(after),
        targetId: after.id,
        detail: {
          fields: moving ? [...fields, "status"] : fields,
          slugs: [...new Set([before.slug, String(after.slug)])],
          ...(moving
            ? { from_status: current.status, to_status: sent.status }
            : {}),
        },
      };
    },
  );
  return unwrap(run.reply);
}

/**
 * Deletes a post, from the panel only (no assistant's tool deletes). Its
 * history stays: the trigger keeps a copy of the row as it was.
 */
export async function deletePostCore(
  caller: BlogCaller,
  postId: unknown,
  { deadlineMs }: Opts = {},
): Promise<BlogReply> {
  const run = await asBlogCall<null>(
    caller,
    {
      roles: BLOG_EDITOR_ROLES,
      action: "delete_post",
      target: "post",
      targetId: typeof postId === "string" ? postId : null,
      deadlineMs,
    },
    async (call): Promise<BlogOutcome<null>> => {
      if (call.actor.channel !== "panel") {
        return { ok: false, error: "invalid" };
      }
      const id = z.uuid().safeParse(postId);
      if (!id.success) return { ok: false, error: "invalid", field: "id" };
      const current = (await call.rows(
        "read the post",
        call.db
          .from("blog_posts")
          .select("id, slug, slug_es, status")
          .eq("id", id.data)
          .maybeSingle(),
      )) as {
        id: string;
        slug: string;
        slug_es: string | null;
        status: string;
      } | null;
      if (!current) return { ok: false, error: "not_found" };

      call.wrote = true;
      const gone = (await call.rows(
        "delete the post",
        call.signed(
          call.db.from("blog_posts").delete().eq("id", id.data).select("id"),
        ),
      )) as unknown[] | null;
      if ((gone ?? []).length === 0) {
        call.wrote = false;
        return { ok: false, error: "not_found" };
      }
      refreshBlog(current);
      return {
        ok: true,
        value: null,
        targetId: current.id,
        detail: { slugs: [current.slug], from_status: current.status },
      };
    },
  );
  return run.reply.ok ? { ok: true } : run.reply;
}
