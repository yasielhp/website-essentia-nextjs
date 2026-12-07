import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { limitsText } from "./limits";
import {
  agentApiKeyFromEnv,
  agentModelId,
  buildMessageParams,
  checkApiKey,
  createAnthropicModel,
  DEFAULT_AGENT_MODEL,
  FALLBACK_BETA,
  MAX_OUTPUT_TOKENS,
  MAX_REQUEST_TOKENS,
} from "./model";
import { assemblePrompt, systemBlocks } from "./prompt";
import { createAgentTools } from "./tools";
import type { ModelRequest } from "./types";

/**
 * `model.ts` against a fake network. No test here can reach Anthropic: the SDK
 * is handed a `fetch` that answers from a script, and `globalThis.fetch` is
 * replaced by one that THROWS for the length of the file, so a call that went
 * around the injected one fails the test loudly instead of being made.
 *
 * The environment is cleaned too: a key, a token or a profile of the machine
 * the tests run on must not decide anything here.
 */
const ENV = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_PROFILE",
  "ANTHROPIC_BASE_URL",
  "WHATSAPP_AGENT_MODEL",
] as const;

const realFetch = globalThis.fetch;
const savedEnv: Record<string, string | undefined> = {};

beforeAll(() => {
  globalThis.fetch = (async () => {
    throw new Error("a test tried to use the real network");
  }) as unknown as typeof fetch;
});
afterAll(() => {
  globalThis.fetch = realFetch;
});
beforeEach(() => {
  for (const name of ENV) {
    savedEnv[name] = process.env[name];
    delete process.env[name];
  }
});
afterEach(() => {
  for (const name of ENV) {
    if (savedEnv[name] === undefined) delete process.env[name];
    else process.env[name] = savedEnv[name];
  }
});

type Seen = { url: string; headers: Headers; body: Record<string, unknown> };

function fakeNetwork(
  respond: (seen: Seen) => Response = () => Response.json(message()),
): { fetch: typeof fetch; seen: Seen[] } {
  const seen: Seen[] = [];
  const fake = async (input: RequestInfo | URL, init?: RequestInit) => {
    const entry: Seen = {
      url: String(input),
      headers: new Headers(init?.headers as HeadersInit),
      body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
    };
    seen.push(entry);
    return respond(entry);
  };
  return { fetch: fake as unknown as typeof fetch, seen };
}

/** A Messages API answer, with only what a test says different. */
function message(over: Record<string, unknown> = {}) {
  return {
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-opus-5-5",
    content: [{ type: "text", text: "Hola" }],
    stop_reason: "end_turn",
    stop_sequence: null,
    stop_details: null,
    usage: {
      input_tokens: 600,
      output_tokens: 40,
      cache_read_input_tokens: 4000,
      cache_creation_input_tokens: 0,
      iterations: null,
    },
    ...over,
  };
}

const failure = (status: number, kind: string) => () =>
  new Response(
    JSON.stringify({
      type: "error",
      error: { type: kind, message: "SECRET provider text about the request" },
    }),
    {
      status,
      headers: {
        "content-type": "application/json",
        "x-should-retry": "false",
      },
    },
  );

const prompt = assemblePrompt({
  editable: "Texto del centro.",
  context: {
    now: new Date("2026-12-07T10:00:00Z"),
    clientLocale: "es",
    knownContact: false,
  },
});

const tools = createAgentTools({
  listSessionTypes: async () => [],
  availability: async () => ({}),
  readBookings: async () => [],
  siteUrl: () => "https://example.test",
}).map((tool) => ({
  name: tool.name,
  description: tool.description,
  inputSchema: tool.inputSchema,
}));

const REQUEST: ModelRequest = {
  system: systemBlocks(prompt),
  tools,
  messages: [{ role: "user", content: "Hola" }],
};

const noLog = () => {};

