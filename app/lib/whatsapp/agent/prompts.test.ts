import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import { fakeAgentDb, type Answer } from "./fake-agent-db";
import {
  ADMIN,
  agentHarness,
  OTHER_ADMIN,
  promptRow,
  TOKEN,
} from "./agent-harness";
import {
  MAX_EDITABLE_PROMPT_CHARS,
  seedPromptBody,
  SEED_PROMPT_NOTE,
} from "./prompt";
import type * as PromptsModule from "./prompts";

/**
 * The editable prompt's versions, run for real (the cores through their
 * doors) with the session check and the database replaced. What is under
 * test: WHO may touch it (administrators only, whatever the other role, and
 * nothing is read or written for anybody else), WHAT may be written (plain
 * text of at most 20 000 characters and no key the screen was not given), that
 * two tabs cannot overwrite each other (compare-and-set on the instant the
 * screen read, and on the version number), that publishing never leaves
 * nothing live, and that a restore never overwrites.
 *
 * The database is `fake-agent-db.ts`: it refuses a row the migration's CHECKs
 * and UNIQUE keys would refuse, answers instants as Postgres does and keeps
 * what is written. What it cannot show: the real driver's error text.
 */

const h = agentHarness();
let m: typeof PromptsModule;
let actions: typeof import("@/actions/whatsapp-agent");

beforeAll(async () => {
  await h.install();
  m = await import("./prompts");
  actions = await import("@/actions/whatsapp-agent");
});
afterAll(() => h.uninstall());

/** A clock that moves one second at each call, so every write has its own instant. */
function ticking(start = "2026-12-07T10:00:00.000Z") {
  let at = Date.parse(start);
  return () => {
    const now = new Date(at);
    at += 1000;
    return now;
  };
}

const rows = () => h.store.tables.whatsapp_agent_prompts ?? [];
const byVersion = (version: number) =>
  rows().find((row) => row.version === version);

beforeEach(() => h.reset());

describe("who may touch the prompt", () => {
  const calls: [string, (token: string | null) => Promise<unknown>][] = [
    ["read", (token) => m.readPromptsCore(token)],
    ["read a version", (token) => m.getPromptVersionCore(token, 1)],
    [
      "save",
      (token) =>
        m.savePromptDraftCore(token, {
          body: "text",
          expected: {
            draftVersion: null,
            draftUpdatedAt: null,
            latestVersion: 0,
          },
        }),
    ],
    [
      "publish",
      (token) =>
        m.publishPromptCore(token, {
          expected: {
            draftVersion: 1,
            draftUpdatedAt: "2026-12-01T09:00:00.000Z",
            latestVersion: 1,
          },
        }),
    ],
    [
      "restore",
      (token) =>
        m.restorePromptCore(token, {
          version: 1,
          expected: {
            draftVersion: null,
            draftUpdatedAt: null,
            latestVersion: 1,
          },
        }),
    ],
    ["the read action", (token) => actions.getAgentPrompt(token)],
    ["the version action", (token) => actions.getAgentPromptVersion(token, 1)],
    [
      "the save action",
      (token) =>
        actions.saveAgentPromptDraft(token, {
          body: "text",
          expected: {
            draftVersion: null,
            draftUpdatedAt: null,
            latestVersion: 0,
          },
        }),
    ],
    ["the publish action", (token) => actions.publishAgentPrompt(token, {})],
    ["the restore action", (token) => actions.restoreAgentPrompt(token, {})],
  ];

  test.each(calls)(
    "%s: no token is `forbidden` and nothing is read or written",
    async (_name, call) => {
      h.reset({ whatsapp_agent_prompts: [promptRow({ version: 1 })] });
      expect(await call(null)).toEqual({ ok: false, error: "forbidden" });
      expect(h.store.log).toEqual([]);
    },
  );

  test.each(["staff", "partner", "client", null])(
    "a %s is `forbidden`, the same answer as no token, for every call",
    async (role) => {
      for (const [, call] of calls) {
        h.reset({ whatsapp_agent_prompts: [promptRow({ version: 1 })] });
        h.role = role;
        expect(await call(TOKEN)).toEqual({ ok: false, error: "forbidden" });
        expect(h.store.log).toEqual([]);
        expect(rows()).toHaveLength(1);
      }
    },
  );

  test("the door asks for administrators, and for nobody else", async () => {
    await m.readPromptsCore(TOKEN);
    expect(h.asked).toEqual([{ token: TOKEN, allowed: ["admin"] }]);
  });

  test("a session check that never answers is a `timeout`, and nothing is read", async () => {
    h.authHangs = true;
    expect(await m.readPromptsCore(TOKEN, { deadlineMs: 30 })).toEqual({
      ok: false,
      error: "timeout",
    });
    expect(h.store.log).toEqual([]);
  });
});

