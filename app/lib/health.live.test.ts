import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  LIVE,
  adminSql,
  authGatewayMode,
  createScratchSchema,
  dropScratchSchema,
  guardFetchToLocal,
  liveStack,
  mintJwt,
  waitForPostgrest,
  type GatewayMode,
  type LiveStack,
} from "@/lib/live-local";

/**
 * `GET /api/health` with its REAL probes against a real stack: both keys
 * right, the public key in the service slot, a key signed with another secret,
 * the service key in the public slot and an empty `service_settings`. Each
 * scenario runs the route in a child process (`health.live.child.ts`), because
 * the clients the probes use are memoised for the life of a process.
 * SKIPPED unless `SUPABASE_LIVE_LOCAL` is set; see `app/lib/live-local.ts`.
 *
 * Against GoTrue 2.186.0 and PostgREST 14.3: the auth admin list answers
 * 403 `not_admin` to a key that is not the service role's, and PostgREST
 * answers 401 PGRST301 to a key signed with another secret.
 */

type Answer = {
  status: number;
  body: { ok: boolean; failed?: string[] };
  log: string[];
};

describe.skipIf(!LIVE)("GET /api/health against a real stack", () => {
  let stack: LiveStack;
  let gateway: GatewayMode;
  let sql: ReturnType<typeof adminSql>;
  let restoreFetch: () => void;
  const wrongSecret = "another-secret-that-is-at-least-32-chars-long";

  async function run(keys: {
    anon?: string;
    service?: string;
  }): Promise<Answer> {
    const child = Bun.spawn({
      cmd: [process.execPath, "app/lib/health.live.child.ts"],
      cwd: join(import.meta.dir, "..", ".."),
      env: {
        PATH: process.env.PATH ?? "",
        HOME: process.env.HOME ?? "",
        SUPABASE_LIVE_LOCAL: "1",
        NEXT_PUBLIC_SUPABASE_URL: stack.apiUrl,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: keys.anon ?? stack.anonKey,
        SUPABASE_SERVICE_ROLE_KEY: keys.service ?? stack.serviceKey,
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [out, err] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    await child.exited;
    const line = out.trim().split("\n").pop() ?? "";
    try {
      return JSON.parse(line) as Answer;
    } catch {
      throw new Error(
        `the child did not answer: ${out.slice(0, 200)} ${err.slice(0, 300)}`,
      );
    }
  }

  beforeAll(async () => {
    stack = liveStack();
    restoreFetch = guardFetchToLocal();
    gateway = await authGatewayMode(stack);
    sql = adminSql(stack);
    await createScratchSchema(sql, stack);
    await waitForPostgrest(stack, "service_settings");
    await sql.unsafe(
      `INSERT INTO public.service_settings (title, active) VALUES ('Live health', true)`,
    );
  }, 120_000);

  afterAll(async () => {
    try {
      await dropScratchSchema(sql);
    } finally {
      await sql?.close();
      restoreFetch?.();
    }
  }, 60_000);

  test("both keys right: 200 { ok: true }", async () => {
    const answer = await run({});
    expect(answer.status).toBe(200);
    expect(answer.body).toEqual({ ok: true });
    expect(answer.log).toEqual([]);
  }, 60_000);

  test("the public key in the service slot: it reads the rows, but the auth admin list refuses it, so `service` fails and only `service` is named", async () => {
    const answer = await run({ service: stack.anonKey });
    expect(answer.status).toBe(503);
    expect(answer.body).toEqual({ ok: false, failed: ["service"] });
    expect(answer.log.join("\n")).toContain("the service read failed");
    // Who refuses the public key at the auth admin list: GoTrue itself on an
    // open gateway, the gateway (the public key is not in its `admin` group)
    // on a closed one. Either way the check fails, and the key is not in the log.
    expect(answer.log.join("\n")).toContain(
      gateway === "open"
        ? "User not allowed"
        : "You cannot consume this service",
    );
  }, 60_000);

  test("a key signed with another secret: PostgREST and GoTrue both refuse it", async () => {
    const forged = (role: string) =>
      mintJwt(
        stack,
        {
          role,
          iss: "supabase-demo",
          exp: Math.floor(Date.now() / 1000) + 3600,
        },
        { secret: wrongSecret },
      );
    const service = await run({ service: forged("service_role") });
    expect(service.status).toBe(503);
    expect(service.body).toEqual({ ok: false, failed: ["service"] });

    const anon = await run({ anon: forged("anon") });
    expect(anon.status).toBe(503);
    expect(anon.body).toEqual({ ok: false, failed: ["anon"] });

    const both = await run({
      anon: forged("anon"),
      service: forged("service_role"),
    });
    expect(both.body).toEqual({ ok: false, failed: ["service", "anon"] });
    // The reason is in the log and never in the answer.
    expect(JSON.stringify(both.body)).not.toContain("JWT");
  }, 120_000);

  test("the SERVICE key in the public slot is caught: it would pass every read, and it would end up in the browser bundle", async () => {
    const answer = await run({ anon: stack.serviceKey });
    expect(answer.status).toBe(503);
    expect(answer.body).toEqual({ ok: false, failed: ["anon"] });
    expect(answer.log.join("\n")).toContain("NEXT_PUBLIC_SUPABASE_ANON_KEY");
    // The key itself is never written to the log.
    expect(answer.log.join("\n")).not.toContain(stack.serviceKey);
  }, 60_000);

  test("an empty service_settings (a restore that did not finish): both reads answer nothing and both fail", async () => {
    await sql.unsafe(`DELETE FROM public.service_settings`);
    try {
      const answer = await run({});
      expect(answer.status).toBe(503);
      expect(answer.body).toEqual({ ok: false, failed: ["service", "anon"] });
      expect(answer.log.join("\n")).toContain("it answered no row");
    } finally {
      await sql.unsafe(
        `INSERT INTO public.service_settings (title, active) VALUES ('Live health', true)`,
      );
    }
  }, 60_000);

  test("only inactive rows: the service key reads one, the public key reads none (the policy shows the active ones), so only `anon` fails", async () => {
    await sql.unsafe(`UPDATE public.service_settings SET active = false`);
    try {
      const answer = await run({});
      expect(answer.status).toBe(503);
      expect(answer.body).toEqual({ ok: false, failed: ["anon"] });
    } finally {
      await sql.unsafe(`UPDATE public.service_settings SET active = true`);
    }
  }, 60_000);

  test("no table at all (the restore never ran): PGRST205 is a refusal, not a pass", async () => {
    await sql.unsafe(
      `ALTER TABLE public.service_settings RENAME TO live_service_settings_hidden`,
    );
    await sql.unsafe(`NOTIFY pgrst, 'reload schema'`);
    try {
      let answer: Answer | null = null;
      const until = Date.now() + 15_000;
      while (Date.now() < until) {
        answer = await run({});
        if (answer.status === 503) break;
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
      expect(answer?.body).toEqual({ ok: false, failed: ["service", "anon"] });
      expect(answer?.log.join("\n")).toContain("service_settings");
    } finally {
      await sql.unsafe(
        `ALTER TABLE public.live_service_settings_hidden RENAME TO service_settings`,
      );
      await sql.unsafe(`NOTIFY pgrst, 'reload schema'`);
      await waitForPostgrest(stack, "service_settings");
    }
  }, 120_000);
});
