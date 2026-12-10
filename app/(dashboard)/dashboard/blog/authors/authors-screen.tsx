"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import {
  createBlogAuthor,
  listBlogAuthorsFull,
  updateBlogAuthor,
} from "@/actions/blog";
import { Button } from "@/components/ui/button";
import { INPUT_CLASS } from "@/constants/form-styles";
import { getAccessToken } from "@/lib/client-session";
import { notifySuccess } from "@/lib/feedback";
import { BLOG_LIMITS, slugify, type AuthorRow } from "@/lib/blog/schema";
import { blogErrorText } from "../_lib/blog-errors";
import {
  authorPayload,
  EMPTY_AUTHOR_FORM,
  formOf,
  type AuthorForm,
} from "./author-form";

/**
 * The bylines' screen: the form on one side (a new author, or the one being
 * edited) and the list on the other, as the categories' screen is. Every read
 * and write is a Server Action onto the blog's server module, administrators
 * only; the table has no policy and the browser never touches it.
 */
export function AuthorsScreen() {
  const t = useTranslations("dashboard.blog.authors_page");
  const tBlog = useTranslations("dashboard.blog");
  const tCommon = useTranslations("dashboard.common");
  const id = useId();
  const [authors, setAuthors] = useState<AuthorRow[]>([]);
  const [load, setLoad] = useState<"loading" | "ready" | "failed">("loading");
  const [editing, setEditing] = useState<AuthorRow | null>(null);
  const [form, setForm] = useState<AuthorForm>(EMPTY_AUTHOR_FORM);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const working = useRef(false);
  // Which read is asked for: the first, a retry, or the one after a save.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    listBlogAuthorsFull(getAccessToken()).then(
      (reply) => {
        if (cancelled) return;
        if (reply.ok) {
          setAuthors(reply.authors);
          setLoad("ready");
        } else {
          setLoad("failed");
        }
      },
      () => {
        if (!cancelled) setLoad("failed");
      },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const reload = () => setAttempt((n) => n + 1);

  function set<K extends keyof AuthorForm>(key: K, value: AuthorForm[K]) {
    setForm((current) => {
      const next = { ...current, [key]: value };
      // A new author takes her slug from her name; an existing one keeps hers.
      if (key === "name" && !editing) next.slug = slugify(String(value));
      return next;
    });
  }

  function startEdit(row: AuthorRow) {
    setEditing(row);
    setForm(formOf(row));
    setError(null);
  }

  function cancelEdit() {
    setEditing(null);
    setForm(EMPTY_AUTHOR_FORM);
    setError(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (working.current) return;
    if (!form.name.trim() || !form.slug.trim()) {
      setError(tBlog("errors.invalid"));
      return;
    }
    working.current = true;
    setSaving(true);
    setError(null);
    try {
      const payload = authorPayload(form);
      const reply = editing
        ? await updateBlogAuthor(getAccessToken(), editing.id, payload)
        : await createBlogAuthor(getAccessToken(), payload);
      if (!reply.ok) {
        setError(blogErrorText(tBlog, reply));
        return;
      }
      notifySuccess(t("saved"));
      cancelEdit();
      reload();
    } catch {
      setError(tBlog("errors.failed"));
    } finally {
      working.current = false;
      setSaving(false);
    }
  }

  const field = (
    key: keyof AuthorForm,
    label: string,
    options: { rows?: number; hint?: string; max?: number } = {},
  ) => {
    const inputId = `${id}-${key}`;
    const value = form[key] as string;
    return (
      <div className="flex flex-col gap-1.5">
        <label
          htmlFor={inputId}
          className="text-petroleum-500 text-xs font-medium"
        >
          {label}
        </label>
        {options.rows ? (
          <textarea
            id={inputId}
            value={value}
            rows={options.rows}
            maxLength={options.max}
            onChange={(e) => set(key, e.target.value as never)}
            disabled={saving}
            aria-describedby={options.hint ? `${inputId}-hint` : undefined}
            className={`${INPUT_CLASS} resize-y`}
          />
        ) : (
          <input
            id={inputId}
            type="text"
            value={value}
            maxLength={options.max}
            onChange={(e) => set(key, e.target.value as never)}
            disabled={saving}
            aria-describedby={options.hint ? `${inputId}-hint` : undefined}
            className={INPUT_CLASS}
          />
        )}
        {options.hint && (
          <p id={`${inputId}-hint`} className="text-petroleum-400 text-xs">
            {options.hint}
          </p>
        )}
      </div>
    );
  };

  return (
    <div className="px-6 py-8 lg:px-10">
      <div className="mb-2 flex items-center gap-4">
        <Button variant="outline" size="md" href="/dashboard/blog">
          ← Blog
        </Button>
        <h1 className="font-display text-petroleum-700 text-3xl">
          {t("title")}
        </h1>
      </div>
      <p className="text-petroleum-400 mb-6 max-w-3xl text-sm">{t("intro")}</p>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="border-sand-200 rounded-2xl border bg-white p-6">
          <h2 className="text-petroleum-500 mb-4 text-sm font-semibold">
            {editing ? t("editAuthor") : t("newAuthor")}
          </h2>

          {error && (
            <p
              role="alert"
              className="mb-4 rounded-xl bg-red-100 px-4 py-3 text-sm text-red-600"
            >
              {error}
            </p>
          )}

          <form
            onSubmit={(e) => void handleSubmit(e)}
            className="space-y-4"
            noValidate
          >
            {field("name", t("fields.name"), { max: BLOG_LIMITS.authorName })}
            {field("slug", t("fields.slug"), { max: BLOG_LIMITS.authorSlug })}
            {field("roleEn", t("fields.roleEn"), {
              max: BLOG_LIMITS.authorRole,
            })}
            {field("roleEs", t("fields.roleEs"), {
              max: BLOG_LIMITS.authorRole,
            })}
            {field("bioEn", t("fields.bioEn"), {
              rows: 4,
              max: BLOG_LIMITS.authorBio,
            })}
            {field("bioEs", t("fields.bioEs"), {
              rows: 4,
              max: BLOG_LIMITS.authorBio,
            })}
            {field("credentials", t("fields.credentials"), {
              rows: 2,
              max: BLOG_LIMITS.authorCredentials,
              hint: t("fields.credentialsHint"),
            })}
            {field("photoUrl", t("fields.photoUrl"), {
              max: BLOG_LIMITS.url,
              hint: t("fields.photoUrlHint"),
            })}
            {field("sameAs", t("fields.sameAs"), {
              rows: 3,
              hint: t("fields.sameAsHint", {
                max: String(BLOG_LIMITS.authorLinks),
              }),
            })}
            {field("profileId", t("fields.profileId"), {
              hint: t("fields.profileIdHint"),
            })}
            <label className="text-petroleum-600 flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.active}
                onChange={(e) => set("active", e.target.checked)}
                disabled={saving}
                className="size-4"
              />
              {t("fields.active")}
            </label>

            <div className="flex gap-2">
              <Button type="submit" variant="solid" size="md" disabled={saving}>
                {saving ? t("saving") : editing ? t("saveChanges") : t("add")}
              </Button>
              {editing && (
                <Button
                  type="button"
                  variant="outline"
                  size="md"
                  onClick={cancelEdit}
                  disabled={saving}
                >
                  {tCommon("cancel")}
                </Button>
              )}
            </div>
          </form>
        </div>

        <div className="border-sand-200 rounded-2xl border bg-white">
          {load === "failed" ? (
            <div className="flex flex-wrap items-center gap-3 p-6">
              <p role="alert" className="text-sm text-red-600">
                {t("loadFailed")}
              </p>
              <Button
                variant="outline"
                size="md"
                onClick={() => {
                  setLoad("loading");
                  reload();
                }}
              >
                {t("retry")}
              </Button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-sand-200 border-b text-left">
                    <th className="text-petroleum-400 px-5 py-3.5 font-medium">
                      {t("columns.name")}
                    </th>
                    <th className="text-petroleum-400 px-5 py-3.5 font-medium">
                      {t("columns.role")}
                    </th>
                    <th className="text-petroleum-400 px-5 py-3.5 font-medium">
                      {t("columns.status")}
                    </th>
                    <th className="w-20 px-5 py-3.5" />
                  </tr>
                </thead>
                <tbody>
                  {load === "loading" ? (
                    <tr>
                      <td colSpan={4} className="px-5 py-4">
                        <div className="bg-sand-100 h-4 animate-pulse rounded" />
                      </td>
                    </tr>
                  ) : authors.length === 0 ? (
                    <tr>
                      <td
                        colSpan={4}
                        className="text-petroleum-400 px-6 py-8 text-center text-sm"
                      >
                        {t("empty")}
                      </td>
                    </tr>
                  ) : (
                    authors.map((author) => (
                      <tr
                        key={author.id}
                        className={`border-sand-50 border-b last:border-0 ${
                          editing?.id === author.id ? "bg-sand-50" : ""
                        }`}
                      >
                        <td className="text-petroleum-700 px-5 py-4 font-medium">
                          {author.name}
                        </td>
                        <td className="text-petroleum-500 px-5 py-4">
                          {author.role_es ?? author.role_en ?? "—"}
                        </td>
                        <td className="text-petroleum-500 px-5 py-4">
                          {author.active
                            ? t("status.active")
                            : t("status.inactive")}
                        </td>
                        <td className="px-5 py-4 text-right">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => startEdit(author)}
                            disabled={saving}
                          >
                            {t("edit")}
                          </Button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