describe("the first read", () => {
  test("an empty table opens the editor on the seed, as a draft that was never saved", async () => {
    const reply = await m.readPromptsCore(TOKEN);
    expect(reply.ok).toBe(true);
    if (!reply.ok) return;
    const { view } = reply;
    expect(view.draft).toMatchObject({
      id: null,
      version: 1,
      body: seedPromptBody(),
      status: "draft",
      note: SEED_PROMPT_NOTE,
      updatedAt: null,
      saved: false,
    });
    expect(view.published).toBeNull();
    expect(view.working).toMatchObject({
      source: "seed",
      version: 1,
      body: seedPromptBody(),
    });
    expect(view.history).toEqual([]);
    expect(view.latestVersion).toBe(0);
    expect(view.expected).toEqual({
      draftVersion: null,
      draftUpdatedAt: null,
      latestVersion: 0,
    });
    // Reading wrote nothing, and the seed is not in the table.
    expect(rows()).toEqual([]);
    expect(
      h.store.log.every((query) =>
        query.chain.every(
          (step) =>
            !["insert", "update", "upsert", "delete"].includes(step.name),
        ),
      ),
    ).toBe(true);
  });

  test("with a draft and a live prompt, both are there, with the history newest first and no texts in it", async () => {
    h.reset({
      whatsapp_agent_prompts: [
        promptRow({ version: 1, status: "archived", body: "old" }),
        promptRow({ version: 2, status: "published", body: "live" }),
        promptRow({
          version: 3,
          status: "draft",
          body: "next",
          updated_at: "2026-12-02T10:00:00.000Z",
        }),
      ],
    });
    const reply = await m.readPromptsCore(TOKEN);
    if (!reply.ok) throw new Error("expected a view");
    const { view } = reply;
    expect(view.published).toMatchObject({
      version: 2,
      body: "live",
      status: "published",
      saved: true,
    });
    expect(view.draft).toMatchObject({ version: 3, body: "next", saved: true });
    expect(view.working).toMatchObject({
      source: "draft",
      version: 3,
      body: "next",
    });
    expect(view.history.map((line) => [line.version, line.status])).toEqual([
      [3, "draft"],
      [2, "published"],
      [1, "archived"],
    ]);
    for (const line of view.history) expect("body" in line).toBe(false);
    expect(view.latestVersion).toBe(3);
    // The token is handed back exactly as the database sent it.
    expect(view.expected).toEqual({
      draftVersion: 3,
      draftUpdatedAt: view.draft!.updatedAt,
      latestVersion: 3,
    });
    expect(view.draft!.updatedAt).toBe("2026-12-02T10:00:00.000+00:00");
  });

  test("with only a live prompt there is no draft, and the editor opens on the live text", async () => {
    h.reset({
      whatsapp_agent_prompts: [
        promptRow({ version: 1, status: "published", body: "live" }),
      ],
    });
    const reply = await m.readPromptsCore(TOKEN);
    if (!reply.ok) throw new Error("expected a view");
    expect(reply.view.draft).toBeNull();
    expect(reply.view.working).toMatchObject({
      source: "published",
      body: "live",
    });
    expect(reply.view.expected).toEqual({
      draftVersion: null,
      draftUpdatedAt: null,
      latestVersion: 1,
    });
  });

  test("with only archived rows the editor opens on the last text there was", async () => {
    h.reset({
      whatsapp_agent_prompts: [
        promptRow({ version: 1, status: "archived", body: "first" }),
        promptRow({ version: 2, status: "archived", body: "second" }),
      ],
    });
    const reply = await m.readPromptsCore(TOKEN);
    if (!reply.ok) throw new Error("expected a view");
    expect(reply.view.working).toMatchObject({
      source: "latest",
      version: 2,
      body: "second",
    });
  });

  test("two published rows (a publish that could not archive the old one): the highest is the live prompt", async () => {
    h.reset({
      whatsapp_agent_prompts: [
        promptRow({ version: 4, status: "published", body: "newer" }),
        promptRow({ version: 2, status: "published", body: "older" }),
      ],
    });
    const reply = await m.readPromptsCore(TOKEN);
    if (!reply.ok) throw new Error("expected a view");
    expect(reply.view.published).toMatchObject({ version: 4, body: "newer" });
  });

  test("the history stops at fifty and says so", async () => {
    h.reset({
      whatsapp_agent_prompts: Array.from({ length: 53 }, (_, i) =>
        promptRow({ version: i + 1, status: "archived" }),
      ),
    });
    const reply = await m.readPromptsCore(TOKEN);
    if (!reply.ok) throw new Error("expected a view");
    expect(reply.view.history).toHaveLength(50);
    expect(reply.view.history[0]!.version).toBe(53);
    expect(reply.view.historyTruncated).toBe(true);
    expect(reply.view.latestVersion).toBe(53);
  });

  test("one version is read with its text, and an unknown or malformed one is said so", async () => {
    h.reset({
      whatsapp_agent_prompts: [
        promptRow({ version: 1, status: "archived", body: "the old text" }),
      ],
    });
    const found = await m.getPromptVersionCore(TOKEN, 1);
    expect(found).toMatchObject({
      ok: true,
      entry: { version: 1, body: "the old text" },
    });
    expect(await m.getPromptVersionCore(TOKEN, 9)).toEqual({
      ok: false,
      error: "not_found",
    });
    for (const bad of [0, -1, 1.5, "1", null, NaN]) {
      expect(await m.getPromptVersionCore(TOKEN, bad)).toEqual({
        ok: false,
        error: "invalid",
      });
    }
  });
});

