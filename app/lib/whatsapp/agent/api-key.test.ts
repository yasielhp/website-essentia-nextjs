import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import { createRateLimiter } from "@/lib/campaigns/rate-limit";
import { ADMIN, agentHarness, OTHER_ADMIN, TOKEN } from "./agent-harness";
import type * as ApiKeyModule from "./api-key";
import { keyHint, readTypedKey } from "./api-key-shape";
import { openSecret, sealSecret } from "./key-cipher";
import type { KeyCheck } from "./model";

/**
 * The model's key as the centre keeps it: sealed in the database, typed and
 * replaced by an administrator on the agent's screen, and never sent back.
 * The cores run for real through their door, with the session check and the
 * database replaced; the provider is a function the test hands in, and
 * `globalThis.fetch` throws for the length of the file.
 *
 * What cannot be shown here: the real provider's verdict on a real key, and
 * the real database (the migration is run on PGlite by
 * `api-key-migration.test.ts`).
 */

const h = agentHarness();
let m: typeof ApiKeyModule;
let actions: typeof import("@/actions/whatsapp-agent");

const ENV = [
  "ANTHROPIC_API_KEY",
  "OAUTH_STATE_SECRET",
  "BOOKING_CLAIM_SECRET",
  "SUPABASE_SERVICE_ROLE_KEY",
] as const;
const saved: Record<string, string | undefined> = {};
const realFetch = globalThis.fetch;

const SECRET = "a-server-secret-for-these-tests";
const KEY = "sk-ant-api03-AAAAbbbbCCCCddddEEEEffff1234";
const OTHER_KEY = "sk-ant-api03-ZZZZyyyyXXXXwwwwVVVVuuuu9876";
const TABLE = "whatsapp_agent_api_keys";

beforeAll(async () => {
  for (const name of ENV) saved[name] = process.env[name];
  globalThis.fetch = (() => {
    throw new Error("the network is forbidden in these tests");
  }) as unknown as typeof fetch;
  await h.install();
  m = await import("./api-key");
  actions = await import("@/actions/whatsapp-agent");
});
afterAll(() => {
  h.uninstall();
  globalThis.fetch = realFetch;
  for (const name of ENV) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
});

