import { redirect } from "next/navigation";
import { getSessionUser } from "@/actions/auth";
import { AuthorsScreen } from "./authors-screen";

/**
 * The blog's bylines («firmas»): administrators only, decided here on the
 * server as Settings is (a member of staff is sent back to the blog before
 * anything is drawn). Every read and write goes through the blog's server
 * module, which asks the role again.
 */
export default async function BlogAuthorsPage() {
  const { role } = await getSessionUser();
  if (role !== "admin") redirect("/dashboard/blog");
  return <AuthorsScreen />;
}