describe("saving a draft", () => {
  const first = { draftVersion: null, draftUpdatedAt: null, latestVersion: 0 };

  test("the first save creates version 1 as a draft, written by the administrator, and answers the new view", async () => {
    const now = ticking();
    const reply = await m.savePromptDraftCore(
      TOKEN,
      { body: "Hola, soy el asistente.", note: " first ", expected: first },
      { now },
    );
    expect(reply.ok).toBe(true);
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toMatchObject({
      version: 1,
      body: "Hola, soy el asistente.",
      status: "draft",
      created_by: ADMIN,
      published_at: null,
      note: "first",
      created_at: "2026-12-07T10:00:00.000Z",
      updated_at: "2026-12-07T10:00:00.000Z",
    });
    if (!reply.ok) return;
    expect(reply.view.draft).toMatchObject({
      version: 1,
      saved: true,
      body: "Hola, soy el asistente.",
    });
    expect(reply.view.expected).toEqual({
      draftVersion: 1,
      draftUpdatedAt: "2026-12-07T10:00:00.000+00:00",
      latestVersion: 1,
    });
  });

  test("the next save rewrites that draft IN PLACE, on the token it was read with, and moves the token", async () => {
    const now = ticking();
    const created = await m.savePromptDraftCore(
      TOKEN,
      { body: "one", expected: first },
      { now },
    );
    if (!created.ok) throw new Error("setup");
    const again = await m.savePromptDraftCore(
      TOKEN,
      { body: "two", expected: created.view.expected },
      { now },
    );
    expect(again.ok).toBe(true);
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toMatchObject({
      version: 1,
      body: "two",
      updated_at: "2026-12-07T10:00:01.000Z",
      created_at: "2026-12-07T10:00:00.000Z",
    });
    if (!again.ok) return;
    expect(again.view.expected.draftUpdatedAt).toBe(
      "2026-12-07T10:00:01.000+00:00",
    );
  });

  test("whoever last saved the text is the one it is written by", async () => {
    const now = ticking();
    const created = await m.savePromptDraftCore(
      TOKEN,
      { body: "one", expected: first },
      { now },
    );
    if (!created.ok) throw new Error("setup");
    h.userId = OTHER_ADMIN;
    await m.savePromptDraftCore(
      TOKEN,
      { body: "two", expected: created.view.expected },
      { now },
    );
    expect(rows()[0]!.created_by).toBe(OTHER_ADMIN);
  });

  test("an edit without a note keeps the note, and an empty note clears it", async () => {
    const now = ticking();
    const created = await m.savePromptDraftCore(
      TOKEN,
      { body: "one", note: "keep me", expected: first },
      { now },
    );
    if (!created.ok) throw new Error("setup");
    const kept = await m.savePromptDraftCore(
      TOKEN,
      { body: "two", expected: created.view.expected },
      { now },
    );
    expect(rows()[0]!.note).toBe("keep me");
    if (!kept.ok) throw new Error("setup");
    await m.savePromptDraftCore(
      TOKEN,
      { body: "three", note: "  ", expected: kept.view.expected },
      { now },
    );
    expect(rows()[0]!.note).toBeNull();
  });

  test("the screen's own empty note, `null`, is accepted: it clears the note, and is what every save from a live prompt sends", async () => {
    const now = ticking();
    const created = await m.savePromptDraftCore(
      TOKEN,
      { body: "one", note: "to clear", expected: first },
      { now },
    );
    if (!created.ok) throw new Error("setup");
    const cleared = await m.savePromptDraftCore(
      TOKEN,
      { body: "two", note: null, expected: created.view.expected },
      { now },
    );
    expect(cleared.ok).toBe(true);
    expect(rows()[0]).toMatchObject({ body: "two", note: null });

    // The first save after a publish: no draft, a live text, no note.
    h.reset({
      whatsapp_agent_prompts: [
        promptRow({ version: 1, status: "published", body: "live" }),
      ],
    });
    const next = await m.savePromptDraftCore(
      TOKEN,
      {
        body: "live, improved",
        note: null,
        expected: {
          draftVersion: null,
          draftUpdatedAt: null,
          latestVersion: 1,
        },
      },
      { now: ticking() },
    );
    expect(next.ok).toBe(true);
    expect(byVersion(2)).toMatchObject({ status: "draft", note: null });
  });

  test("a screen with only a live prompt saves a NEW draft after it: the live text is untouched", async () => {
    h.reset({
      whatsapp_agent_prompts: [
        promptRow({ version: 1, status: "published", body: "live" }),
      ],
    });
    const reply = await m.savePromptDraftCore(
      TOKEN,
      {
        body: "live, improved",
        expected: {
          draftVersion: null,
          draftUpdatedAt: null,
          latestVersion: 1,
        },
      },
      { now: ticking() },
    );
    expect(reply.ok).toBe(true);
    expect(byVersion(1)).toMatchObject({ status: "published", body: "live" });
    expect(byVersion(2)).toMatchObject({
      status: "draft",
      body: "live, improved",
    });
  });

  test("line endings are stored as `\\n`, and the text is otherwise kept as written", async () => {
    await m.savePromptDraftCore(
      TOKEN,
      { body: "a\r\n\r\n  b\tc\r", expected: first },
      { now: ticking() },
    );
    expect(rows()[0]!.body).toBe("a\n\n  b\tc\n");
  });

  test("TWO TABS: the second save on the same token is `stale` and writes nothing", async () => {
    const now = ticking();
    const created = await m.savePromptDraftCore(
      TOKEN,
      { body: "one", expected: first },
      { now },
    );
    if (!created.ok) throw new Error("setup");
    const tabA = created.view.expected;
    const tabB = created.view.expected;
    expect(
      (
        await m.savePromptDraftCore(
          TOKEN,
          { body: "from A", expected: tabA },
          { now },
        )
      ).ok,
    ).toBe(true);
    const lost = await m.savePromptDraftCore(
      TOKEN,
      { body: "from B", expected: tabB },
      { now },
    );
    expect(lost).toEqual({ ok: false, error: "stale" });
    expect(rows()).toHaveLength(1);
    expect(rows()[0]!.body).toBe("from A");
  });

  test("a screen that saw no draft is `stale` once one exists", async () => {
    const now = ticking();
    await m.savePromptDraftCore(
      TOKEN,
      { body: "from A", expected: first },
      { now },
    );
    const lost = await m.savePromptDraftCore(
      TOKEN,
      { body: "from B", expected: first },
      { now },
    );
    expect(lost).toEqual({ ok: false, error: "stale" });
    expect(rows()).toHaveLength(1);
    expect(rows()[0]!.body).toBe("from A");
  });

  test("two creations that read the table at the same moment: the UNIQUE version decides, and the loser is `stale`", async () => {
    // Both passed the check of the highest version; the database refuses the
    // second insert of the same number.
    let inserts = 0;
    h.reset({}, (table, kind) => {
      if (
        table === "whatsapp_agent_prompts" &&
        kind === "insert" &&
        ++inserts === 1
      ) {
        // The other tab got there between our read and our write.
        h.store.tables.whatsapp_agent_prompts = [
          promptRow({ version: 1, body: "theirs" }),
        ];
      }
      return undefined;
    });
    const lost = await m.savePromptDraftCore(TOKEN, {
      body: "mine",
      expected: first,
    });
    expect(lost).toEqual({ ok: false, error: "stale" });
    expect(rows().map((row) => row.body)).toEqual(["theirs"]);
  });

  test("a screen that claims a higher latest version than the table has cannot open a gap in the numbers", async () => {
    const lost = await m.savePromptDraftCore(TOKEN, {
      body: "x",
      expected: { draftVersion: null, draftUpdatedAt: null, latestVersion: 9 },
    });
    expect(lost).toEqual({ ok: false, error: "stale" });
    expect(rows()).toEqual([]);
  });

  test("a draft that was published or archived meanwhile is `stale` for its old editor", async () => {
    const now = ticking();
    const created = await m.savePromptDraftCore(
      TOKEN,
      { body: "one", expected: first },
      { now },
    );
    if (!created.ok) throw new Error("setup");
    await m.publishPromptCore(
      TOKEN,
      { expected: created.view.expected },
      { now },
    );
    const lost = await m.savePromptDraftCore(
      TOKEN,
      { body: "late edit", expected: created.view.expected },
      { now },
    );
    expect(lost).toEqual({ ok: false, error: "stale" });
    expect(byVersion(1)).toMatchObject({ status: "published", body: "one" });
  });

  describe("what may be written", () => {
    const refused = async (input: unknown) => {
      const reply = await m.savePromptDraftCore(TOKEN, input);
      expect(rows()).toEqual([]);
      expect(h.store.log).toEqual([]);
      return reply;
    };

    test("no key the screen was not given: not a status, a version, an author, a date", async () => {
      for (const extra of [
        { status: "published" },
        { version: 7 },
        { created_by: OTHER_ADMIN },
        { published_at: "2026-01-01T00:00:00Z" },
        { id: "x" },
      ]) {
        expect(
          await refused({ body: "ok", expected: first, ...extra }),
        ).toMatchObject({ ok: false, error: "invalid" });
      }
      expect(
        await refused({
          body: "ok",
          expected: { ...first, status: "published" },
        }),
      ).toMatchObject({ ok: false, error: "invalid", field: "expected" });
    });

    test("an empty or blank text, and one over the column's limit", async () => {
      expect(await refused({ body: "", expected: first })).toEqual({
        ok: false,
        error: "invalid",
        field: "body",
        reason: "empty",
      });
      expect(await refused({ body: " \n\t ", expected: first })).toEqual({
        ok: false,
        error: "invalid",
        field: "body",
        reason: "empty",
      });
      expect(
        await refused({
          body: "x".repeat(MAX_EDITABLE_PROMPT_CHARS + 1),
          expected: first,
        }),
      ).toEqual({
        ok: false,
        error: "invalid",
        field: "body",
        reason: "too_long",
      });
    });

    test("a text of exactly the limit is saved", async () => {
      const reply = await m.savePromptDraftCore(TOKEN, {
        body: "x".repeat(MAX_EDITABLE_PROMPT_CHARS),
        expected: first,
      });
      expect(reply.ok).toBe(true);
    });

    test("a NUL (Postgres would refuse the whole row) and the other control characters are `invalid`, not `failed`", async () => {
      for (const bad of ["a\u0000b", "a\u001bb", "a\u007fb", "a\u0085b"]) {
        expect(await refused({ body: bad, expected: first })).toEqual({
          ok: false,
          error: "invalid",
          field: "body",
          reason: "characters",
        });
      }
    });

    test("anything that is not text is `invalid`", async () => {
      for (const bad of [null, undefined, 7, {}, ["a"]]) {
        expect(await refused({ body: bad, expected: first })).toMatchObject({
          ok: false,
          error: "invalid",
        });
      }
      for (const bad of ["", null, undefined, 5, [], "nope"]) {
        expect(await refused(bad)).toMatchObject({
          ok: false,
          error: "invalid",
        });
      }
    });

    test("a note is one line of at most 500 characters", async () => {
      expect(
        await refused({ body: "ok", note: "a\nb", expected: first }),
      ).toEqual({
        ok: false,
        error: "invalid",
        field: "note",
        reason: "characters",
      });
      expect(
        await refused({ body: "ok", note: "x".repeat(501), expected: first }),
      ).toEqual({
        ok: false,
        error: "invalid",
        field: "note",
        reason: "too_long",
      });
    });

    test("an expectation that cannot be true is `invalid`: half a draft, a token that is no instant, a number out of range", async () => {
      for (const expected of [
        { draftVersion: 1, draftUpdatedAt: null, latestVersion: 1 },
        {
          draftVersion: null,
          draftUpdatedAt: "2026-12-01T09:00:00.000Z",
          latestVersion: 1,
        },
        { draftVersion: 1, draftUpdatedAt: "yesterday", latestVersion: 1 },
        {
          draftVersion: 0,
          draftUpdatedAt: "2026-12-01T09:00:00.000Z",
          latestVersion: 1,
        },
        {
          draftVersion: 3,
          draftUpdatedAt: "2026-12-01T09:00:00.000Z",
          latestVersion: 2,
        },
        { draftVersion: null, draftUpdatedAt: null, latestVersion: -1 },
        { draftVersion: null, draftUpdatedAt: null, latestVersion: 1.5 },
        { draftVersion: null, draftUpdatedAt: null },
      ]) {
        expect(await refused({ body: "ok", expected })).toMatchObject({
          ok: false,
          error: "invalid",
          field: "expected",
        });
      }
    });
  });

  test("a database that refuses the write is `failed`, and its words are not in the answer", async () => {
    h.reset({}, (table, kind) =>
      kind === "insert"
        ? {
            data: null,
            error: {
              code: "XX000",
              message:
                "relation whatsapp_agent_prompts has a secret column name",
            },
          }
        : undefined,
    );
    const reply = await m.savePromptDraftCore(TOKEN, {
      body: "ok",
      expected: first,
    });
    expect(reply).toEqual({ ok: false, error: "failed" });
    expect(JSON.stringify(reply)).not.toContain("secret");
  });

  test("a database that never answers is a `timeout`", async () => {
    h.reset({}, (table, kind) =>
      kind === "insert" ? new Promise<Answer>(() => {}) : undefined,
    );
    const reply = await m.savePromptDraftCore(
      TOKEN,
      { body: "ok", expected: first },
      { deadlineMs: 40 },
    );
    expect(reply).toEqual({ ok: false, error: "timeout" });
  });
});

