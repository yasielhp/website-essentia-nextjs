import { z } from "zod";
import {
  asBlogCall,
  BLOG_ADMIN_ROLES,
  BLOG_EDITOR_ROLES,
  codeOf,
  UNIQUE_VIOLATION,
  type BlogCall,
  type BlogCaller,
  type BlogOutcome,
} from "./door";
import {
  authorPatchSchema,
  authorSchema,
  firstField,
  type AuthorRow,
  type AuthorSummary,
  type BlogReply,
} from "./schema";

/**
 * The bylines («firmas», `blog_authors`): the real person a post is signed
 * by, with what makes it verifiable. SERVER ONLY, and THE ONLY MODULE THAT
 * WRITES THE TABLE (`posts.ts` only reads whether a byline is switched on).
 *
 *  - The list for the post editor and the assistants' tool (`listAuthorsCore`:
 *    who is on it and her role) is for the team that writes the blog.
 *  - The full rows and every write are ADMINISTRATORS' only.
 *  - Nothing deletes an author: she is switched off, and a post that carried
 *    her name keeps pointing at her (the foreign key is RESTRICT). A post may
 *    only be GIVEN an author who is switched on (`posts.ts`).
 *  - A linked account (`profile_id`) must exist.
 */

type Opts = { deadlineMs?: number };

const SUMMARY = "id, name, slug, role_en, role_es, active";
const FULL = `${SUMMARY}, bio_en, bio_es, credentials, photo_url, same_as, profile_id, updated_at`;

/** The bylines, by name; `activeOnly` for what a post may be given. */
export async function listAuthorsCore(
  caller: BlogCaller,
  { activeOnly = false, deadlineMs }: Opts & { activeOnly?: boolean } = {},
): Promise<BlogReply<{ authors: AuthorSummary[] }>> {
  const run = await asBlogCall<AuthorSummary[]>(
    caller,
    {
      roles: BLOG_EDITOR_ROLES,
      action: "list_authors",
      target: "author",
      audit: false,
      deadlineMs,
    },
    async (call) => {
      let query = call.db.from("blog_authors").select(SUMMARY);
      if (activeOnly) query = query.eq("active", true);
      const rows = (await call.rows(
        "read the authors",
        query.order("name", { ascending: true }).limit(200),
      )) as AuthorSummary[] | null;
      return { ok: true, value: rows ?? [] };
    },
  );
  return run.reply.ok ? { ok: true, authors: run.reply.value } : run.reply;
}

/** Every field of every byline, for the administrators' screen. */
export async function listAuthorsFullCore(
  caller: BlogCaller,
  { deadlineMs }: Opts = {},
): Promise<BlogReply<{ authors: AuthorRow[] }>> {
  const run = await asBlogCall<AuthorRow[]>(
    caller,
    {
      roles: BLOG_ADMIN_ROLES,
      action: "list_authors",
      target: "author",
      audit: false,
      deadlineMs,
    },
    async (call) => {
      const rows = (await call.rows(
        "read the authors",
        call.db
          .from("blog_authors")
          .select(FULL)
          .order("name", { ascending: true })
          .limit(200),
      )) as AuthorRow[] | null;
      return {
        ok: true,
        value: (rows ?? []).map((row) => ({
          ...row,
          same_as: Array.isArray(row.same_as) ? row.same_as : [],
        })),
      };
    },
  );
  return run.reply.ok ? { ok: true, authors: run.reply.value } : run.reply;
}

async function profileExists(call: BlogCall, id: string): Promise<boolean> {
  const row = await call.rows(
    "read the account",
    call.db.from("profiles").select("id").eq("id", id).maybeSingle(),
  );
  return Boolean(row);
}

async function slugTaken(
  call: BlogCall,
  slug: string,
  exceptId?: string,
): Promise<boolean> {
  let query = call.db
    .from("blog_authors")
    .select("id")
    .eq("slug", slug)
    .limit(1);
  if (exceptId) query = query.neq("id", exceptId);
  const rows = (await call.rows("check the slug", query)) as unknown[] | null;
  return (rows ?? []).length > 0;
}

