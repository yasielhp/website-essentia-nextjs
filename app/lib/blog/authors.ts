import { asBlogCall, BLOG_EDITOR_ROLES, type BlogCaller } from "./door";
import type { AuthorSummary, BlogReply } from "./schema";

/**
 * The bylines (`blog_authors`): the real person a post is signed by. SERVER
 * ONLY, and READ ONLY: the panel's screen for them was taken out on 2026-12-25
 * (nobody used it, the table was empty), so nothing writes the table. What is
 * left is the list the assistants' tool reads (`list_blog_authors`) and the
 * check of `posts.ts` that a byline given to a post is switched on. The table
 * and `blog_posts.author_ref` stay in the database.
 */

type Opts = { deadlineMs?: number };

const SUMMARY = "id, name, slug, role_en, role_es, active";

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