describe("publishing", () => {
  const first = { draftVersion: null, draftUpdatedAt: null, latestVersion: 0 };

  async function draft(now: () => Date, body = "text") {
    const reply = await m.savePromptDraftCore(
      TOKEN,
      { body, expected: first },
      { now },
    );
    if (!reply.ok) throw new Error("setup");
    return reply.view;
  }

  test("the draft becomes the live prompt, with its publication date, and the view says so", async () => {
    const now = ticking();
    const view = await draft(now);
    const reply = await m.publishPromptCore(
      TOKEN,
      { expected: view.expected },
      { now },
    );
    expect(reply.ok).toBe(true);
    expect(byVersion(1)).toMatchObject({
      status: "published",
      published_at: "2026-12-07T10:00:01.000Z",
      updated_at: "2026-12-07T10:00:01.000Z",
    });
    if (!reply.ok) return;
    expect(reply.view.published).toMatchObject({ version: 1, body: "text" });
    expect(reply.view.draft).toBeNull();
    // The editor goes on from the live text, with no draft.
    expect(reply.view.working).toMatchObject({ source: "published" });
    expect(reply.view.expected).toEqual({
      draftVersion: null,
      draftUpdatedAt: null,
      latestVersion: 1,
    });
  });

  test("publishing the next version archives the one it replaces and leaves exactly one live", async () => {
    const now = ticking();
    const v1 = await draft(now, "first");
    await m.publishPromptCore(TOKEN, { expected: v1.expected }, { now });
    const saved = await m.savePromptDraftCore(
      TOKEN,
      {
        body: "second",
        expected: {
          draftVersion: null,
          draftUpdatedAt: null,
          latestVersion: 1,
        },
      },
      { now },
    );
    if (!saved.ok) throw new Error("setup");
    const reply = await m.publishPromptCore(
      TOKEN,
      { expected: saved.view.expected },
      { now },
    );
    expect(reply.ok).toBe(true);
    expect(rows().map((row) => [row.version, row.status])).toEqual([
      [1, "archived"],
      [2, "published"],
    ]);
    // An archived row keeps the date it was published.
    expect(byVersion(1)!.published_at).not.toBeNull();
    if (!reply.ok) return;
    expect(reply.view.published!.version).toBe(2);
  });

  test("there is no moment with nothing live: the new version is published BEFORE the old one is archived", async () => {
    const now = ticking();
    const v1 = await draft(now, "first");
    await m.publishPromptCore(TOKEN, { expected: v1.expected }, { now });
    const saved = await m.savePromptDraftCore(
      TOKEN,
      {
        body: "second",
        expected: {
          draftVersion: null,
          draftUpdatedAt: null,
          latestVersion: 1,
        },
      },
      { now },
    );
    if (!saved.ok) throw new Error("setup");
    const before = h.store.log.length;
    await m.publishPromptCore(
      TOKEN,
      { expected: saved.view.expected },
      { now },
    );
    const writes = h.store.log
      .slice(before)
      .filter((query) => query.chain.some((step) => step.name === "update"));
    const patches = writes.map(
      (query) =>
        (
          query.chain.find((step) => step.name === "update")!.args[0] as {
            status: string;
          }
        ).status,
    );
    expect(patches).toEqual(["published", "archived"]);
  });

  test("if the old live prompt cannot be archived the publish still succeeds, and the highest version is the live one", async () => {
    const now = ticking();
    const v1 = await draft(now, "first");
    await m.publishPromptCore(TOKEN, { expected: v1.expected }, { now });
    const saved = await m.savePromptDraftCore(
      TOKEN,
      {
        body: "second",
        expected: {
          draftVersion: null,
          draftUpdatedAt: null,
          latestVersion: 1,
        },
      },
      { now },
    );
    if (!saved.ok) throw new Error("setup");
    h.store = fakeAgentDb(h.store.tables, {
      answer: (table, kind, chain) =>
        kind === "update" &&
        (
          chain.find((step) => step.name === "update")!.args[0] as {
            status: string;
          }
        ).status === "archived"
          ? { data: null, error: { code: "XX000", message: "boom" } }
          : undefined,
    });
    const reply = await m.publishPromptCore(
      TOKEN,
      { expected: saved.view.expected },
      { now },
    );
    expect(reply.ok).toBe(true);
    expect(
      rows()
        .filter((row) => row.status === "published")
        .map((row) => row.version),
    ).toEqual([1, 2]);
    if (!reply.ok) return;
    expect(reply.view.published!.version).toBe(2);
  });

  test("the log of an archive that failed keeps the code and the message, never the row the database refused", async () => {
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    try {
      const now = ticking();
      const v1 = await draft(now, "first");
      await m.publishPromptCore(TOKEN, { expected: v1.expected }, { now });
      const saved = await m.savePromptDraftCore(
        TOKEN,
        {
          body: "second",
          expected: {
            draftVersion: null,
            draftUpdatedAt: null,
            latestVersion: 1,
          },
        },
        { now },
      );
      if (!saved.ok) throw new Error("setup");
      h.store = fakeAgentDb(h.store.tables, {
        answer: (table, kind, chain) =>
          kind === "update" &&
          (
            chain.find((step) => step.name === "update")!.args[0] as {
              status: string;
            }
          ).status === "archived"
            ? {
                data: null,
                error: {
                  code: "23514",
                  message: "new row violates check constraint",
                  details: "Failing row contains (el texto del prompt)",
                } as { message: string; code: string },
              }
            : undefined,
      });
      const reply = await m.publishPromptCore(
        TOKEN,
        { expected: saved.view.expected },
        { now },
      );
      expect(reply.ok).toBe(true);
      const logged = JSON.stringify(quiet.mock.calls);
      expect(logged).toContain("23514");
      expect(logged).not.toContain("el texto del prompt");
    } finally {
      quiet.mockRestore();
    }
  });

  test("with no saved draft there is nothing to publish (the unsaved seed included)", async () => {
    expect(await m.publishPromptCore(TOKEN, { expected: first })).toEqual({
      ok: false,
      error: "no_draft",
    });
    expect(h.store.log).toEqual([]);
  });

  test("a draft that changed since the screen read it is `stale` and stays a draft", async () => {
    const now = ticking();
    const view = await draft(now);
    await m.savePromptDraftCore(
      TOKEN,
      { body: "edited elsewhere", expected: view.expected },
      { now },
    );
    expect(
      await m.publishPromptCore(TOKEN, { expected: view.expected }, { now }),
    ).toEqual({ ok: false, error: "stale" });
    expect(byVersion(1)).toMatchObject({
      status: "draft",
      body: "edited elsewhere",
    });
  });

  test("a draft that is no longer the newest version is never published (an older text would go live)", async () => {
    h.reset({
      whatsapp_agent_prompts: [
        promptRow({ version: 3, status: "draft", body: "stuck old draft" }),
        promptRow({ version: 4, status: "published", body: "newer live" }),
      ],
    });
    const reply = await m.publishPromptCore(TOKEN, {
      expected: {
        draftVersion: 3,
        draftUpdatedAt: "2026-12-01T09:00:00.000Z",
        latestVersion: 4,
      },
    });
    expect(reply).toEqual({ ok: false, error: "stale" });
    expect(byVersion(3)!.status).toBe("draft");
  });

  test("publishing twice from two tabs: the second is `stale`", async () => {
    const now = ticking();
    const view = await draft(now);
    expect(
      (await m.publishPromptCore(TOKEN, { expected: view.expected }, { now }))
        .ok,
    ).toBe(true);
    expect(
      await m.publishPromptCore(TOKEN, { expected: view.expected }, { now }),
    ).toEqual({ ok: false, error: "stale" });
  });

  test("anything but `expected` is refused", async () => {
    expect(
      await m.publishPromptCore(TOKEN, { expected: first, status: "draft" }),
    ).toMatchObject({ ok: false, error: "invalid" });
    expect(await m.publishPromptCore(TOKEN, {})).toMatchObject({
      ok: false,
      error: "invalid",
      field: "expected",
    });
  });
});

