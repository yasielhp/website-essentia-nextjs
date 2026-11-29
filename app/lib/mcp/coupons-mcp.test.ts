import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * The assistants' tools for coupons and the welcome window, read from the
 * SOURCE: they only read, they name no table, and the functions that read
 * coupons through a handle (and so do not ask a role themselves) are reached by
 * nothing but the dashboard's door and these tools.
 *
 * A reminder, not the barrier: the barriers are `TOOL_ACCESS` (administrators
 * only, checked by `defineTool` before a handler runs, and tested in
 * `access.test.ts` and in the tools' own test) and, under it, the database's
 * row level security. `coupons-writes.test.ts` holds the other side: who may
 * write the tables, and that the admin door keeps its role check ahead of its
 * client.
 */

const ROOT = join(import.meta.dir, "..", "..", "..");
const SOURCE = /\.(tsx?|jsx?|mjs|cjs)$/;
const TEST = /\.test\.(tsx?|jsx?|mjs|cjs)$/;
const under = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return under(path);
    return SOURCE.test(entry.name) &&
      !TEST.test(entry.name) &&
      !entry.name.startsWith(".")
      ? [path]
      : [];
  });
const all = under(join(ROOT, "app")).map((path) => relative(ROOT, path));
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

const TOOLS = "app/api/[transport]/tools/coupons.ts";
const SHAPE = "app/lib/mcp/coupon-shape.ts";
const HANDLE = "app/lib/mcp/read-handle.ts";
const COUPON_READ = "app/lib/coupons/read.ts";
const PROMO_READ = "app/lib/promo/read.ts";
const MINE = [TOOLS, SHAPE, HANDLE];

describe("the tools only read", () => {
  test("no file of theirs writes, deletes, or calls a function of the database, comments included", () => {
    for (const path of MINE) {
      const source = read(path);
      for (const verb of ["insert", "update", "upsert", "delete", "rpc"]) {
        expect({
          path,
          verb,
          found: new RegExp(`\\.${verb}\\s*(<[^>]*>)?\\s*\\(`).test(source),
        }).toEqual({ path, verb, found: false });
      }
      // The reads that carry the rows are plain: nothing is rebuilt as a write.
      expect({ path, rpc: /\brpc\b/.test(source) }).toEqual({
        path,
        rpc: false,
      });
    }
  });

  test("none of them names a table: every query is a function of the coupon or window reads", () => {
    for (const path of MINE) {
      expect({
        path,
        from: /\.from\s*(<[^>]*>)?\s*\(/.test(read(path)),
      }).toEqual({ path, from: false });
    }
  });

  test("the tools file holds the five readers and nothing that asks for the write scope", () => {
    const source = read(TOOLS);
    const names = [...source.matchAll(/defineTool\(\s*server,\s*"(\w+)"/g)].map(
      (m) => m[1],
    );
    expect(names).toEqual([
      "list_coupons",
      "get_coupon",
      "list_coupon_uses",
      "list_welcome_windows",
      "get_welcome_window",
    ]);
    expect(/needsWrite/.test(source)).toBe(false);
    expect(/["']use (client|server)["']/.test(source)).toBe(false);
    // Not the browser's client, which a tool must never use.
    expect(/from\s+["']@\/?lib\/insforge(-public)?["']/.test(source)).toBe(
      false,
    );
  });

  test("the shapes are pure: no client, no database, no clock of their own", () => {
    const source = read(SHAPE);
    expect(/insforge|getAdminClient|auth-guard/.test(source)).toBe(false);
    expect(/\bnew Date\(\s*\)|Date\.now\(/.test(source)).toBe(false);
  });
});

describe("who reaches the reads that take a handle", () => {
  const HANDLE_READS =
    /\b(readCouponList|readCouponById|readCouponByCode|readCouponUses|readCouponUsesPage|readCouponTotals|readCouponCreator|readScopeNames|readSegmentNames|readPromoModalOver|listPromoWindowsOver|getPromoWindowOver)\b/;

  test("only the two read modules and the assistants' tools name them", () => {
    expect(all.filter((path) => HANDLE_READS.test(read(path))).sort()).toEqual(
      [COUPON_READ, PROMO_READ, TOOLS].sort(),
    );
  });

  test("the handle is made by one module and used by one: the tools", () => {
    expect(
      all.filter((path) => /\/read-handle["']/.test(read(path))).sort(),
    ).toEqual([TOOLS]);
    expect(
      all.filter((path) => /\breadHandleOf\b/.test(read(path))).sort(),
    ).toEqual([HANDLE, TOOLS].sort());
  });

  test("the handle never asks a role (the tools' door has), and says so", () => {
    const source = read(HANDLE);
    expect(/requireRole|authenticate|ADMIN_ROLES/.test(source)).toBe(false);
    expect(source).toContain("SERVER ONLY, and not a door");
  });

  test("the tools make the database client only to hand it to the handle", () => {
    const source = read(TOOLS);
    expect(source.match(/getAdminClient\(\)/g)).toHaveLength(1);
    expect(source).toContain("readHandleOf(getAdminClient().database)");
  });

  test("the functions that take a handle do not ask for the client themselves", () => {
    for (const path of [COUPON_READ]) {
      expect(/insforge-admin|getAdminClient/.test(read(path))).toBe(false);
    }
  });
});

describe("the tools are registered", () => {
  test("the route registers them once, with the others", () => {
    const route = read("app/api/[transport]/route.ts");
    expect(route).toContain(
      'import { registerCouponTools } from "./tools/coupons"',
    );
    expect(route.match(/registerCouponTools\(tools\)/g)).toHaveLength(1);
  });

  test("they are not offered to visitors: neither the public assistants' file nor the site's own tools list them", () => {
    for (const path of ["app/lib/llms.ts", "app/lib/webmcp.ts"]) {
      const source = read(path);
      for (const name of [
        "list_coupons",
        "get_coupon",
        "list_coupon_uses",
        "list_welcome_windows",
        "get_welcome_window",
      ]) {
        expect({ path, name, found: source.includes(name) }).toEqual({
          path,
          name,
          found: false,
        });
      }
    }
  });
});
