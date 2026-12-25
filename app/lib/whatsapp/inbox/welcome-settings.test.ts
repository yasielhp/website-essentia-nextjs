import { describe, expect, spyOn, test } from "bun:test";
import { AuthError } from "@/lib/auth-guard";
import { readWelcomeCore, saveWelcomeCore } from "./welcome-settings";
import {
  WELCOME_OFF,
  WELCOME_TEXT_MAX,
  welcomeBody,
  welcomeSettingSchema,
  type WelcomeSetting,
} from "./welcome-rules";

/**
 * What the Settings card does with the welcome, run for real with who is
 * asking and the database replaced. What matters: only an administrator gets
 * anything, and is asked first; a body is judged strictly and a text is never
 * cut; a failure or a slow database is an answer, never an exception; and
 * nothing the administrators wrote reaches a log.
 */

const ADMIN = async () => ({ userId: "u-admin" });
const NOT_ADMIN = async () => {
  throw new AuthError("Insufficient permissions for this operation", 403);
};
const GOOD: WelcomeSetting = {
  enabled: true,
  es: "Hola, gracias por escribir a Essentia.",
  en: "Hello, thank you for writing to Essentia.",
};

describe("who may ask", () => {
  test("anybody who is not an administrator is forbidden, before anything is read or validated", async () => {
    let touched = 0;
    const deps = {
      requireAdmin: NOT_ADMIN,
      read: async () => (touched++, { kind: "ok" as const, setting: GOOD }),
      write: async () => void touched++,
    };
    expect(await readWelcomeCore("token", deps)).toEqual({
      ok: false,
      error: "forbidden",
    });
    // Even a body that is not valid is `forbidden`, not `invalid`.
    expect(await saveWelcomeCore("token", { nonsense: 1 }, deps)).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(await saveWelcomeCore(null, GOOD, deps)).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(touched).toBe(0);
  });

  test("a check of the role that breaks is forbidden too, and logged without a token", async () => {
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const reply = await readWelcomeCore("secret-token", {
      requireAdmin: async () => {
        throw new Error("auth is down");
      },
    });
    const lines = quiet.mock.calls.map((call) => call.map(String).join(" "));
    quiet.mockRestore();
    expect(reply).toEqual({ ok: false, error: "forbidden" });
    expect(lines.join("\n")).not.toContain("secret-token");
  });
});

describe("reading", () => {
  test("hands the setting over as it is saved", async () => {
    expect(
      await readWelcomeCore("t", {
        requireAdmin: ADMIN,
        read: async () => ({ kind: "ok", setting: GOOD }),
      }),
    ).toEqual({ ok: true, setting: GOOD });
  });

  test("a stored row that is damaged is `unreadable`, not shown as a default", async () => {
    expect(
      await readWelcomeCore("t", {
        requireAdmin: ADMIN,
        read: async () => ({ kind: "unreadable" }),
      }),
    ).toEqual({ ok: false, error: "unreadable" });
  });

  test("a read the database could not answer is `failed` (try again), never `unreadable`", async () => {
    expect(
      await readWelcomeCore("t", {
        requireAdmin: ADMIN,
        read: async () => ({ kind: "failed" }),
      }),
    ).toEqual({ ok: false, error: "failed" });
  });

  test("a read that throws, or never answers, is `failed`", async () => {
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    expect(
      await readWelcomeCore("t", {
        requireAdmin: ADMIN,
        read: async () => {
          throw new Error("down");
        },
      }),
    ).toEqual({ ok: false, error: "failed" });
    expect(
      await readWelcomeCore("t", {
        requireAdmin: ADMIN,
        read: () => new Promise(() => {}),
        deadlineMs: 20,
      }),
    ).toEqual({ ok: false, error: "failed" });
    quiet.mockRestore();
  });
});