export async function createAuthorCore(
  caller: BlogCaller,
  input: unknown,
  { deadlineMs }: Opts = {},
): Promise<BlogReply<{ id: string }>> {
  const run = await asBlogCall<string>(
    caller,
    {
      roles: BLOG_ADMIN_ROLES,
      action: "create_author",
      target: "author",
      deadlineMs,
    },
    async (call): Promise<BlogOutcome<string>> => {
      const parsed = authorSchema.safeParse(input);
      if (!parsed.success) {
        return { ok: false, error: "invalid", field: firstField(parsed.error) };
      }
      const data = parsed.data;
      if (await slugTaken(call, data.slug)) {
        return { ok: false, error: "slug_taken", field: "slug" };
      }
      if (data.profile_id && !(await profileExists(call, data.profile_id))) {
        return { ok: false, error: "unknown_profile", field: "profile_id" };
      }
      call.wrote = true;
      const answer = (await call.run(
        "create the author",
        call.db
          .from("blog_authors")
          .insert({
            ...data,
            created_by: call.actor.userId,
            updated_by: call.actor.userId,
          })
          .select("id")
          .single(),
      )) as { data: unknown; error: unknown };
      if (answer.error) {
        call.wrote = false;
        if (codeOf(answer.error) === UNIQUE_VIOLATION) {
          return { ok: false, error: "slug_taken", field: "slug" };
        }
        call.fail("create the author", answer.error);
      }
      const id = (answer.data as { id: string }).id;
      return {
        ok: true,
        value: id,
        targetId: id,
        detail: { fields: Object.keys(data) },
      };
    },
  );
  return run.reply.ok ? { ok: true, id: run.reply.value } : run.reply;
}

export async function updateAuthorCore(
  caller: BlogCaller,
  authorId: unknown,
  input: unknown,
  { deadlineMs }: Opts = {},
): Promise<BlogReply<{ id: string }>> {
  const run = await asBlogCall<string>(
    caller,
    {
      roles: BLOG_ADMIN_ROLES,
      action: "update_author",
      target: "author",
      targetId: typeof authorId === "string" ? authorId : null,
      deadlineMs,
    },
    async (call): Promise<BlogOutcome<string>> => {
      const id = z.uuid().safeParse(authorId);
      if (!id.success) return { ok: false, error: "invalid", field: "id" };
      const parsed = authorPatchSchema.safeParse(input);
      if (!parsed.success) {
        return { ok: false, error: "invalid", field: firstField(parsed.error) };
      }
      const patch = Object.fromEntries(
        Object.entries(parsed.data).filter(([, v]) => v !== undefined),
      ) as Partial<typeof parsed.data>;
      if (Object.keys(patch).length === 0) {
        return { ok: false, error: "nothing_to_change" };
      }
      if (patch.slug && (await slugTaken(call, patch.slug, id.data))) {
        return { ok: false, error: "slug_taken", field: "slug" };
      }
      if (patch.profile_id && !(await profileExists(call, patch.profile_id))) {
        return { ok: false, error: "unknown_profile", field: "profile_id" };
      }
      call.wrote = true;
      const answer = (await call.run(
        "save the author",
        call.db
          .from("blog_authors")
          .update({
            ...patch,
            updated_by: call.actor.userId,
            updated_at: new Date().toISOString(),
          })
          .eq("id", id.data)
          .select("id"),
      )) as { data: unknown; error: unknown };
      if (answer.error) {
        call.wrote = false;
        if (codeOf(answer.error) === UNIQUE_VIOLATION) {
          return { ok: false, error: "slug_taken", field: "slug" };
        }
        call.fail("save the author", answer.error);
      }
      if (((answer.data ?? []) as unknown[]).length === 0) {
        call.wrote = false;
        return { ok: false, error: "not_found" };
      }
      return {
        ok: true,
        value: id.data,
        targetId: id.data,
        detail: { fields: Object.keys(patch) },
      };
    },
  );
  return run.reply.ok ? { ok: true, id: run.reply.value } : run.reply;
}
