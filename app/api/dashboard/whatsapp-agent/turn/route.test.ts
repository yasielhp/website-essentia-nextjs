import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import { NextRequest } from "next/server";
import { agentHarness, TOKEN } from "@/lib/whatsapp/agent/agent-harness";
import { createRateLimiter } from "@/lib/campaigns/rate-limit";
import { fakeAgentDb } from "@/lib/whatsapp/agent/fake-agent-db";
import type { AgentModel, ModelResult } from "@/lib/whatsapp/agent/types";

/**
 * The turn route, run for real (the request parsing, the role check, the
 * playground behind it) with the session check, the database and the MODEL
 * replaced. It pins who gets in (an administrator with a bearer token, and
 * nobody else, however they fail to be one), what a body may hold, what comes
 * back, and the HTTP status of each way a turn can end. `fetch` is a trap that
 * throws: nothing here can call Anthropic, Meta or anybody else.
 */

const h = agentHarness();
const realFetch = globalThis.fetch;
let savedKey: string | undefined;
let savedCap: string | undefined;
let realModel: typeof import("@/lib/whatsapp/agent/model");
let configured = true;
let modelCalls = 0;
let nextAnswer: () => ModelResult = () => replyOk("Hola, soy el asistente.");

const fakeModel: AgentModel = {
  id: "claude-opus-5-5",
  async complete() {
    modelCalls++;
    return nextAnswer();
  },
};

const replyOk = (text: string): ModelResult => ({
  ok: true,
  response: {
    content: [{ type: "text", text }],
    stopReason: "end_turn",
    stopCategory: null,
    model: "claude-opus-5-5",
    attempts: [
      {
        model: "claude-opus-5-5",
        usage: {
          inputTokens: 1000,
          cacheReadTokens: 4000,
          cacheWriteTokens: 0,
          outputTokens: 100,
        },
      },
    ],
    fellBack: false,
  },
});

let route: typeof import("./route");
let playground: typeof import("@/lib/whatsapp/agent/playground");

beforeAll(async () => {
  globalThis.fetch = (() => {
    throw new Error("the network is forbidden in these tests");
  }) as unknown as typeof fetch;
  savedKey = process.env.ANTHROPIC_API_KEY;
  savedCap = process.env.AGENT_PLAYGROUND_DAILY_CAP_CENTS;
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.AGENT_PLAYGROUND_DAILY_CAP_CENTS;
  await h.install();
  realModel = { ...(await import("@/lib/whatsapp/agent/model")) };
  mock.module("@/lib/whatsapp/agent/model", () => ({
    ...realModel,
    createAnthropicModel: () => fakeModel,
    // No key is stored in these tests' database: the server's own decides.
    agentApiKeyFromEnv: () => (configured ? "sk-ant-test-key" : null),
  }));
  playground = await import("@/lib/whatsapp/agent/playground");
  route = await import("./route");
});
afterAll(() => {
  mock.module("@/lib/whatsapp/agent/model", () => realModel);
  h.uninstall();
  globalThis.fetch = realFetch;
  if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = savedKey;
  if (savedCap === undefined)
    delete process.env.AGENT_PLAYGROUND_DAILY_CAP_CENTS;
  else process.env.AGENT_PLAYGROUND_DAILY_CAP_CENTS = savedCap;
});

beforeEach(() => {
  h.reset({ contacts: [] });
  configured = true;
  modelCalls = 0;
  nextAnswer = () => replyOk("Hola, soy el asistente.");
  delete process.env.AGENT_PLAYGROUND_DAILY_CAP_CENTS;
});
afterEach(() => expect(playground.turnsRunning()).toBe(0));

const URL_OF_THE_ROUTE = "http://localhost/api/dashboard/whatsapp-agent/turn";

