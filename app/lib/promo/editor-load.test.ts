import { describe, expect, test } from "bun:test";
import { loadFrom, loadPromo, newWindowLoad } from "./editor-load";
import { defaultPromoModal, type PromoModal } from "./schema";

/**
 * What the page of a window makes of the administrator's read when it opens.
 * The rule it exists for: a read that did not work is a FAILURE the screen
 * offers to try again, never the blank default, which an administrator who
 * then saved would write over the real window. Only an answer that SAYS the
 * window is not there is "not found".
 */

const ID = "3f1c2b8e-5a47-4d0e-9a52-7b6f0c1d2e34";
const OTHER = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const saved = (): PromoModal => ({
  ...defaultPromoModal(),
  name: "Bienvenida",
  enabled: true,
  couponCode: "BIENVENIDA10",
  content: {
    es: { eyebrow: "", title: "Hola", body: "", button: "Reservar", url: "" },
    en: { eyebrow: "", title: "Hello", body: "", button: "Book", url: "" },
  },
});
const V = "2026-12-01T09:00:00.000Z";
const ok = (over: Record<string, unknown> = {}) => ({
  ok: true,
  id: ID,
  setting: saved(),
  updatedAt: V,
  unreadable: false,
  ...over,
});

describe("a new window", () => {
  test("opens on the blank default, with no id and no version", () => {
    expect(newWindowLoad()).toEqual({
      kind: "ready",
      id: null,
      setting: defaultPromoModal(),
      updatedAt: null,
      unreadable: false,
    });
  });

  test("is a fresh value each time: what one page edits is never the next one's", () => {
    const one = newWindowLoad();
    if (one.kind === "ready") one.setting.content.es.title = "cambiado";
    const two = newWindowLoad();
    expect(two.kind === "ready" && two.setting.content.es.title).toBe("");
  });
});

describe("an answer that worked", () => {
  test("is the page: the window, its id, the version it was shown and whether the row could be read", () => {
    expect(loadFrom(ok(), ID)).toEqual({
      kind: "ready",
      id: ID,
      setting: saved(),
      updatedAt: V,
      unreadable: false,
    });
  });

  test("the id from the address may have capitals: the server's own spelling is the one kept", () => {
    expect(loadFrom(ok(), ID.toUpperCase())).toMatchObject({
      kind: "ready",
      id: ID,
    });
  });

  test("a row that was not a window comes as the blank default under its name, WITH its version and the flag, so the page can say so", () => {
    const blank = { ...defaultPromoModal(), name: "Rota" };
    expect(loadFrom(ok({ setting: blank, unreadable: true }), ID)).toEqual({
      kind: "ready",
      id: ID,
      setting: blank,
      updatedAt: V,
      unreadable: true,
    });
  });

  test("a row that cannot be read keeps even a name the schema refuses, as text: the form says what is wrong with it on save", () => {
    const loaded = loadFrom(
      ok({ setting: { ...defaultPromoModal(), name: "" }, unreadable: true }),
      ID,
    );
    expect(loaded).toMatchObject({ kind: "ready", unreadable: true });
    expect(loaded.kind === "ready" && loaded.setting).toEqual(
      defaultPromoModal(),
    );
  });

  test("an unnamed window that says it CAN be read is not an answer the server sends: a failure", () => {
    expect(loadFrom(ok({ setting: defaultPromoModal() }), ID)).toEqual({
      kind: "failed",
    });
  });
});

describe("a window that is not there", () => {
  test("is said as not found only when the server says so", () => {
    expect(loadFrom({ ok: false, error: "not_found" }, ID)).toEqual({
      kind: "not_found",
    });
  });

  test("an answer that only looks like it is not 'not found'", () => {
    for (const reply of [
      { ok: true, error: "not_found" },
      { error: "not_found" },
      { ok: false, error: "notFound" },
    ]) {
      expect(loadFrom(reply, ID)).toEqual({ kind: "failed" });
    }
  });
});