let errors: ReturnType<typeof spyOn>;
beforeEach(() => {
  for (const name of ENV) delete process.env[name];
  process.env.OAUTH_STATE_SECRET = SECRET;
  h.reset();
  errors = spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => errors.mockRestore());

const rows = () => h.store.tables[TABLE] ?? [];
const accepts = (verdict: KeyCheck = "ok") => {
  const asked: string[] = [];
  return {
    asked,
    deps: {
      check: async (key: string) => {
        asked.push(key);
        return verdict;
      },
      limiter: createRateLimiter({ max: 100, windowMs: 60_000 }),
      now: () => new Date("2026-12-07T10:00:00.000Z"),
    },
  };
};
/** Everything that was logged, as one text. */
const logged = () => JSON.stringify(errors.mock.calls);

describe("the shape of a key", () => {
  test("a key of the API is kept as typed, without the spaces around it", () => {
    expect(readTypedKey(`  ${KEY}\n`)).toEqual({ ok: true, key: KEY });
  });

  test("nothing typed is `empty`; anything that is not a key of this provider is `not_a_key`", () => {
    expect(readTypedKey("   ")).toEqual({ ok: false, problem: "empty" });
    for (const wrong of [
      "sk-proj-abcdefghijklmnopqrstuvwxyz012345", // another provider's
      "sk-ant-short",
      "sk-ant-api03-with a space inside 0123456789",
      "sk-ant-admin01-AAAAbbbbCCCCddddEEEEffff1234", // manages, cannot call a model
      `sk-ant-${"a".repeat(500)}`,
      "sk-ant-api03-AAAAbbbbCCCC<script>ddddEEEE",
      42,
      null,
    ]) {
      expect(readTypedKey(wrong)).toEqual({ ok: false, problem: "not_a_key" });
    }
  });

  test("the hint is the last four characters and nothing more", () => {
    expect(keyHint(KEY)).toBe("1234");
  });
});

describe("sealing", () => {
  test("what is sealed opens with the same secret and context, and never looks like the key", () => {
    const sealed = sealSecret(KEY, SECRET, "anthropic");
    expect(sealed.startsWith("v1.")).toBe(true);
    expect(sealed).not.toContain(KEY);
    expect(sealed).not.toContain("sk-ant");
    expect(openSecret(sealed, [SECRET], "anthropic")).toBe(KEY);
  });

  test("two seals of the same key are different texts (a fresh nonce each time)", () => {
    expect(sealSecret(KEY, SECRET, "anthropic")).not.toBe(
      sealSecret(KEY, SECRET, "anthropic"),
    );
  });

  test("another secret, another context, a changed or cut text: `null`, never a throw", () => {
    const sealed = sealSecret(KEY, SECRET, "anthropic");
    expect(openSecret(sealed, ["another-secret"], "anthropic")).toBeNull();
    expect(openSecret(sealed, [], "anthropic")).toBeNull();
    expect(openSecret(sealed, [SECRET], "openai")).toBeNull();
    const parts = sealed.split(".");
    const flipped = [
      parts[0],
      parts[1],
      parts[2],
      Buffer.from("x".repeat(40)).toString("base64url"),
    ].join(".");
    expect(openSecret(flipped, [SECRET], "anthropic")).toBeNull();
    expect(openSecret(parts.slice(0, 3).join("."), [SECRET], "x")).toBeNull();
    expect(
      openSecret(sealed.replace("v1.", "v9."), [SECRET], "anthropic"),
    ).toBeNull();
    expect(openSecret("", [SECRET], "anthropic")).toBeNull();
    expect(openSecret(KEY, [SECRET], "anthropic")).toBeNull();
  });

  test("it opens with ANY of the candidate secrets: a secret added in front later does not lock the key out", () => {
    const sealed = sealSecret(KEY, "the-old-one", "anthropic");
    expect(openSecret(sealed, ["a-new-one", "the-old-one"], "anthropic")).toBe(
      KEY,
    );
  });
});

describe("who may ask", () => {
  const calls: [string, (token: string | null) => Promise<unknown>][] = [
    ["the status core", (t) => m.agentApiKeyStatusCore(t)],
    ["the status action", (t) => actions.getAgentApiKeyStatus(t)],
    ["the save core", (t) => m.saveAgentApiKeyCore(t, { key: KEY })],
    ["the save action", (t) => actions.saveAgentApiKey(t, { key: KEY })],
  ];

  test.each(calls)(
    "%s: no token is `forbidden`, and nothing is read or written",
    async (_name, call) => {
      expect(await call(null)).toEqual({ ok: false, error: "forbidden" });
      expect(h.store.log).toEqual([]);
    },
  );

  test.each(calls)(
    "a %s is `forbidden` for staff, a partner and a client, the same answer as no token",
    async (_name, call) => {
      for (const role of ["staff", "partner", "client"]) {
        h.role = role;
        expect(await call(TOKEN)).toEqual({ ok: false, error: "forbidden" });
      }
      expect(h.store.log).toEqual([]);
    },
  );
});

describe("saving a key", () => {
  test("it is stored SEALED, with its last four characters, who saved it and when; the answer never carries it", async () => {
    const provider = accepts();
    const reply = await m.saveAgentApiKeyCore(
      TOKEN,
      { key: ` ${KEY} ` },
      provider.deps,
    );
    expect(reply).toEqual({
      ok: true,
      status: {
        source: "stored",
        hint: "1234",
        updatedAt: "2026-12-07T10:00:00.000Z",
        unreadable: false,
      },
      verified: true,
    });
    expect(JSON.stringify(reply)).not.toContain(KEY);
    // The provider was asked about the key as it will be stored.
    expect(provider.asked).toEqual([KEY]);

    expect(rows()).toHaveLength(1);
    const row = rows()[0]!;
    expect(row.provider).toBe("anthropic");
    expect(row.hint).toBe("1234");
    expect(row.updated_by).toBe(ADMIN);
    expect(row.updated_at).toBe("2026-12-07T10:00:00.000Z");
    expect(JSON.stringify(row)).not.toContain(KEY);
    expect(openSecret(String(row.ciphertext), [SECRET], "anthropic")).toBe(KEY);
  });

  test("a second save REPLACES the first: one row, the new key, the new author", async () => {
    await m.saveAgentApiKeyCore(TOKEN, { key: KEY }, accepts().deps);
    h.userId = OTHER_ADMIN;
    const reply = await m.saveAgentApiKeyCore(
      TOKEN,
      { key: OTHER_KEY },
      accepts().deps,
    );
    expect(reply).toMatchObject({ ok: true, status: { hint: "9876" } });
    expect(rows()).toHaveLength(1);
    expect(rows()[0]!.updated_by).toBe(OTHER_ADMIN);
    expect(
      openSecret(String(rows()[0]!.ciphertext), [SECRET], "anthropic"),
    ).toBe(OTHER_KEY);
    // Nothing was deleted to get there.
    expect(
      h.store.log.some((query) =>
        query.chain.some((step) => step.name === "delete"),
      ),
    ).toBe(false);
  });

  test("a key the provider REFUSES is not saved, and the one there was stays", async () => {
    await m.saveAgentApiKeyCore(TOKEN, { key: KEY }, accepts().deps);
    const before = JSON.stringify(rows());
    expect(
      await m.saveAgentApiKeyCore(
        TOKEN,
        { key: OTHER_KEY },
        accepts("rejected").deps,
      ),
    ).toEqual({ ok: false, error: "rejected" });
    expect(JSON.stringify(rows())).toBe(before);
  });

  test("when nobody can tell (no answer in time) it is saved, and says it was not verified", async () => {
    const reply = await m.saveAgentApiKeyCore(
      TOKEN,
      { key: KEY },
      accepts("unknown").deps,
    );
    expect(reply).toMatchObject({ ok: true, verified: false });
    expect(rows()).toHaveLength(1);
  });

  test("what is not a key is `invalid` before the provider is asked or anything is written", async () => {
    for (const raw of [
      { key: "sk-proj-abcdefghijklmnopqrstuvwxyz012345" },
      { key: "" },
      { key: 42 },
      { key: KEY, provider: "openai" },
      { key: KEY, hint: "0000" },
      {},
      null,
      KEY,
    ]) {
      const provider = accepts();
      expect(await m.saveAgentApiKeyCore(TOKEN, raw, provider.deps)).toEqual({
        ok: false,
        error: "invalid",
      });
      expect(provider.asked).toEqual([]);
    }
    expect(rows()).toEqual([]);
  });

  test("a brake per administrator", async () => {
    const provider = accepts();
    const deps = {
      ...provider.deps,
      limiter: createRateLimiter({ max: 1, windowMs: 60_000 }),
    };
    expect((await m.saveAgentApiKeyCore(TOKEN, { key: KEY }, deps)).ok).toBe(
      true,
    );
    expect(
      await m.saveAgentApiKeyCore(TOKEN, { key: OTHER_KEY }, deps),
    ).toEqual({ ok: false, error: "rate_limited" });
    expect(provider.asked).toEqual([KEY]);
  });

  test("with no secret to seal it with, nothing is stored and the provider is not asked", async () => {
    delete process.env.OAUTH_STATE_SECRET;
    const provider = accepts();
    expect(
      await m.saveAgentApiKeyCore(TOKEN, { key: KEY }, provider.deps),
    ).toEqual({ ok: false, error: "failed" });
    expect(provider.asked).toEqual([]);
    expect(rows()).toEqual([]);
  });

  test("a database that refuses the write is `failed`, and neither the answer nor the log carries the key", async () => {
    h.reset({}, (table, kind) =>
      table === TABLE && kind === "upsert"
        ? {
            data: null,
            error: {
              code: "42501",
              message: "permission denied",
              details: `Failing row contains (anthropic, ${KEY})`,
            } as never,
          }
        : undefined,
    );
    const reply = await m.saveAgentApiKeyCore(
      TOKEN,
      { key: KEY },
      accepts().deps,
    );
    expect(reply).toEqual({ ok: false, error: "failed" });
    expect(logged()).not.toContain(KEY);
    expect(logged()).not.toContain("Failing row");
  });

  test("a provider that never answers ends the save as `timeout`, with nothing written", async () => {
    const reply = await m.saveAgentApiKeyCore(
      TOKEN,
      { key: KEY },
      {
        ...accepts().deps,
        check: () => new Promise<KeyCheck>(() => {}),
        deadlineMs: 30,
      },
    );
    expect(reply).toEqual({ ok: false, error: "timeout" });
    expect(rows()).toEqual([]);
  });
});

describe("what the screen is told", () => {
  test("nothing stored and no variable: `none`", async () => {
    expect(await m.agentApiKeyStatusCore(TOKEN)).toEqual({
      ok: true,
      status: {
        source: "none",
        hint: null,
        updatedAt: null,
        unreadable: false,
      },
    });
  });

  test("nothing stored, the server's variable set: `environment`, and no hint of that key", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-from-the-environment-0000";
    const reply = await m.agentApiKeyStatusCore(TOKEN);
    expect(reply).toEqual({
      ok: true,
      status: {
        source: "environment",
        hint: null,
        updatedAt: null,
        unreadable: false,
      },
    });
    expect(JSON.stringify(reply)).not.toContain("0000");
  });

  test("a stored key: `stored`, its last four characters and when, never the key or the sealed text", async () => {
    await m.saveAgentApiKeyCore(TOKEN, { key: KEY }, accepts().deps);
    const reply = await m.agentApiKeyStatusCore(TOKEN);
    expect(reply).toMatchObject({
      ok: true,
      status: { source: "stored", hint: "1234", unreadable: false },
    });
    const text = JSON.stringify(reply);
    expect(text).not.toContain(KEY);
    expect(text).not.toContain(String(rows()[0]!.ciphertext));
  });

  test("a stored key the server can no longer open is `unreadable`, and the variable serves meanwhile", async () => {
    await m.saveAgentApiKeyCore(TOKEN, { key: KEY }, accepts().deps);
    process.env.OAUTH_STATE_SECRET = "the-secret-was-rotated";
    expect(await m.agentApiKeyStatusCore(TOKEN)).toMatchObject({
      ok: true,
      status: { source: "none", hint: "1234", unreadable: true },
    });
    process.env.ANTHROPIC_API_KEY = "sk-ant-from-the-environment-0000";
    expect(await m.agentApiKeyStatusCore(TOKEN)).toMatchObject({
      ok: true,
      status: { source: "environment", hint: "1234", unreadable: true },
    });
  });

  test("a table that cannot be read (the migration not applied) is `none`, not a failure", async () => {
    h.reset({}, (table) =>
      table === TABLE
        ? {
            data: null,
            error: { code: "PGRST205", message: "no such table" },
          }
        : undefined,
    );
    expect(await m.agentApiKeyStatusCore(TOKEN)).toMatchObject({
      ok: true,
      status: { source: "none", hint: null },
    });
  });
});