describe("restoring a version", () => {
  test("with no draft, the old text becomes a NEW draft with the next number, and the old row is untouched", async () => {
    h.reset({
      whatsapp_agent_prompts: [
        promptRow({ version: 1, status: "archived", body: "first text" }),
        promptRow({ version: 2, status: "published", body: "live text" }),
      ],
    });
    const reply = await m.restorePromptCore(
      TOKEN,
      {
        version: 1,
        expected: {
          draftVersion: null,
          draftUpdatedAt: null,
          latestVersion: 2,
        },
      },
      { now: ticking() },
    );
    expect(reply.ok).toBe(true);
    expect(rows()).toHaveLength(3);
    expect(byVersion(3)).toMatchObject({
      status: "draft",
      body: "first text",
      note: "Restored from version 1",
      created_by: ADMIN,
    });
    expect(byVersion(1)).toMatchObject({
      status: "archived",
      body: "first text",
    });
    expect(byVersion(2)).toMatchObject({
      status: "published",
      body: "live text",
    });
    if (!reply.ok) return;
    expect(reply.view.draft).toMatchObject({ version: 3 });
    expect(reply.view.published!.version).toBe(2);
  });

  test("a draft already there is ARCHIVED, never overwritten: its text stays in the history", async () => {
    h.reset({
      whatsapp_agent_prompts: [
        promptRow({ version: 1, status: "archived", body: "first text" }),
        promptRow({
          version: 2,
          status: "draft",
          body: "unfinished work",
          updated_at: "2026-12-03T10:00:00.000Z",
        }),
      ],
    });
    const reply = await m.restorePromptCore(
      TOKEN,
      {
        version: 1,
        expected: {
          draftVersion: 2,
          draftUpdatedAt: "2026-12-03T10:00:00.000Z",
          latestVersion: 2,
        },
      },
      { now: ticking() },
    );
    expect(reply.ok).toBe(true);
    expect(byVersion(2)).toMatchObject({
      status: "archived",
      body: "unfinished work",
    });
    expect(byVersion(3)).toMatchObject({ status: "draft", body: "first text" });
    expect(rows().filter((row) => row.status === "draft")).toHaveLength(1);
  });

  test("it cannot wipe newer unsaved work: a draft edited since the screen read it makes the restore `stale`, and nothing changes", async () => {
    h.reset({
      whatsapp_agent_prompts: [
        promptRow({ version: 1, status: "archived", body: "first text" }),
        promptRow({
          version: 2,
          status: "draft",
          body: "edited in another tab",
          updated_at: "2026-12-04T10:00:00.000Z",
        }),
      ],
    });
    const reply = await m.restorePromptCore(TOKEN, {
      version: 1,
      expected: {
        draftVersion: 2,
        draftUpdatedAt: "2026-12-03T10:00:00.000Z",
        latestVersion: 2,
      },
    });
    expect(reply).toEqual({ ok: false, error: "stale" });
    expect(rows()).toHaveLength(2);
    expect(byVersion(2)).toMatchObject({
      status: "draft",
      body: "edited in another tab",
    });
  });

  test("a screen that read an older table is `stale`", async () => {
    h.reset({
      whatsapp_agent_prompts: [
        promptRow({ version: 1, status: "archived" }),
        promptRow({ version: 2, status: "published" }),
      ],
    });
    expect(
      await m.restorePromptCore(TOKEN, {
        version: 1,
        expected: {
          draftVersion: null,
          draftUpdatedAt: null,
          latestVersion: 1,
        },
      }),
    ).toEqual({ ok: false, error: "stale" });
    expect(rows()).toHaveLength(2);
  });

  test("a version that does not exist is `not_found`", async () => {
    h.reset({
      whatsapp_agent_prompts: [promptRow({ version: 1, status: "published" })],
    });
    expect(
      await m.restorePromptCore(TOKEN, {
        version: 7,
        expected: {
          draftVersion: null,
          draftUpdatedAt: null,
          latestVersion: 1,
        },
      }),
    ).toEqual({ ok: false, error: "not_found" });
  });

  test("restoring the draft that is on screen changes nothing", async () => {
    h.reset({
      whatsapp_agent_prompts: [
        promptRow({
          version: 1,
          status: "draft",
          body: "mine",
          updated_at: "2026-12-03T10:00:00.000Z",
        }),
      ],
    });
    const reply = await m.restorePromptCore(TOKEN, {
      version: 1,
      expected: {
        draftVersion: 1,
        draftUpdatedAt: "2026-12-03T10:00:00.000Z",
        latestVersion: 1,
      },
    });
    expect(reply.ok).toBe(true);
    expect(rows()).toHaveLength(1);
    expect(byVersion(1)!.status).toBe("draft");
  });

  test("two tabs restoring at once: the one that lands second is `stale`", async () => {
    h.reset({
      whatsapp_agent_prompts: [
        promptRow({ version: 1, status: "published", body: "live" }),
      ],
    });
    const expected = {
      draftVersion: null,
      draftUpdatedAt: null,
      latestVersion: 1,
    };
    const now = ticking();
    expect(
      (await m.restorePromptCore(TOKEN, { version: 1, expected }, { now })).ok,
    ).toBe(true);
    expect(
      await m.restorePromptCore(TOKEN, { version: 1, expected }, { now }),
    ).toEqual({ ok: false, error: "stale" });
    expect(rows()).toHaveLength(2);
  });

  test("the input is strict", async () => {
    for (const input of [
      {},
      { version: 1 },
      { version: "1", expected: {} },
      {
        version: 0,
        expected: {
          draftVersion: null,
          draftUpdatedAt: null,
          latestVersion: 1,
        },
      },
      {
        version: 1,
        body: "sneaky",
        expected: {
          draftVersion: null,
          draftUpdatedAt: null,
          latestVersion: 1,
        },
      },
    ]) {
      expect(await m.restorePromptCore(TOKEN, input)).toMatchObject({
        ok: false,
        error: "invalid",
      });
    }
  });
});

