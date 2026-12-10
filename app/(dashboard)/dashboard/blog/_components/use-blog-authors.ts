"use client";

import { useEffect, useState } from "react";
import { listBlogAuthors } from "@/actions/blog";
import { getAccessToken } from "@/lib/client-session";
import type { AuthorSummary } from "@/lib/blog/schema";

/**
 * The bylines for the post editor, read once through the server (the table
 * `blog_authors` has no policy: the browser cannot read it, and should not).
 * `failed` when they could not be read: the editor then keeps the post's own
 * byline and says so, instead of offering an empty list that would clear it.
 */
export function useBlogAuthors(): {
  authors: AuthorSummary[];
  loading: boolean;
  failed: boolean;
} {
  const [authors, setAuthors] = useState<AuthorSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    listBlogAuthors(getAccessToken()).then(
      (reply) => {
        if (cancelled) return;
        if (reply.ok) setAuthors(reply.authors);
        else setFailed(true);
        setLoading(false);
      },
      () => {
        if (cancelled) return;
        setFailed(true);
        setLoading(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  return { authors, loading, failed };
}
