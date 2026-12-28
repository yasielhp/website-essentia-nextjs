import type { Database } from "@/lib/supabase-client";

/**
 * Where an address that finds no post should send the reader: the current
 * address, in the tree asked for, of the post that once had this slug
 * (`blog_slug_redirects`, kept by the server module when a published post is
 * renamed). Null when nobody had the slug, when that post is no longer
 * published, or when the database does not answer: the page then answers 404
 * as before. Reads only, with whichever client the page holds.
 */
export async function movedPostPath(
  db: Pick<Database, "from">,
  slug: string,
  locale: string,
): Promise<string | null> {
  const moved = await db
    .from("blog_slug_redirects")
    .select("post_id")
    .eq("old_slug", slug)
    .maybeSingle();
  const postId = (moved.data as { post_id?: string } | null)?.post_id;
  if (moved.error || !postId) return null;
  const found = await db
    .from("blog_posts")
    .select("slug, slug_es")
    .eq("id", postId)
    .eq("status", "published")
    .maybeSingle();
  const post = found.data as { slug: string; slug_es: string | null } | null;
  if (found.error || !post) return null;
  return locale === "es"
    ? `/es/blog/${post.slug_es ?? post.slug}`
    : `/blog/${post.slug}`;
}