function post(body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest(URL_OF_THE_ROUTE, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}
const asAdmin = { authorization: `Bearer ${TOKEN}` };

async function startSession() {
  const reply = await playground.startSessionCore(
    TOKEN,
    { persona: { kind: "fictional" }, source: "draft" },
    { sessionLimiter: createRateLimiter({ max: 100, windowMs: 60_000 }) },
  );
  if (!reply.ok) throw new Error(`could not start: ${reply.error}`);
  return reply.session.id;
}

const json = async (response: Response) => response.json();

describe("who gets in", () => {
  const FORBIDDEN = { ok: false, error: "forbidden" };

  test("with no Authorization header: 401, `forbidden`, not cached, and nothing is read", async () => {
    const response = await route.POST(post({ sessionId: "x", text: "hola" }));
    expect(response.status).toBe(401);
    expect(await json(response)).toEqual(FORBIDDEN);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(h.store.log).toEqual([]);
    expect(modelCalls).toBe(0);
  });

  test("a cookie is not a bearer token: the route has no cookie fallback", async () => {
    const response = await route.POST(
      post(
        { sessionId: "x", text: "hola" },
        { cookie: `essentia_access_token=${TOKEN}` },
      ),
    );
    expect(response.status).toBe(401);
    expect(await json(response)).toEqual(FORBIDDEN);
  });

  test.each(["staff", "partner", "client"])(
    "a %s: 403 with the same body, and nothing is read or called",
    async (role) => {
      h.role = role;
      const response = await route.POST(
        post({ sessionId: "x", text: "hola" }, asAdmin),
      );
      expect(response.status).toBe(403);
      expect(await json(response)).toEqual(FORBIDDEN);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(h.store.log).toEqual([]);
      expect(modelCalls).toBe(0);
    },
  );

  test("a token the server does not recognise: 401", async () => {
    h.role = null;
    const response = await route.POST(
      post({ sessionId: "x", text: "hola" }, asAdmin),
    );
    expect(response.status).toBe(401);
    expect(await json(response)).toEqual(FORBIDDEN);
  });

  test("the role is judged BEFORE the body is read: a broken body from a stranger is `forbidden`, not `invalid`", async () => {
    const response = await route.POST(
      post("{not json", { authorization: "Bearer " }),
    );
    expect(response.status).toBe(401);
    expect(await json(response)).toEqual(FORBIDDEN);
  });

  test("it asks for administrators and for nobody else", async () => {
    await route.POST(post({}, asAdmin));
    expect(h.asked[0]).toEqual({ token: TOKEN, allowed: ["admin"] });
  });

  test("only POST exists, and the platform may run it for a minute", () => {
    expect(route.maxDuration).toBe(60);
    expect(Object.keys(route).sort()).toEqual(["POST", "maxDuration"]);
  });
});

describe("what the body may hold", () => {
  test.each([
    ["not json", "{nope"],
    ["empty", ""],
    ["an array", "[]"],
    ["null", "null"],
    ["a string", '"hola"'],
    ["no text", { sessionId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee" }],
    [
      "an unknown key",
      {
        sessionId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
        text: "hola",
        source: "published",
      },
    ],
    ["a session that is no uuid", { sessionId: "1", text: "hola" }],
    [
      "an empty text",
      { sessionId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", text: "" },
    ],
    [
      "a text over 4096 characters",
      {
        sessionId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
        text: "a".repeat(4097),
      },
    ],
    [
      "a body far over any message",
      `{"sessionId":"x","text":"${"a".repeat(70_000)}"}`,
    ],
  ])("%s: 400 `invalid`, and the model is not called", async (_name, body) => {
    const response = await route.POST(post(body, asAdmin));
    expect(response.status).toBe(400);
    expect(await json(response)).toEqual({ ok: false, error: "invalid" });
    expect(modelCalls).toBe(0);
  });
});

describe("a turn", () => {
  test("200 with the agent's line, its trace and usage; the conversation is written; not cached", async () => {
    const sessionId = await startSession();
    const response = await route.POST(
      post({ sessionId, text: "Hola" }, asAdmin),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await json(response);
    expect(body).toMatchObject({
      ok: true,
      message: { index: 1, text: "Hola, soy el asistente." },
      clientIndex: 0,
      usage: { turns: 1, turnsLeft: 29, dailyCapCents: 500 },
    });
    expect(Object.keys(body).sort()).toEqual([
      "clientIndex",
      "message",
      "ok",
      "trace",
      "usage",
    ]);
    expect(body.trace.iterations).toHaveLength(1);
    expect(body.usage.costCents).toBeGreaterThan(0);
    expect(modelCalls).toBe(1);
    expect(h.store.tables.whatsapp_agent_playground_sessions![0]).toMatchObject(
      { turns: 1 },
    );
  });

  test("a conversation that is not there: 404", async () => {
    const response = await route.POST(
      post(
        { sessionId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", text: "hola" },
        asAdmin,
      ),
    );
    expect(response.status).toBe(404);
    expect(await json(response)).toEqual({ ok: false, error: "not_found" });
  });

  test("no key for the model: 503 `not_configured`, said before anything but the stored key is read", async () => {
    const sessionId = await startSession();
    configured = false;
    const before = h.store.log.length;
    const response = await route.POST(
      post({ sessionId, text: "hola" }, asAdmin),
    );
    expect(response.status).toBe(503);
    expect(await json(response)).toEqual({
      ok: false,
      error: "not_configured",
    });
    expect(h.store.log.slice(before).map((query) => query.table)).toEqual([
      "whatsapp_agent_api_keys",
    ]);
  });

  test("the day's cap: 429 `daily_cap`", async () => {
    const sessionId = await startSession();
    process.env.AGENT_PLAYGROUND_DAILY_CAP_CENTS = "0.0001";
    h.store.tables.whatsapp_agent_playground_sessions![0]!.cost_cents = 1;
    const response = await route.POST(
      post({ sessionId, text: "hola" }, asAdmin),
    );
    expect(response.status).toBe(429);
    expect(await json(response)).toEqual({ ok: false, error: "daily_cap" });
    expect(modelCalls).toBe(0);
  });

  test("the thirty-turn limit: 409 `turn_limit`", async () => {
    const sessionId = await startSession();
    h.store.tables.whatsapp_agent_playground_sessions![0]!.turns = 30;
    const response = await route.POST(
      post({ sessionId, text: "hola" }, asAdmin),
    );
    expect(response.status).toBe(409);
    expect(await json(response)).toEqual({ ok: false, error: "turn_limit" });
  });

  test("a prompt edited since the conversation began: 409 `prompt_changed`", async () => {
    const sessionId = await startSession();
    const prompts = await import("@/lib/whatsapp/agent/prompts");
    await prompts.savePromptDraftCore(TOKEN, {
      body: "Otro texto.",
      expected: { draftVersion: null, draftUpdatedAt: null, latestVersion: 0 },
    });
    const response = await route.POST(
      post({ sessionId, text: "hola" }, asAdmin),
    );
    expect(response.status).toBe(409);
    expect(await json(response)).toEqual({
      ok: false,
      error: "prompt_changed",
    });
  });

  test("a model that fails after spending: 502, with the trace, what was written and what it cost, and the conversation unchanged", async () => {
    const sessionId = await startSession();
    nextAnswer = () => ({
      ok: true,
      response: {
        content: [{ type: "text", text: "cut" }],
        stopReason: "max_tokens",
        stopCategory: null,
        model: "claude-opus-5-5",
        attempts: [
          {
            model: "claude-opus-5-5",
            usage: {
              inputTokens: 1000,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
              outputTokens: 4000,
            },
          },
        ],
        fellBack: false,
      },
    });
    const response = await route.POST(
      post({ sessionId, text: "hola" }, asAdmin),
    );
    expect(response.status).toBe(502);
    const body = await json(response);
    expect(body).toMatchObject({
      ok: false,
      error: "max_tokens",
      partialText: "cut",
    });
    expect(body.usage.costCents).toBeGreaterThan(0);
    expect(body.trace.iterations).toHaveLength(1);
    const row = h.store.tables.whatsapp_agent_playground_sessions![0]!;
    expect(row.transcript).toEqual([]);
    expect(row.cost_cents).toBeCloseTo(body.usage.costCents, 10);
  });

  test("a model that is down: 502 `model_error`, and a database that is down: 500 `failed`, with none of its words", async () => {
    const sessionId = await startSession();
    nextAnswer = () => ({ ok: false, error: "overloaded" });
    let response = await route.POST(post({ sessionId, text: "hola" }, asAdmin));
    expect(response.status).toBe(502);
    expect(await json(response)).toMatchObject({
      ok: false,
      error: "model_error",
    });

    h.store = fakeAgentDb(h.store.tables, {
      answer: (table) =>
        table === "whatsapp_agent_playground_sessions"
          ? {
              data: null,
              error: { code: "XX000", message: "secret column name" },
            }
          : undefined,
    });
    response = await route.POST(post({ sessionId, text: "hola" }, asAdmin));
    expect(response.status).toBe(500);
    const text = JSON.stringify(await json(response));
    expect(text).toContain("failed");
    expect(text).not.toContain("secret");
  });
});