describe("without a key", () => {
  test("the agent is not configured, and a call says so without throwing or calling out", async () => {
    expect(agentApiKeyFromEnv()).toBeNull();
    const net = fakeNetwork();
    const model = createAnthropicModel({ fetch: net.fetch, log: noLog });
    expect(await model.complete(REQUEST)).toEqual({
      ok: false,
      error: "not_configured",
    });
    expect(net.seen).toEqual([]);
  });

  test("a blank key is no key", async () => {
    process.env.ANTHROPIC_API_KEY = "   ";
    expect(agentApiKeyFromEnv()).toBeNull();
  });

  test("another credential of the machine does not stand in for the key", async () => {
    process.env.ANTHROPIC_AUTH_TOKEN = "a-token-of-somebody";
    process.env.ANTHROPIC_PROFILE = "work";
    const net = fakeNetwork();
    const result = await createAnthropicModel({
      fetch: net.fetch,
      log: noLog,
    }).complete(REQUEST);
    expect(result).toEqual({ ok: false, error: "not_configured" });
    expect(net.seen).toEqual([]);
  });

  test("a key in the environment is read when the call is made", async () => {
    const net = fakeNetwork();
    const model = createAnthropicModel({ fetch: net.fetch, log: noLog });
    expect((await model.complete(REQUEST)).ok).toBe(false);
    process.env.ANTHROPIC_API_KEY = "sk-env-key";
    expect(agentApiKeyFromEnv()).toBe("sk-env-key");
    expect((await model.complete(REQUEST)).ok).toBe(true);
    expect(net.seen).toHaveLength(1);
    expect(
      net.seen[0]!.headers.get("authorization") ??
        net.seen[0]!.headers.get("x-api-key"),
    ).toContain("sk-env-key");
  });
});