describe("the text a test run is made with", () => {
  const withCall = async <T>(
    work: (call: import("./admin-call").AdminCall) => Promise<T>,
  ) => {
    const { asAdmin } = await import("./admin-call");
    const run = await asAdmin(TOKEN, 1000, "test", work);
    if (!run.done) throw new Error(run.error);
    return run.value;
  };

  test("`published` is the live prompt, and null when there is none", async () => {
    expect(
      await withCall((call) => m.resolveRunPrompt(call, "published")),
    ).toBeNull();
    h.reset({
      whatsapp_agent_prompts: [
        promptRow({ version: 2, status: "published", body: "live" }),
        promptRow({ version: 1, status: "published", body: "older" }),
      ],
    });
    expect(
      await withCall((call) => m.resolveRunPrompt(call, "published")),
    ).toEqual({ version: 2, body: "live", from: "published" });
  });

  test("`draft` is what the editor opens on: the draft, else the live prompt, else the last text, else the seed", async () => {
    expect(await withCall((call) => m.resolveRunPrompt(call, "draft"))).toEqual(
      { version: 1, body: seedPromptBody(), from: "seed" },
    );

    h.reset({
      whatsapp_agent_prompts: [
        promptRow({ version: 1, status: "archived", body: "last" }),
      ],
    });
    expect(await withCall((call) => m.resolveRunPrompt(call, "draft"))).toEqual(
      { version: 1, body: "last", from: "latest" },
    );

    h.reset({
      whatsapp_agent_prompts: [
        promptRow({ version: 1, status: "published", body: "live" }),
      ],
    });
    expect(await withCall((call) => m.resolveRunPrompt(call, "draft"))).toEqual(
      { version: 1, body: "live", from: "published" },
    );

    h.reset({
      whatsapp_agent_prompts: [
        promptRow({ version: 1, status: "published", body: "live" }),
        promptRow({ version: 2, status: "draft", body: "next" }),
      ],
    });
    expect(await withCall((call) => m.resolveRunPrompt(call, "draft"))).toEqual(
      { version: 2, body: "next", from: "draft" },
    );
  });
});

describe("checkPromptBody", () => {
  test("is the one rule the screen's text goes through", () => {
    expect(m.checkPromptBody("ok")).toEqual({ ok: true, body: "ok" });
    expect(m.checkPromptBody("a\r\nb")).toEqual({ ok: true, body: "a\nb" });
    expect(m.checkPromptBody("")).toEqual({ ok: false, reason: "empty" });
    expect(m.checkPromptBody("a\u0000")).toEqual({
      ok: false,
      reason: "characters",
    });
    expect(m.checkPromptBody("x".repeat(20_001))).toEqual({
      ok: false,
      reason: "too_long",
    });
  });
});