describe("the key a call of the model goes out with", () => {
  /** `resolveAgentApiKey` as the playground calls it: inside the door. */
  async function resolved(): Promise<string | null> {
    const { asAdmin } = await import("./admin-call");
    const run = await asAdmin(TOKEN, 1_000, "a test", (call) =>
      m.resolveAgentApiKey(call),
    );
    if (!run.done) throw new Error(run.error);
    return run.value;
  }

  test("the stored key wins over the server's variable", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-from-the-environment-0000";
    await m.saveAgentApiKeyCore(TOKEN, { key: KEY }, accepts().deps);
    expect(await resolved()).toBe(KEY);
  });

  test("with none stored, the variable; with neither, none", async () => {
    expect(await resolved()).toBeNull();
    process.env.ANTHROPIC_API_KEY = "sk-ant-from-the-environment-0000";
    expect(await resolved()).toBe("sk-ant-from-the-environment-0000");
  });

  test("a stored key that does not open, or a table that cannot be read, falls back to the variable", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-from-the-environment-0000";
    await m.saveAgentApiKeyCore(TOKEN, { key: KEY }, accepts().deps);
    process.env.OAUTH_STATE_SECRET = "the-secret-was-rotated";
    expect(await resolved()).toBe("sk-ant-from-the-environment-0000");

    h.reset({}, (table) =>
      table === TABLE
        ? { data: null, error: { code: "PGRST205", message: "no such table" } }
        : undefined,
    );
    expect(await resolved()).toBe("sk-ant-from-the-environment-0000");
  });

  test("a key sealed under the service key still opens after a dedicated secret is set", async () => {
    delete process.env.OAUTH_STATE_SECRET;
    process.env.SUPABASE_SERVICE_ROLE_KEY = "the-service-key";
    await m.saveAgentApiKeyCore(TOKEN, { key: KEY }, accepts().deps);
    process.env.OAUTH_STATE_SECRET = "a-dedicated-secret-set-later";
    expect(await resolved()).toBe(KEY);
  });
});
