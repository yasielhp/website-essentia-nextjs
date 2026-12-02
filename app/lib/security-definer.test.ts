import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The functions that change accounts run as their owner (SECURITY DEFINER)
 * and check nobody: only EXECUTE holds them back. Read from the migration that
 * takes it from the browser roles, and from the one caller in the code.
 */
const ROOT = join(import.meta.dir, "..", "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const FILE = "insforge/migrations/20261124_revoke_admin_account_functions.sql";

describe("the account functions are the service key's alone", () => {
  const text = read(FILE);
  // What CLAUDE.md's command sends: comments and BEGIN/COMMIT stripped.
  const sent = text
    .split("\n")
    .filter((line) => !line.startsWith("--") && !/^(BEGIN|COMMIT);$/.test(line))
    .join("\n");

  test("the file says when it was applied, and what is sent does not open with a comment", () => {
    expect(
      text.startsWith("-- APPLIED to the live database on 2026-11-24"),
    ).toBe(true);
    expect(sent.trimStart().startsWith("--")).toBe(false);
  });

  test("the three lose EXECUTE for PUBLIC, anon and authenticated, and nothing is granted", () => {
    const statement = sent.replace(/\s+/g, " ");
    expect(statement).toContain(
      "REVOKE EXECUTE ON FUNCTION public.admin_set_user_password(uuid, text), public.admin_update_user_email(uuid, text), public.admin_verify_email(text) FROM PUBLIC, anon, authenticated;",
    );
    expect(sent).not.toMatch(/\bGRANT\b/);
  });

  test("nothing in the code calls the three functions any more: the account changes go through the Auth server's admin API", () => {
    // The functions write Insforge's own auth tables, which Supabase's do not
    // have, and are dropped with the move. Their one caller changes the
    // password with `auth.admin.updateUserById`, after checking who asks.
    const source = read("app/actions/set-user-password.ts");
    expect(source).not.toMatch(
      /admin_set_user_password|admin_update_user_email|admin_verify_email|\.rpc\s*\(/,
    );
    expect(source).toContain("getAdminClient().auth.admin.updateUserById(");
    expect(source).toContain("caller = await authenticate(accessToken)");
    expect(source).toContain('caller.role !== "admin"');

    const profile = read("app/actions/update-user-profile.ts");
    expect(profile).not.toMatch(/\.rpc\s*\(|\/auth\/v1\/admin/);
    expect(profile).toContain("auth.admin.updateUserById(");
    expect(profile).toContain("requireRole(accessToken, ADMIN_ROLES)");
  });

  test("and no module of the app names them at all (a call by `rpc` or by REST, under any variable)", () => {
    const NAMES =
      /admin_set_user_password|admin_update_user_email|admin_verify_email/;
    const sources = (dir: string): string[] =>
      readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
        const path = `${dir}/${entry.name}`;
        if (entry.isDirectory()) return sources(path);
        return /\.tsx?$/.test(entry.name) &&
          !/\.test\.tsx?$/.test(entry.name) &&
          !/\.d\.ts$/.test(entry.name)
          ? [path]
          : [];
      });
    const all = [
      ...sources("app"),
      ...sources("i18n"),
      ...readdirSync(ROOT, { withFileTypes: true })
        .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name))
        .map((entry) => entry.name),
    ];
    expect(all).toContain("proxy.ts");
    expect(all).toContain("app/actions/set-user-password.ts");
    expect(all.length).toBeGreaterThan(500);
    expect(all.filter((path) => NAMES.test(read(path)))).toEqual([]);
    // The check itself.
    expect(NAMES.test('db.rpc("admin_verify_email", { p_email })')).toBe(true);
    expect(NAMES.test("auth.admin.updateUserById(")).toBe(false);
  });

  test("the old migration no longer claims it had been revoked", () => {
    expect(
      read("insforge/migrations/20260905b_campaigns_lock_down.sql"),
    ).toContain("Corrected 2026-11-24");
  });
});