describe("anything else is a failure, never the blank default", () => {
  test.each([
    ["the server said it failed", { ok: false, error: "failed" }],
    ["it timed out", { ok: false, error: "timeout" }],
    ["it was forbidden", { ok: false, error: "forbidden" }],
    ["it said ok: false with no reason", { ok: false }],
    [
      "it says ok: false although a whole window came with it",
      { ok: false, id: ID, setting: saved(), updatedAt: V, unreadable: false },
    ],
    ["nothing came back", undefined],
    ["null came back", null],
    ["a string came back", "ok"],
    ["a list came back", [ok()]],
    ["a number came back", 200],
    ["ok is not the boolean true", ok({ ok: "true" })],
    [
      "ok is missing",
      { id: ID, setting: saved(), updatedAt: V, unreadable: false },
    ],
    ["the id is missing", ok({ id: undefined })],
    ["the id is not a window's", ok({ id: "1" })],
    ["it is another window", ok({ id: OTHER })],
    ["the setting is missing", ok({ setting: undefined })],
    ["the setting is null", ok({ setting: null })],
    ["the setting is not a window", ok({ setting: { enabled: true } })],
    [
      "the setting carries a key the schema refuses",
      ok({ setting: { ...saved(), extra: 1 } }),
    ],
    [
      "the setting has markup in a text",
      ok({
        setting: {
          ...saved(),
          content: {
            es: { eyebrow: "", title: "<b>", body: "", button: "x" },
            en: saved().content.en,
          },
        },
      }),
    ],
    [
      "a row flagged unreadable with no setting at all",
      ok({ setting: null, unreadable: true }),
    ],
    [
      "a row flagged unreadable whose name is not text",
      ok({ setting: { name: 7 }, unreadable: true }),
    ],
    ["the version is missing", ok({ updatedAt: undefined })],
    [
      "the version is null (an existing window has one)",
      ok({ updatedAt: null }),
    ],
    ["the version is a number", ok({ updatedAt: 1764579600000 })],
    ["the version is not an instant", ok({ updatedAt: "yesterday" })],
    [
      "the version has no milliseconds (the next save would be refused)",
      ok({ updatedAt: "2026-12-01T09:00:00Z" }),
    ],
    ["the flag is missing", ok({ unreadable: undefined })],
    ["the flag is a string", ok({ unreadable: "false" })],
  ] as const)("%s", (_name, reply) => {
    expect(loadFrom(reply, ID)).toEqual({ kind: "failed" });
  });

  test("the failure is the same object for everybody: it carries nothing the page could show", () => {
    expect(loadFrom(undefined, ID)).toEqual({ kind: "failed" });
    expect(Object.keys(loadFrom({ ok: false, error: "x" }, ID))).toEqual([
      "kind",
    ]);
  });

  test("an address that is not a window's id never matches an answer", () => {
    expect(loadFrom(ok(), "not-an-id")).toEqual({ kind: "failed" });
  });
});

describe("running the read", () => {
  test("an answer that worked is the page", async () => {
    expect(await loadPromo(async () => ok(), ID)).toMatchObject({
      kind: "ready",
      id: ID,
    });
  });

  test("a read that says it failed is a failure, and one that says not found is not found", async () => {
    expect(
      await loadPromo(async () => ({ ok: false, error: "failed" }), ID),
    ).toEqual({ kind: "failed" });
    expect(
      await loadPromo(async () => ({ ok: false, error: "not_found" }), ID),
    ).toEqual({ kind: "not_found" });
  });

  test("a call that rejects (the network, a session that lapsed) is a failure", async () => {
    expect(
      await loadPromo(async () => {
        throw new Error("fetch failed");
      }, ID),
    ).toEqual({ kind: "failed" });
    expect(await loadPromo(() => Promise.reject("boom"), ID)).toEqual({
      kind: "failed",
    });
  });

  test("a call that throws before it returns a promise is a failure too", async () => {
    expect(
      await loadPromo(
        (() => {
          throw new Error("no token");
        }) as () => Promise<unknown>,
        ID,
      ),
    ).toEqual({ kind: "failed" });
  });

  test("an answer that is not the shape the server sends is a failure, not a crash", async () => {
    for (const reply of [undefined, null, "<html>502</html>", 42, {}, []]) {
      expect(await loadPromo(async () => reply, ID)).toEqual({
        kind: "failed",
      });
    }
  });
});