describe("saving", () => {
  test("writes what the schema made of the body, with the administrator's id", async () => {
    const written: { value: WelcomeSetting; userId: string }[] = [];
    const reply = await saveWelcomeCore(
      "t",
      { enabled: true, es: "  Hola \r\n\r\n\r\n gracias  ", en: "Hi" },
      {
        requireAdmin: ADMIN,
        write: async (value, userId) => void written.push({ value, userId }),
      },
    );
    expect(reply).toEqual({
      ok: true,
      setting: { enabled: true, es: "Hola\n\n\ngracias", en: "Hi" },
    });
    expect(written).toEqual([
      {
        value: { enabled: true, es: "Hola\n\n\ngracias", en: "Hi" },
        userId: "u-admin",
      },
    ]);
  });

  test("a body that is not exactly the setting is refused and nothing is written", async () => {
    let writes = 0;
    const deps = { requireAdmin: ADMIN, write: async () => void writes++ };
    for (const body of [
      null,
      "text",
      {},
      { enabled: true, es: "a" },
      { enabled: "yes", es: "a", en: "b" },
      { enabled: true, es: 1, en: "b" },
      { ...GOOD, extra: "key" },
      { ...GOOD, name: "{{first_name}}", phone: "+34600112233" },
    ]) {
      expect(await saveWelcomeCore("t", body, deps)).toEqual({
        ok: false,
        error: "invalid",
      });
    }
    expect(writes).toBe(0);
  });

  test("both texts are required, switched on or off; blanks are no text", async () => {
    let writes = 0;
    const deps = { requireAdmin: ADMIN, write: async () => void writes++ };
    for (const body of [
      { ...GOOD, en: "" },
      { ...GOOD, es: " \n " },
      { ...GOOD, enabled: false, en: "" },
      WELCOME_OFF,
    ]) {
      expect(await saveWelcomeCore("t", body, deps)).toEqual({
        ok: false,
        error: "invalid",
      });
    }
    expect(writes).toBe(0);
  });

  test("a text over the limit is refused, never cut; one at the limit is kept", async () => {
    let writes = 0;
    const deps = { requireAdmin: ADMIN, write: async () => void writes++ };
    expect(
      await saveWelcomeCore(
        "t",
        { ...GOOD, es: "a".repeat(WELCOME_TEXT_MAX + 1) },
        deps,
      ),
    ).toEqual({ ok: false, error: "invalid" });
    expect(writes).toBe(0);
    expect(
      (
        await saveWelcomeCore(
          "t",
          { ...GOOD, es: "a".repeat(WELCOME_TEXT_MAX) },
          deps,
        )
      ).ok,
    ).toBe(true);
    expect(writes).toBe(1);
  });

  test("a write that fails, or never ends, is `failed` and the log has no text", async () => {
    const lines: string[] = [];
    const quiet = spyOn(console, "error").mockImplementation((...a) => {
      lines.push(a.map(String).join(" "));
    });
    const failed = await saveWelcomeCore("t", GOOD, {
      requireAdmin: ADMIN,
      write: async () => {
        throw new Error("boom");
      },
    });
    const late = await saveWelcomeCore("t", GOOD, {
      requireAdmin: ADMIN,
      write: () => new Promise(() => {}),
      deadlineMs: 20,
    });
    quiet.mockRestore();
    expect(failed).toEqual({ ok: false, error: "failed" });
    expect(late).toEqual({ ok: false, error: "failed" });
    expect(lines.join("\n")).not.toContain("Hola");
    expect(lines.join("\n")).not.toContain(GOOD.es);
  });
});

describe("the setting itself", () => {
  test("is off and empty until somebody writes it", () => {
    expect(WELCOME_OFF).toEqual({ enabled: false, es: "", en: "" });
    expect(welcomeBody(WELCOME_OFF, "es")).toBeNull();
    expect(welcomeBody(WELCOME_OFF, "en")).toBeNull();
  });

  test("a language with no text sends nothing, whichever the other holds", () => {
    expect(welcomeBody({ ...GOOD, en: "" }, "en")).toBeNull();
    expect(welcomeBody({ ...GOOD, es: "  " }, "es")).toBeNull();
    expect(welcomeBody({ ...GOOD, enabled: false }, "es")).toBeNull();
    expect(welcomeBody(GOOD, "es")).toBe(GOOD.es);
    expect(welcomeBody(GOOD, "en")).toBe(GOOD.en);
  });

  test("a text with control characters or direction marks is cleaned, not stored as it came", () => {
    const parsed = welcomeSettingSchema.parse({
      enabled: true,
      es: "Hola\u0000 ‮mundo‬",
      en: "",
    });
    expect(parsed.es).toBe("Hola mundo");
  });
});
