import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { SIGNING_SECRET_VARIABLES } from "@/lib/env";

/**
 * Three things about the move from Insforge to Supabase that nothing else
 * would notice, read from the SOURCE (reminders, not barriers: a name put
 * together at run time cannot be seen):
 *
 *  1. Nothing in the app reads an Insforge variable any more. Until this was
 *     pinned, two signing secrets fell back to `INSFORGE_SERVICE_KEY` and
 *     threw (silently, for one of them) in an environment built from
 *     `env.example`, which does not list it.
 *  2. Only the wrapper modules import `@supabase/supabase-js`. Every caller
 *     goes through `getAdminClient`, `insforgePublic`, `insforge` or
 *     `createInsForgeServerClient`, which is where the service key stays on
 *     the server, the user's token is attached, PostgREST is not retried and
 *     the guards of `coupons-writes.test.ts` and its siblings can see who
 *     holds a client. A module that made its own client would be invisible to
 *     them.
 *  3. `env.example` documents what the code reads to sign.
 *
 * Tests are left out of (1) and (2) on purpose. Several still set a stale
 * `NEXT_PUBLIC_INSFORGE_*` variable before importing the code under test,
 * which nothing reads: a leftover in a test is not a dependency of the app.
 * And the guards' own self-checks carry import statements as sample text
 * (`coupons-writes.test.ts`), which no scan of text can tell from the real
 * thing. The wrappers' contract test is the one that imports the SDK for real.
 */

const ROOT = join(import.meta.dir, "..", "..");
const SKIP = new Set(["node_modules", ".next", ".git"]);
const isTest = (name: string) => /\.test\.tsx?$/.test(name);
const isCode = (name: string) =>
  /\.(tsx?|jsx?|mjs|cjs)$/.test(name) &&
  !/\.d\.ts$/.test(name) &&
  // Somebody's scratch file (`.wa-*.tmp.ts`) is not the app.
  !name.startsWith(".");

function under(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (SKIP.has(entry.name)) return [];
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return under(path);
    return isCode(entry.name) ? [path] : [];
  });
}

/** The app: `app/`, `i18n/` and the TypeScript at the root (`proxy.ts`, the configs). */
const files = [
  ...under(join(ROOT, "app")),
  ...under(join(ROOT, "i18n")),
  ...readdirSync(ROOT, { withFileTypes: true })
    .filter((entry) => entry.isFile() && isCode(entry.name))
    .map((entry) => join(ROOT, entry.name)),
]
  .map((path) => relative(ROOT, path))
  .sort();
const sources = files.filter((path) => !isTest(path));
const cache = new Map<string, string>();
const read = (path: string) => {
  if (!cache.has(path)) cache.set(path, readFileSync(join(ROOT, path), "utf8"));
  return cache.get(path)!;
};

describe("what this test reads", () => {
  test("the app, its i18n, the root's code and the tests, scripts and scratch files aside where said", () => {
    expect(files).toContain("proxy.ts");
    expect(files).toContain("app/lib/insforge-admin.ts");
    expect(files).toContain("app/lib/supabase-client.ts");
    expect(files).toContain("app/lib/signing-secret.test.ts");
    expect(files).toContain("i18n/request.ts");
    expect(sources.some((path) => isTest(path))).toBe(false);
    expect(sources.length).toBeGreaterThan(500);
    expect(files.some((path) => path.startsWith("scripts/"))).toBe(false);
  });
});

describe("nothing in the app reads an Insforge variable", () => {
  /**
   * An environment variable of the old backend, whatever its prefix
   * (`INSFORGE_SERVICE_KEY`, `NEXT_PUBLIC_INSFORGE_URL`), and the getters that
   * used to wrap them (`serverEnv.insforgeServiceKey`, `publicEnv.insforgeUrl`,
   * a destructured `insforgeAnonKey`). The two cookies of the old session
   * (`insforge_access_token`) are lowercase and have a test of their own below.
   */
  const ENV_NAME = /[A-Z0-9_]*INSFORGE_[A-Z0-9_]*/g;
  const GETTER = /\binsforge(?:Url|AnonKey|ServiceKey|Key)\b/g;
  const reads = (source: string) => [
    ...(source.match(ENV_NAME) ?? []),
    ...(source.match(GETTER) ?? []),
  ];

  test("no source file names one", () => {
    const found = Object.fromEntries(
      sources
        .map((path) => [path, reads(read(path))] as const)
        .filter(([, names]) => names.length > 0),
    );
    expect(found).toEqual({});
  });

  test("the check itself: the names it is there to catch, and the ones it must let be", () => {
    for (const code of [
      "process.env.INSFORGE_SERVICE_KEY",
      'required("NEXT_PUBLIC_INSFORGE_URL", x)',
      "process.env['NEXT_PUBLIC_INSFORGE_ANON_KEY']",
      "serverEnv.insforgeServiceKey",
      "publicEnv.insforgeUrl",
      "const { insforgeAnonKey } = publicEnv;",
    ]) {
      expect({ code, caught: reads(code).length > 0 }).toEqual({
        code,
        caught: true,
      });
    }
    for (const code of [
      'import { insforge } from "@/lib/insforge";',
      'import { getAdminClient } from "@/lib/insforge-admin";',
      'const LEGACY_ACCESS_TOKEN_COOKIE = "insforge_access_token";',
      "hostname: '*.insforge.app',",
      "https://insforge.example/storage",
    ]) {
      expect({ code, caught: reads(code).length > 0 }).toEqual({
        code,
        caught: false,
      });
    }
  });

  test("the old session cookies are named in one module, as constants", () => {
    const LEGACY_COOKIE = /insforge_(?:access|refresh)_token/;
    expect(sources.filter((path) => LEGACY_COOKIE.test(read(path)))).toEqual([
      "app/lib/session-cookies.ts",
    ]);
  });

  test("the signing secrets are not among them: the variables the code reads are Supabase's and its own", () => {
    for (const purpose of ["booking-claim", "oauth-state"] as const) {
      for (const name of SIGNING_SECRET_VARIABLES[purpose]) {
        expect(name).not.toContain("INSFORGE");
      }
    }
  });
});

