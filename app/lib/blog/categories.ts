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
  categoryCreateSchema,
  categoryPatchSchema,
  firstField,
  type BlogReply,
} from "./schema";

/**
 * Writing a blog category (`blog_categories`): create, edit and, from the
 * panel only, delete. SERVER ONLY, and THE ONLY MODULE THAT WRITES THE TABLE
 * (the panel's actions and the assistants' tools are thin doors onto it).
 * Admin and staff, as the blog has always been theirs. A slug is unique across
 * both columns. A category a post points at is deleted only if the database
 * lets it (its foreign key decides: posts lose their category, or the delete
 * is refused as `in_use`); the history trigger keeps a copy of every post the
 * deletion changed.
 */

type Opts = { deadlineMs?: number };

export type CategoryReply = BlogReply<{ id: string }>;

const unwrap = (reply: BlogReply<{ value: string }>): CategoryReply =>
  reply.ok ? { ok: true, id: reply.value } : reply;

/** The slug of `slugs` another category already uses, in either column. */
async function slugClash(
  call: BlogCall,
  slugs: string[],
  exceptId?: string,
): Promise<string | null> {
  const wanted = [...new Set(slugs)];
  if (wanted.length === 0) return null;
  for (const column of ["slug", "slug_es"] as const) {
    let query = call.db
      .from("blog_categories")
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

export async function createCategoryCore(
  caller: BlogCaller,
  input: unknown,
  { deadlineMs }: Opts = {},
): Promise<CategoryReply> {
  const run = await asBlogCall<string>(
    caller,
    {
      roles: BLOG_EDITOR_ROLES,
      action: "create_category",
      target: "category",
      deadlineMs,
    },
    async (call): Promise<BlogOutcome<string>> => {
      const parsed = categoryCreateSchema.safeParse(input);
      if (!parsed.success) {
        return { ok: false, error: "invalid", field: firstField(parsed.error) };
      }
      const data = parsed.data;
      const clash = await slugClash(call, [data.slug, data.slug_es]);
      if (clash) {
        return {
          ok: false,
          error: "slug_taken",
          field: clash === data.slug ? "slug" : "slug_es",
        };
      }
      call.wrote = true;
      const answer = (await call.run(
        "create the category",
        call.db.from("blog_categories").insert(data).select("id").single(),
      )) as { data: unknown; error: unknown };
      if (answer.error) {
        call.wrote = false;
        if (codeOf(answer.error) === UNIQUE_VIOLATION) {
          return { ok: false, error: "slug_taken", field: "slug" };
        }
        call.fail("create the category", answer.error);
      }
      const id = (answer.data as { id: string }).id;
      refreshBlog();
      return {
        ok: true,
        value: id,
        targetId: id,
        detail: {
          fields: Object.keys(data),
          slugs: [data.slug, data.slug_es],
        },
      };
    },
  );
  return unwrap(run.reply);
}

export async function updateCategoryCore(
  caller: BlogCaller,
  categoryId: unknown,
  input: unknown,
  { deadlineMs }: Opts = {},
): Promise<CategoryReply> {
  const run = await asBlogCall<string>(
    caller,
    {
      roles: BLOG_EDITOR_ROLES,
      action: "update_category",
      target: "category",
      targetId: typeof categoryId === "string" ? categoryId : null,
      deadlineMs,
    },
    async (call): Promise<BlogOutcome<string>> => {
      const id = z.uuid().safeParse(categoryId);
      if (!id.success) return { ok: false, error: "invalid", field: "id" };
      const parsed = categoryPatchSchema.safeParse(input);
      if (!parsed.success) {
        return { ok: false, error: "invalid", field: firstField(parsed.error) };
      }
      const patch = Object.fromEntries(
        Object.entries(parsed.data).filter(([, v]) => v !== undefined),
      ) as Partial<typeof parsed.data>;
      if (Object.keys(patch).length === 0) {
        return { ok: false, error: "nothing_to_change" };
      }
      const slugs = [patch.slug, patch.slug_es].filter(
        (s): s is string => typeof s === "string",
      );
      const clash = await slugClash(call, slugs, id.data);
      if (clash) {
        return {
          ok: false,
          error: "slug_taken",
          field: clash === patch.slug ? "slug" : "slug_es",
        };
      }
      call.wrote = true;
      const answer = (await call.run(
        "save the category",
        call.db
          .from("blog_categories")
          .update(patch)
          .eq("id", id.data)
          .select("id"),
      )) as { data: unknown; error: unknown };
      if (answer.error) {
        call.wrote = false;
        if (codeOf(answer.error) === UNIQUE_VIOLATION) {
          return { ok: false, error: "slug_taken", field: "slug" };
        }
        call.fail("save the category", answer.error);
      }
      if (((answer.data ?? []) as unknown[]).length === 0) {
        call.wrote = false;
        return { ok: false, error: "not_found" };
      }
      refreshBlog();
      return {
        ok: true,
        value: id.data,
        targetId: id.data,
        detail: { fields: Object.keys(patch), slugs },
      };
    },
  );
  return unwrap(run.reply);
}

/** Deletes a category, from the panel only (no assistant's tool deletes). */
export async function deleteCategoryCore(
  caller: BlogCaller,
  categoryId: unknown,
  { deadlineMs }: Opts = {},
): Promise<BlogReply> {
  const run = await asBlogCall<string>(
    caller,
    {
      roles: BLOG_EDITOR_ROLES,
      action: "delete_category",
      target: "category",
      targetId: typeof categoryId === "string" ? categoryId : null,
      deadlineMs,
    },
    async (call): Promise<BlogOutcome<string>> => {
      if (call.actor.channel !== "panel")
        return { ok: false, error: "invalid" };
      const id = z.uuid().safeParse(categoryId);
      if (!id.success) return { ok: false, error: "invalid", field: "id" };
      call.wrote = true;
      const answer = (await call.run(
        "delete the category",
        // Signed: posts that lose their category are rewritten by the
        // database, and the history trigger records who caused it.
        call.signed(
          call.db
            .from("blog_categories")
            .delete()
            .eq("id", id.data)
            .select("id"),
        ),
      )) as { data: unknown; error: unknown };
      if (answer.error) {
        call.wrote = false;
        if (codeOf(answer.error) === FOREIGN_KEY_VIOLATION) {
          return { ok: false, error: "in_use" };
        }
        call.fail("delete the category", answer.error);
      }
      if (((answer.data ?? []) as unknown[]).length === 0) {
        call.wrote = false;
        return { ok: false, error: "not_found" };
      }
      refreshBlog();
      return { ok: true, value: id.data, targetId: id.data };
    },
  );
  return run.reply.ok ? { ok: true } : run.reply;
}
