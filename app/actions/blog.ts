"use server";

import {
  createCategoryCore,
  deleteCategoryCore,
  updateCategoryCore,
  type CategoryReply,
} from "@/lib/blog/categories";
import {
  createPostCore,
  deletePostCore,
  updatePostCore,
  type PostReply,
} from "@/lib/blog/posts";
import type { BlogReply } from "@/lib/blog/schema";

/**
 * The dashboard's blog, as Server Actions: thin doors onto the blog's server
 * module (`app/lib/blog/`), which asks who is calling BEFORE anything else
 * (admin and staff), validates with strict schemas, answers within its
 * deadline, writes with the service key and leaves a line in the blog's log.
 * The panel no longer writes `blog_posts` or `blog_categories` from the
 * browser.
 *
 * Every door hands the module the session's token and what the browser sent,
 * as it came: the channel is `panel`, decided here, never by the browser.
 * Async functions only: a `"use server"` module may export nothing else (and
 * never re-exports a type), and the build does not check it.
 */

const panel = (accessToken: string | null) =>
  ({ channel: "panel", accessToken }) as const;

export async function createBlogPost(
  accessToken: string | null,
  input: unknown,
): Promise<PostReply> {
  return createPostCore(panel(accessToken), input);
}

export async function updateBlogPost(
  accessToken: string | null,
  postId: string,
  input: unknown,
): Promise<PostReply> {
  return updatePostCore(panel(accessToken), postId, input);
}

export async function deleteBlogPost(
  accessToken: string | null,
  postId: string,
): Promise<BlogReply> {
  return deletePostCore(panel(accessToken), postId);
}

export async function createBlogCategory(
  accessToken: string | null,
  input: unknown,
): Promise<CategoryReply> {
  return createCategoryCore(panel(accessToken), input);
}

export async function updateBlogCategory(
  accessToken: string | null,
  categoryId: string,
  input: unknown,
): Promise<CategoryReply> {
  return updateCategoryCore(panel(accessToken), categoryId, input);
}

export async function deleteBlogCategory(
  accessToken: string | null,
  categoryId: string,
): Promise<BlogReply> {
  return deleteCategoryCore(panel(accessToken), categoryId);
}
