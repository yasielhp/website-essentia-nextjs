import { revalidateBlogPaths } from "@/lib/blog-revalidate";

/**
 * Tells the public site that the blog changed: the listings, the post's own
 * pages in both trees and the sitemaps' cached list. SERVER ONLY.
 *
 * It never throws: a cache that cannot be dropped (outside a request, or a
 * hiccup of Next's cache) does not undo a write that landed; the page catches
 * up when its hour of ISR passes. Called by the server module after a write
 * that landed or may have, never by the browser (the old public action
 * `revalidateBlog`, which anybody signed in could call in a loop, is gone).
 */
export function refreshBlog(
  ...posts: Array<{ slug?: string | null; slug_es?: string | null } | null>
): void {
  try {
    const known = posts.filter(
      (post): post is { slug?: string | null; slug_es?: string | null } =>
        Boolean(post?.slug),
    );
    if (known.length === 0) {
      revalidateBlogPaths();
      return;
    }
    for (const post of known) {
      revalidateBlogPaths(post.slug ?? undefined, post.slug_es ?? undefined);
    }
  } catch {
    // The write stands; the site catches up within its hour.
  }
}