describe("only the wrappers import the Supabase SDK", () => {
  /**
   * Every way a module can bring in a `@supabase/*` package: `import … from`,
   * `export … from` (type-only ones are captured apart, they are erased and
   * cannot make a client), a bare import, `import()`, `require()` and
   * `mock.module()` (a test's stand-in, kept in the check so it is seen if a
   * test is ever scanned).
   */
  const SPEC = "[\"'](@supabase\\/[\\w./-]+)[\"']";
  const STATEMENT = new RegExp(
    `(?:^|[\\s;])(?:import|export)\\s+(type\\s+)?(?:[^'";]*?\\sfrom\\s*)?${SPEC}`,
    "g",
  );
  const CALL = new RegExp(
    `\\b(?:import|require|mock\\.module)\\(\\s*${SPEC}`,
    "g",
  );
  /** The `@supabase/*` packages a module brings in at run time. */
  function runtimeImports(source: string): string[] {
    const found: string[] = [];
    for (const m of source.matchAll(STATEMENT)) if (!m[1]) found.push(m[2]!);
    for (const m of source.matchAll(CALL)) found.push(m[1]!);
    return found;
  }

  /**
   * The four wrappers and the module they share, read on 2026-12-02. They may
   * import the SDK (today `insforge-admin.ts` and `insforge-public.ts` import
   * only a type, `insforge.ts` and `supabase-client.ts` the client itself). A
   * new entry is a decision somebody makes knowing what it gives up: that
   * module is outside what `getAdminClient` and the browser client promise.
   */
  const WRAPPERS = [
    "app/lib/insforge-admin.ts",
    "app/lib/insforge-public.ts",
    "app/lib/insforge.ts",
    "app/lib/supabase-client.ts",
  ];

  test("no module but a wrapper brings it in", () => {
    const importers = sources.filter(
      (path) => runtimeImports(read(path)).length > 0,
    );
    expect(importers.filter((path) => !WRAPPERS.includes(path))).toEqual([]);
    // Not an empty pin: the module that makes the clients does import it.
    expect(importers).toContain("app/lib/supabase-client.ts");
  });

  test("it is the SDK they bring in, and nothing else of the family", () => {
    for (const path of WRAPPERS) {
      expect(sources).toContain(path);
      for (const spec of runtimeImports(read(path))) {
        expect({ path, spec }).toEqual({ path, spec: "@supabase/supabase-js" });
      }
    }
  });

  test("a type is no client: a type-only import is allowed anywhere", () => {
    expect(
      runtimeImports('import type { Session } from "@supabase/supabase-js";'),
    ).toEqual([]);
    expect(
      runtimeImports('export type { User } from "@supabase/supabase-js";'),
    ).toEqual([]);
  });

  test("the check itself: every way in is seen", () => {
    for (const code of [
      'import { createClient } from "@supabase/supabase-js";',
      "import {\n  createClient,\n  type SupabaseClient,\n} from '@supabase/supabase-js';",
      'import * as sb from "@supabase/supabase-js";',
      'import "@supabase/supabase-js";',
      'export { createClient } from "@supabase/supabase-js";',
      'const { createClient } = await import("@supabase/supabase-js");',
      'const sb = require("@supabase/supabase-js");',
      'mock.module("@supabase/supabase-js", () => ({}));',
      'import { createServerClient } from "@supabase/ssr";',
      'import { PostgrestClient } from "@supabase/postgrest-js";',
    ]) {
      expect({ code, seen: runtimeImports(code).length > 0 }).toEqual({
        code,
        seen: true,
      });
    }
    for (const code of [
      'import { insforge } from "@/lib/insforge";',
      "// built on `@supabase/supabase-js` (see supabase-client.ts)",
      'const url = "https://supabase.example";',
    ]) {
      expect({ code, seen: runtimeImports(code).length > 0 }).toEqual({
        code,
        seen: false,
      });
    }
  });
});