describe("the request that goes out", () => {
  async function sent(over: Partial<ModelRequest> = {}, model?: string) {
    const net = fakeNetwork();
    await createAnthropicModel({
      apiKey: "sk-test",
      fetch: net.fetch,
      log: noLog,
      ...(model ? { model } : {}),
    }).complete({ ...REQUEST, ...over });
    expect(net.seen).toHaveLength(1);
    return net.seen[0]!;
  }

  test("it is the default model, at low effort, with room for the thinking", async () => {
    const { body, url } = await sent();
    expect(url).toContain("/v1/messages");
    expect(DEFAULT_AGENT_MODEL).toBe("claude-opus-5-5");
    expect(body.model).toBe("claude-opus-5-5");
    expect(body.output_config).toEqual({ effort: "low" });
    expect(body.max_tokens).toBe(MAX_OUTPUT_TOKENS);
    expect(MAX_OUTPUT_TOKENS).toBeGreaterThanOrEqual(2048);
    expect(body.stream).toBeUndefined();
  });

  test("a request that has to write a whole prompt may ask for more room, inside a fixed top", async () => {
    // Absent, or nonsense: the default.
    for (const maxTokens of [undefined, 0, -5, Number.NaN]) {
      const { body } = await sent({ maxTokens });
      expect(body.max_tokens).toBe(MAX_OUTPUT_TOKENS);
    }
    // Its own ceiling, never under the default and never over the top.
    expect((await sent({ maxTokens: 12_000 })).body.max_tokens).toBe(12_000);
    expect((await sent({ maxTokens: 100 })).body.max_tokens).toBe(
      MAX_OUTPUT_TOKENS,
    );
    expect((await sent({ maxTokens: 10_000_000 })).body.max_tokens).toBe(
      MAX_REQUEST_TOKENS,
    );
    // The top is under what a non-streaming request can run in ten minutes.
    expect(MAX_REQUEST_TOKENS).toBeLessThan(21_000);
  });

  test("thinking is left out and no tool choice is forced: both are a 400 on this model", async () => {
    const { body } = await sent();
    expect(body).not.toHaveProperty("thinking");
    expect(body).not.toHaveProperty("tool_choice");
    // And no sampling knobs, which this model refuses too.
    for (const key of ["temperature", "top_p", "top_k"]) {
      expect(body).not.toHaveProperty(key);
    }
  });

  test("the tools are strict, with the schemas the loop declared", async () => {
    const { body } = await sent();
    const sentTools = body.tools as {
      name: string;
      strict: boolean;
      input_schema: { additionalProperties: boolean };
    }[];
    expect(sentTools.map((t) => t.name)).toEqual(tools.map((t) => t.name));
    for (const tool of sentTools) {
      expect(tool.strict).toBe(true);
      expect(tool.input_schema.additionalProperties).toBe(false);
    }
  });

  test("one cache breakpoint, at the end of the stable block: the limits, then the editable text", async () => {
    const { body } = await sent();
    const system = body.system as {
      text: string;
      cache_control?: { type: string };
    }[];
    expect(system).toHaveLength(2);
    expect(system[0]!.cache_control).toEqual({ type: "ephemeral" });
    expect(system[0]!.text.startsWith(limitsText("es"))).toBe(true);
    expect(system[0]!.text).toContain("Texto del centro.");
    // The date lives AFTER the breakpoint, never in the cached prefix.
    expect(system[1]!.cache_control).toBeUndefined();
    expect(system[1]!.text).toContain("diciembre de 2026");
    expect(system[0]!.text).not.toContain("2026");
    const breakpoints = JSON.stringify(body).split("cache_control").length - 1;
    expect(breakpoints).toBe(1);
  });

  test("the refusal fallback is on: the beta header and `fallbacks: default`", async () => {
    const { body, headers } = await sent();
    expect(body.fallbacks).toBe("default");
    expect(headers.get("anthropic-beta")).toContain(FALLBACK_BETA);
    expect(FALLBACK_BETA).toBe("server-side-fallback-2026-07-01");
  });

  test("a model with no server-side fallback is sent without it", async () => {
    const { body, headers } = await sent({}, "claude-haiku-5-5");
    expect(body.model).toBe("claude-haiku-5-5");
    expect(body).not.toHaveProperty("fallbacks");
    expect(headers.get("anthropic-beta") ?? "").not.toContain("fallback");
  });

  test("a call with no tools sends none", () => {
    expect(
      buildMessageParams(DEFAULT_AGENT_MODEL, { ...REQUEST, tools: [] }),
    ).not.toHaveProperty("tools");
  });

  test("the per-attempt time limit is honoured: a network that never answers is a timeout", async () => {
    let attempts = 0;
    const hangs = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      attempts++;
      // A real network gives up when the SDK aborts; so does this one.
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        );
      });
    }) as unknown as typeof fetch;
    const started = Date.now();
    const result = await createAnthropicModel({
      apiKey: "sk-test",
      fetch: hangs,
      log: noLog,
    }).complete({ ...REQUEST, timeoutMs: 40 });
    expect(result).toEqual({ ok: false, error: "timeout" });
    // The attempt and its one retry, each cut at 40 ms, not at the SDK's 10 minutes.
    expect(attempts).toBe(2);
    expect(Date.now() - started).toBeLessThan(5000);
  });

  test("the conversation: text, thinking handed back untouched, tool calls and their results", async () => {
    const thinking = { type: "thinking", thinking: "", signature: "sig-9" };
    const fallbackMarker = {
      type: "fallback",
      from: { model: "claude-opus-5-5" },
      to: { model: "claude-opus-5" },
    };
    const { body } = await sent({
      messages: [
        { role: "user", content: "¿Qué tratamientos hay?" },
        {
          role: "assistant",
          content: [
            { type: "opaque", raw: fallbackMarker },
            { type: "opaque", raw: thinking },
            { type: "text", text: "" },
            { type: "text", text: "Miro." },
            {
              type: "tool_use",
              id: "toolu_1",
              name: "list_services",
              input: {},
            },
          ],
        },
        {
          role: "user",
          content: [
            {
              type: "tool_result",
              toolUseId: "toolu_1",
              content: "{}",
              isError: false,
            },
            {
              type: "tool_result",
              toolUseId: "toolu_2",
              content: "{}",
              isError: true,
            },
          ],
        },
      ],
    });
    expect(body.messages).toEqual([
      { role: "user", content: "¿Qué tratamientos hay?" },
      {
        role: "assistant",
        content: [
          fallbackMarker,
          thinking,
          { type: "text", text: "Miro." },
          { type: "tool_use", id: "toolu_1", name: "list_services", input: {} },
        ],
      },
      {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "toolu_1", content: "{}" },
          {
            type: "tool_result",
            tool_use_id: "toolu_2",
            content: "{}",
            is_error: true,
          },
        ],
      },
    ]);
  });

  test("the model's id may be another priced one, never an unknown one", () => {
    expect(agentModelId()).toBe("claude-opus-5-5");
    process.env.WHATSAPP_AGENT_MODEL = "claude-sonnet-5-5";
    expect(agentModelId()).toBe("claude-sonnet-5-5");
    process.env.WHATSAPP_AGENT_MODEL = "gpt-whatever";
    expect(agentModelId()).toBe("claude-opus-5-5");
    process.env.WHATSAPP_AGENT_MODEL = "  ";
    expect(agentModelId()).toBe("claude-opus-5-5");
    expect(createAnthropicModel({ apiKey: "k" }).id).toBe("claude-opus-5-5");
  });
});

