import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { authenticate, requireRole } from "@/lib/auth-guard";
import { VerifiedCaller, callerToken } from "@/lib/verified-caller";

/**
 * How an assistant's call reaches the panel's own cores: the role rule is the
 * panel's, and a browser cannot make the value that carries it.
 */

const ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("a verified caller", () => {
  test("is judged by the same role lists as a session", async () => {
    const staff = callerToken(ID, "staff");
    expect(await authenticate(staff)).toMatchObject({
      userId: ID,
      role: "staff",
      verifiedEmail: null,
    });
    expect((await requireRole(staff)).role).toBe("staff");
    await expect(requireRole(staff, ["admin"])).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      requireRole(callerToken(ID, "partner"), ["admin", "staff"]),
    ).rejects.toMatchObject({ status: 403 });
  });

  test("cannot be forged with what a Server Action can receive", async () => {
    // What a request decodes to: plain data, never this prototype.
    const forged = JSON.parse(
      JSON.stringify(new VerifiedCaller(ID, "admin")),
    ) as string;
    await expect(requireRole(forged, ["admin"])).rejects.toBeDefined();
    const dressed = JSON.parse(
      `{"userId":"${ID}","role":"admin","__proto__":{"constructor":"VerifiedCaller"}}`,
    ) as string;
    await expect(requireRole(dressed, ["admin"])).rejects.toBeDefined();
  });

  test("is made by the assistants' tools and nothing else", () => {
    const root = join(import.meta.dir, "..", "..", "..");
    const under = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) return under(path);
        return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)
          ? [path]
          : [];
      });
    const makers = under(join(root, "app"))
      .filter((path) =>
        /\bcallerToken\b|new VerifiedCaller\b/.test(readFileSync(path, "utf8")),
      )
      .map((path) => relative(root, path))
      .sort();
    for (const path of makers) {
      expect(path).toMatch(
        /^app\/(lib\/verified-caller\.ts|lib\/mcp\/|api\/\[transport\]\/tools\/)/,
      );
    }
  });
});