describe("who may ask for the service key", () => {
  /**
   * The service-role key is the `apikey` of the administration client AND of
   * every call the server makes to Supabase Auth (the gateway admits only that
   * key to `/auth/v1/*`: `app/lib/auth-client.ts` has the reason). Two modules
   * ask for it, both on the server's side of `public-definer-functions.test.ts`
   * (which pins them out of the browser's), and the one that defines the
   * getter reads the environment. A third caller would be a new door for the
   * key: it must be decided here, not found later.
   */
  const ASKS = /\bsupabaseServiceRoleKey\s*\(/;
  const READS = /process\.env\.SUPABASE_SERVICE_ROLE_KEY/;

  test("only the admin client and the server's auth client call the getter", () => {
    expect(sources.filter((path) => ASKS.test(read(path)))).toEqual([
      "app/lib/auth-client.ts",
      "app/lib/insforge-admin.ts",
      // The definition (`export function supabaseServiceRoleKey()`).
      "app/lib/supabase-client.ts",
    ]);
  });

  test("only the module that defines the getter reads the variable", () => {
    expect(sources.filter((path) => READS.test(read(path)))).toEqual([
      // Test support (`*.live.test.ts`): nothing in the app imports it.
      "app/lib/live-local.ts",
      "app/lib/supabase-client.ts",
    ]);
  });

  test("the auth client sends it as the apikey and keeps the public key as the client's own", () => {
    // Code only: the header explains in words what the code must not do.
    const source = read("app/lib/auth-client.ts")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");
    expect(source).toMatch(/createStatelessClient\(supabaseAnonKey\(\),\s*\{/);
    expect(source).toMatch(/apikey:\s*supabaseServiceRoleKey\(\)/);
    // Never as the bearer (that would give the client an `admin` surface).
    expect(source).not.toMatch(/Authorization/);
    expect(source).not.toMatch(
      /createStatelessClient\(\s*supabaseServiceRoleKey/,
    );
  });

  test("the check itself", () => {
    expect(ASKS.test("createStatelessClient(supabaseServiceRoleKey())")).toBe(
      true,
    );
    expect(ASKS.test("supabaseServiceRoleKey ()")).toBe(true);
    expect(ASKS.test("// supabaseServiceRoleKeyOf(x)")).toBe(false);
    expect(READS.test("process.env.SUPABASE_SERVICE_ROLE_KEY")).toBe(true);
    expect(READS.test("process.env.NEXT_PUBLIC_SUPABASE_URL")).toBe(false);
  });
});

describe("env.example documents what the code reads", () => {
  const text = read("env.example");
  const assigned = (name: string) =>
    new RegExp(`^${name}=`, "m").test(text.replace(/\r/g, ""));
  const value = (name: string) =>
    new RegExp(`^${name}=(.*)$`, "m").exec(text)?.[1] ?? null;

  test("the Supabase connection, the two signing secrets and the maintenance switch are listed", () => {
    for (const name of [
      "NEXT_PUBLIC_SUPABASE_URL",
      "NEXT_PUBLIC_SUPABASE_ANON_KEY",
      "SUPABASE_SERVICE_ROLE_KEY",
      "BOOKING_CLAIM_SECRET",
      "OAUTH_STATE_SECRET",
      "MAINTENANCE_MODE",
    ]) {
      expect({ name, listed: assigned(name) }).toEqual({ name, listed: true });
    }
  });

  test("every variable a signing secret may come from is listed", () => {
    for (const purpose of ["booking-claim", "oauth-state"] as const) {
      for (const name of SIGNING_SECRET_VARIABLES[purpose]) {
        expect({ name, listed: assigned(name) }).toEqual({
          name,
          listed: true,
        });
      }
    }
  });

  test("no Insforge variable is listed, and no secret has a value", () => {
    expect(text).not.toMatch(/INSFORGE_/);
    for (const name of [
      "BOOKING_CLAIM_SECRET",
      "OAUTH_STATE_SECRET",
      "SUPABASE_SERVICE_ROLE_KEY",
    ]) {
      expect({ name, value: value(name) }).toEqual({ name, value: "" });
    }
  });

  test("it says the two secrets are random, different, and set before the cutover", () => {
    // The comments as one text: a phrase may wrap onto the next line.
    const comment = text
      .split("\n")
      .filter((line) => line.startsWith("#"))
      .map((line) => line.replace(/^#\s*/, ""))
      .join(" ");
    expect(comment).toMatch(/different/i);
    expect(comment).toMatch(/before the cutover/i);
    expect(comment).toMatch(/32/);
  });
});