describe("the answer", () => {
  async function ask(answer: Record<string, unknown>) {
    const net = fakeNetwork(() => Response.json(answer));
    return createAnthropicModel({
      apiKey: "sk-test",
      fetch: net.fetch,
      log: noLog,
    }).complete(REQUEST);
  }

  test("text, a tool call and the thinking (kept opaque) are told apart, with the four lines of tokens", async () => {
    const thinking = { type: "thinking", thinking: "", signature: "sig-1" };
    const result = await ask(
      message({
        content: [
          thinking,
          { type: "text", text: "Miro." },
          {
            type: "tool_use",
            id: "toolu_1",
            name: "list_services",
            input: { a: 1 },
          },
        ],
        stop_reason: "tool_use",
        usage: {
          input_tokens: 700,
          output_tokens: 90,
          cache_read_input_tokens: 4000,
          cache_creation_input_tokens: 300,
          iterations: null,
        },
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { response } = result;
    expect(response.stopReason).toBe("tool_use");
    expect(response.content).toEqual([
      { type: "opaque", raw: expect.objectContaining(thinking) },
      { type: "text", text: "Miro." },
      {
        type: "tool_use",
        id: "toolu_1",
        name: "list_services",
        input: { a: 1 },
      },
    ]);
    expect(response.model).toBe("claude-opus-5-5");
    expect(response.fellBack).toBe(false);
    expect(response.attempts).toEqual([
      {
        model: "claude-opus-5-5",
        usage: {
          inputTokens: 700,
          cacheReadTokens: 4000,
          cacheWriteTokens: 300,
          outputTokens: 90,
        },
      },
    ]);
  });

  test("every stop reason has its word, and one we do not know is `other`", async () => {
    for (const [reason, word] of [
      ["end_turn", "end_turn"],
      ["tool_use", "tool_use"],
      ["max_tokens", "max_tokens"],
      ["refusal", "refusal"],
      ["pause_turn", "pause_turn"],
      ["stop_sequence", "stop_sequence"],
      ["model_context_window_exceeded", "other"],
    ] as const) {
      const result = await ask(message({ stop_reason: reason }));
      expect(result.ok ? result.response.stopReason : "failed").toBe(word);
    }
  });

  test("a refusal reports its category, and is a result, not an error", async () => {
    const result = await ask(
      message({
        content: [],
        stop_reason: "refusal",
        stop_details: { type: "refusal", category: "cyber", explanation: null },
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.response.stopReason).toBe("refusal");
    expect(result.response.stopCategory).toBe("cyber");
    expect(result.response.content).toEqual([]);
  });

  test("a request that fell back is billed for every attempt, each on its own model", async () => {
    const result = await ask(
      message({
        model: "claude-opus-5",
        content: [
          {
            type: "fallback",
            from: { model: "claude-opus-5-5" },
            to: { model: "claude-opus-5" },
          },
          { type: "text", text: "Hola desde el otro modelo." },
        ],
        usage: {
          // Only the attempt that produced the message.
          input_tokens: 5000,
          output_tokens: 80,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
          iterations: [
            {
              type: "message",
              model: "claude-opus-5-5",
              input_tokens: 5000,
              output_tokens: 6,
              cache_read_input_tokens: 0,
              cache_creation_input_tokens: 0,
            },
            {
              type: "fallback_message",
              model: "claude-opus-5",
              input_tokens: 5000,
              output_tokens: 80,
              cache_read_input_tokens: 0,
              cache_creation_input_tokens: 0,
            },
          ],
        },
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.response.fellBack).toBe(true);
    expect(result.response.model).toBe("claude-opus-5");
    expect(result.response.attempts.map((a) => a.model)).toEqual([
      "claude-opus-5-5",
      "claude-opus-5",
    ]);
    expect(result.response.attempts.map((a) => a.usage.outputTokens)).toEqual([
      6, 80,
    ]);
    // The marker of the switch is kept, to be handed back where it was.
    expect(result.response.content[0]).toEqual({
      type: "opaque",
      raw: expect.objectContaining({ type: "fallback" }),
    });
  });

  test("whatever the API bills counts toward the cap, whatever the kind of entry: none is dropped", async () => {
    const entry = (type: string, over: Record<string, unknown> = {}) => ({
      type,
      input_tokens: 1000,
      output_tokens: 10,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
      ...over,
    });
    const result = await ask(
      message({
        usage: {
          input_tokens: 1000,
          output_tokens: 10,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
          iterations: [
            // Not asked for by this agent, billed all the same.
            entry("compaction"),
            entry("advisor_message", { model: "claude-opus-5" }),
            // A declined attempt names no model: it is priced at the answerer's.
            entry("message", { model: null }),
            entry("message", { model: "claude-opus-5-5" }),
          ],
        },
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.response.attempts.map((a) => a.model)).toEqual([
      "claude-opus-5-5",
      "claude-opus-5",
      "claude-opus-5-5",
      "claude-opus-5-5",
    ]);
    expect(
      result.response.attempts.reduce((n, a) => n + a.usage.inputTokens, 0),
    ).toBe(4000);
  });
});

describe("what goes wrong comes back as a word of ours", () => {
  async function failWith(respond: () => Response) {
    const net = fakeNetwork(respond);
    const result = await createAnthropicModel({
      apiKey: "sk-test",
      fetch: net.fetch,
      log: noLog,
    }).complete(REQUEST);
    return result;
  }

  test("the status decides, and the provider's own text never comes out", async () => {
    for (const [status, kind, word] of [
      [401, "authentication_error", "unauthorized"],
      [403, "permission_error", "unauthorized"],
      [429, "rate_limit_error", "rate_limited"],
      [529, "overloaded_error", "overloaded"],
      [400, "invalid_request_error", "bad_request"],
      [500, "api_error", "failed"],
    ] as const) {
      const result = await failWith(failure(status, kind));
      expect(result).toEqual({ ok: false, error: word });
      expect(JSON.stringify(result)).not.toContain("SECRET");
    }
  });

  test("a network that fails is a failure, not an exception", async () => {
    const model = createAnthropicModel({
      apiKey: "sk-test",
      log: noLog,
      fetch: (async () => {
        throw new TypeError("fetch failed: ECONNRESET to 10.0.0.1");
      }) as unknown as typeof fetch,
    });
    const result = await model.complete(REQUEST);
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain("10.0.0.1");
  });

  test("a failure is logged by kind and status only", async () => {
    const lines: string[] = [];
    const net = fakeNetwork(failure(429, "rate_limit_error"));
    await createAnthropicModel({
      apiKey: "sk-test",
      fetch: net.fetch,
      log: (line) => lines.push(line),
    }).complete({
      ...REQUEST,
      messages: [{ role: "user", content: "mi tarjeta es 4111111111111111" }],
    });
    expect(lines).toEqual(["model call failed: rate_limited (status 429)"]);
  });
});

describe("is a key accepted?", () => {
  /** A network that answers the list of models as `respond` says. */
  function modelsNetwork(respond: () => Response | Promise<Response>) {
    const seen: { url: string; method: string; headers: Headers }[] = [];
    const fake = async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push({
        url: String(input),
        method: init?.method ?? "GET",
        headers: new Headers(init?.headers as HeadersInit),
      });
      return respond();
    };
    return { fetch: fake as unknown as typeof fetch, seen };
  }
  /** The key a request carried, whichever of the two headers the SDK uses. */
  const keyOf = (headers: Headers) =>
    headers.get("x-api-key") ?? headers.get("authorization") ?? "";
  const failure = (status: number, type: string) =>
    Response.json(
      { type: "error", error: { type, message: "the provider's own words" } },
      { status },
    );

  test("it asks for the list of models with THAT key, a read that spends nothing, once", async () => {
    const net = modelsNetwork(() =>
      Response.json({
        data: [],
        has_more: false,
        first_id: null,
        last_id: null,
      }),
    );
    expect(
      await checkApiKey("sk-ant-the-key-typed", { fetch: net.fetch }),
    ).toBe("ok");
    expect(net.seen).toHaveLength(1);
    expect(net.seen[0]!.method.toUpperCase()).toBe("GET");
    expect(new URL(net.seen[0]!.url).pathname).toBe("/v1/models");
    expect(keyOf(net.seen[0]!.headers)).toContain("sk-ant-the-key-typed");
  });

  test("a key the provider does not know (401) is `rejected`", async () => {
    const net = modelsNetwork(() => failure(401, "authentication_error"));
    expect(await checkApiKey("sk-ant-a-wrong-key", { fetch: net.fetch })).toBe(
      "rejected",
    );
    expect(net.seen).toHaveLength(1);
  });

  test("anything else proves nothing: a refusal about something else, the provider down, no answer in time", async () => {
    for (const respond of [
      () => failure(403, "permission_error"),
      () => failure(429, "rate_limit_error"),
      () => failure(500, "api_error"),
      () => failure(529, "overloaded_error"),
    ]) {
      const net = modelsNetwork(respond);
      expect(await checkApiKey("sk-ant-some-key", { fetch: net.fetch })).toBe(
        "unknown",
      );
      // Not asked again: the save is waiting on it.
      expect(net.seen).toHaveLength(1);
    }
    const broken = modelsNetwork(() => {
      throw new Error("the network is down");
    });
    expect(await checkApiKey("sk-ant-some-key", { fetch: broken.fetch })).toBe(
      "unknown",
    );
    // A real network gives up when the SDK aborts; so does this one.
    const silent = (async (_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        );
      })) as unknown as typeof fetch;
    const started = Date.now();
    expect(
      await checkApiKey("sk-ant-some-key", { fetch: silent, timeoutMs: 30 }),
    ).toBe("unknown");
    expect(Date.now() - started).toBeLessThan(3000);
  });

  test("the environment's key never stands in for the one being checked", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-env-key";
    const net = modelsNetwork(() => failure(401, "authentication_error"));
    await checkApiKey("sk-ant-the-key-typed", { fetch: net.fetch });
    expect(keyOf(net.seen[0]!.headers)).toContain("sk-ant-the-key-typed");
    expect(keyOf(net.seen[0]!.headers)).not.toContain("sk-env-key");
  });
});
