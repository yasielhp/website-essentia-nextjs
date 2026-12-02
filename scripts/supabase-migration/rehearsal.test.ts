import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { STORAGE_KEY } from "./import-storage-lib";
import {
  GATEWAY_REFUSAL,
  INJECTIONS,
  SQL_CASES,
  HTTP_CASES,
  gotrueHeaders,
  isLocalUrl,
  portIsPublished,
} from "./rehearsal-checks";
import {
  SEED_USERS,
  adminSql,
  bcryptHash,
  ownerSql,
  storageStandIn,
} from "./rehearsal-source";

/**
 * The rehearsal's own kit (rehearsal.sh, rehearsal-source.ts, rehearsal-checks.ts)
 * is test material, but it must not rot or become dangerous: these tests need no
 * Docker and no database.
 */
const SCRIPT = join(import.meta.dir, "rehearsal.sh");

async function run(env: string, extra: string[] = []) {
  const dir = mkdtempSync(join(tmpdir(), "rehearsal-test-"));
  const file = join(dir, "env");
  writeFileSync(file, env, { mode: 0o600 });
  const proc = Bun.spawn(
    ["bash", SCRIPT, "--target-env", file, "--work", dir, ...extra],
    {
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const out =
    (await new Response(proc.stdout).text()) +
    (await new Response(proc.stderr).text());
  return { code: await proc.exited, out };
}

const goodEnv = (over: Record<string, string> = {}) =>
  Object.entries({
    API_URL: "http://127.0.0.1:55321",
    DB_URL: "postgresql://postgres:s3cretpw@127.0.0.1:55322/postgres",
    ANON_KEY: "anon-key-value",
    SERVICE_ROLE_KEY: "service-key-value",
    ...over,
  })
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");

describe("rehearsal.sh", () => {
  test("is valid bash", async () => {
    const proc = Bun.spawn(["bash", "-n", SCRIPT], { stderr: "pipe" });
    expect(await proc.exited).toBe(0);
  });

  test("refuses a target that is not on this machine, before it starts anything, and prints no key", async () => {
    for (const env of [
      goodEnv({ API_URL: "https://supabase.example.org" }),
      goodEnv({
        DB_URL: "postgresql://postgres:s3cretpw@db.example.org:5432/postgres",
      }),
      goodEnv({ API_URL: "http://10.0.0.5:8000" }),
    ]) {
      const r = await run(env);
      expect(r.code).toBe(2);
      expect(r.out).toContain("refusing");
      expect(r.out).toContain("is not on this machine");
      expect(r.out).not.toContain("s3cretpw");
      expect(r.out).not.toContain("service-key-value");
    }
  });

  test("refuses a target that looks like Insforge even on this machine", async () => {
    const r = await run(
      goodEnv({ API_URL: "http://127.0.0.1:55321/insforge" }),
    );
    expect(r.code).toBe(2);
    expect(r.out).toContain("looks like Insforge");
  });

  test("an env file with a missing variable is refused, naming only the variable", async () => {
    const r = await run(goodEnv({ SERVICE_ROLE_KEY: "" }));
    expect(r.code).toBe(2);
    expect(r.out).toContain("SERVICE_ROLE_KEY is missing");
    expect(r.out).not.toContain("anon-key-value");
  });
});

describe("isLocalUrl (the guard of the checks that delete users and buckets)", () => {
  test("local addresses pass, everything else and anything Insforge does not", () => {
    for (const u of [
      "http://127.0.0.1:55321",
      "http://localhost:8000",
      "http://host.docker.internal:55321",
      "postgres://u:p@127.0.0.1:55322/postgres",
      "http://api.localhost",
    ]) {
      expect(isLocalUrl(u)).toBe(true);
    }
    for (const u of [
      "https://supabase.essentiawellnessclub.online",
      "http://10.0.0.5",
      "http://127.0.0.1.evil.test",
      "http://localhost.evil.test",
      "http://127.0.0.1:1/insforge",
      "not a url",
    ]) {
      expect(isLocalUrl(u)).toBe(false);
    }
  });
});

describe("the source stand-in", () => {
  test("eleven users: one anonymous with no password, the rest with real bcrypt hashes of $2a$ and $2b$", async () => {
    expect(SEED_USERS).toHaveLength(11);
    expect(new Set(SEED_USERS.map((u) => u.id)).size).toBe(11);
    expect(SEED_USERS.filter((u) => u.anonymous)).toHaveLength(1);
    expect(SEED_USERS.find((u) => u.anonymous)?.password).toBeNull();
    const prefixes = new Set(
      SEED_USERS.filter((u) => u.password).map((u) => u.prefix),
    );
    expect(prefixes).toEqual(new Set(["2a", "2b"]));
    // one uppercase address, one unverified, one with another cost
    expect(
      SEED_USERS.some((u) => u.email && u.email !== u.email.toLowerCase()),
    ).toBe(true);
    expect(SEED_USERS.some((u) => !u.anonymous && !u.verified)).toBe(true);
    expect(SEED_USERS.some((u) => u.cost === 12)).toBe(true);
  });

  test("a $2a$ hash and a $2b$ hash both verify the password and match the importer's bcrypt rule", async () => {
    for (const prefix of ["2a", "2b"] as const) {
      const h = await bcryptHash("Rehearsal-pw-1!", prefix, 4);
      expect(h.startsWith(`$${prefix}$04$`)).toBe(true);
      expect(h).toMatch(/^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/);
      // Bun verifies $2b$; a $2a$ hash is the same computation under the other prefix
      expect(
        await Bun.password.verify(
          "Rehearsal-pw-1!",
          h.replace(/^\$2a\$/, "$2b$"),
        ),
      ).toBe(true);
      expect(
        await Bun.password.verify("other", h.replace(/^\$2a\$/, "$2b$")),
      ).toBe(false);
    }
  });

  test("the admin SQL carries every user and hash, the owner SQL the 22 functions and the hazards", async () => {
    const hashes = new Map<string, string>();
    for (const u of SEED_USERS)
      if (u.password)
        hashes.set(u.id, await bcryptHash(u.password, u.prefix, 4));
    const admin = adminSql(SEED_USERS, hashes);
    for (const u of SEED_USERS) expect(admin).toContain(u.id);
    for (const h of hashes.values()) expect(admin).toContain(h);
    expect(admin).toContain(
      "ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public",
    );
    expect(admin).toContain("CREATE EXTENSION btree_gist WITH SCHEMA public");
    expect(admin).not.toContain("NaN");
    const owner = ownerSql();
    expect(owner.match(/^CREATE FUNCTION public\./gm)).toHaveLength(22);
    for (const f of [
      "admin_set_user_password",
      "admin_update_user_email",
      "admin_verify_email",
      "reserve_coupon",
      "release_coupon_use",
      "get_user_role",
      "booking_slot",
    ]) {
      expect(owner).toContain(`public.${f}(`);
    }
    expect(owner).toContain("EXCLUDE USING gist");
    expect(owner).toContain("GENERATED BY DEFAULT AS IDENTITY");
    expect(owner).toContain("GENERATED ALWAYS AS");
    expect(owner).toContain("\\\\restrict abc123");
    expect(owner).toContain("insforge.app");
  });

  test("the storage stand-in keys are all ones the Storage API accepts (or the rehearsal would stop at its own dry run)", () => {
    const { objects, buckets } = storageStandIn();
    expect(objects).toHaveLength(10);
    expect(
      buckets
        .filter((b) => b.public)
        .map((b) => b.name)
        .sort(),
    ).toEqual(["blog", "campaigns", "events"]);
    for (const o of objects) expect(STORAGE_KEY.test(o.key)).toBe(true);
  });
});

describe("the checks' tables", () => {
  test("every injection names the difference parity must report, and can be undone", () => {
    expect(new Set(INJECTIONS.map((i) => i.name)).size).toBe(INJECTIONS.length);
    for (const i of INJECTIONS) {
      expect(i.inject.length).toBeGreaterThan(5);
      expect(i.revert).toBeTruthy();
      expect(i.expect).toBeInstanceOf(RegExp);
    }
    // the six the plan asks for are there
    const names = INJECTIONS.map((i) => i.name).join("|");
    for (const w of [
      "INSERT on a closed table",
      "policy dropped",
      "function body",
      "exclusion constraint",
      "default ACL",
      "column-level",
    ]) {
      expect(names).toContain(w);
    }
  });

  test("every smoke case that expects a refusal has a positive control for its role, and no case consumes a sequence", () => {
    for (const role of ["anon", "authenticated", "service_role"]) {
      const mine = SQL_CASES.filter((c) => c.role === role);
      expect(
        mine.some(
          (c) => c.expect === "allowed" || typeof c.expect === "object",
        ),
      ).toBe(true);
    }
    expect(SQL_CASES.some((c) => /nextval|setval/i.test(c.sql))).toBe(false);
    expect(HTTP_CASES.some((c) => c.expect === "ok" && c.key === "anon")).toBe(
      true,
    );
    expect(
      HTTP_CASES.some((c) => c.expect === "ok" && c.key === "service"),
    ).toBe(true);
  });
});

describe("a local host name is not a local stack (an SSH tunnel to the live database is 127.0.0.1 too)", () => {
  test("portIsPublished reads docker's own listing and nothing else", () => {
    const ps = [
      "0.0.0.0:55321->8000/tcp, [::]:55321->8000/tcp",
      "127.0.0.1:55432->5432/tcp",
      "5000/tcp",
      "3000/tcp, 0.0.0.0:3001->3001/tcp",
    ].join("\n");
    for (const p of [55321, 55432, 3001])
      expect(portIsPublished(ps, p)).toBe(true);
    for (const p of [5432, 8000, 5000, 5543, 155321, 5433, 3000])
      expect(portIsPublished(ps, p)).toBe(false);
    expect(portIsPublished("", 5432)).toBe(false);
  });

  test("rehearsal.sh stops when no container of this machine publishes the target's port, and says why, with no key", async () => {
    // port 1 is on this machine's name (127.0.0.1) and published by nobody
    const r = await run(
      goodEnv({
        API_URL: "http://127.0.0.1:1",
        DB_URL: "postgresql://postgres:s3cretpw@127.0.0.1:2/postgres",
      }),
    );
    expect(r.code).toBe(2);
    expect(r.out).toMatch(
      /no running docker container publishes port 1|docker is required/,
    );
    expect(r.out).not.toContain("s3cretpw");
    expect(r.out).not.toContain("service-key-value");
  });
});

describe("the rehearsal talks to GoTrue the way the app's server does", () => {
  test("the service key is the apikey and the public key the bearer, so a gateway that admits only the service role lets it in", () => {
    expect(gotrueHeaders({ anon: "ANON", service: "SERVICE" })).toEqual({
      apikey: "SERVICE",
      Authorization: "Bearer ANON",
      "Content-Type": "application/json",
    });
  });

  test("a closed gateway's two refusals are told apart, and neither is GoTrue's", () => {
    expect(GATEWAY_REFUSAL.publicKey).toEqual({
      status: 403,
      message: "You cannot consume this service",
    });
    expect(GATEWAY_REFUSAL.noKey).toEqual({
      status: 401,
      message: "No API key found in request",
    });
  });

  test("rehearsal.sh knows --auth-gateway closed and refuses any other value", async () => {
    const r = await run(goodEnv({}), ["--auth-gateway", "open"]);
    expect(r.code).toBe(2);
    expect(r.out).toContain('--auth-gateway takes "closed"');
  });
});
