import { describe, expect, test } from "bun:test";
import type { SendReply } from "@/lib/whatsapp/inbox/send";
import type { SendTemplateReply } from "@/lib/whatsapp/inbox/template-send";
import type { MessageView } from "@/lib/whatsapp/inbox/types";
import { draftWithRetry, sendOutcome, unansweredOutcome } from "./send-outcome";

const row = (over: Partial<MessageView> = {}): MessageView => ({
  id: "m",
  direction: "out",
  author: "team",
  kind: "text",
  text: "Hola",
  media: null,
  status: "sent",
  error: null,
  at: "2026-12-10T10:00:00+00:00",
  ...over,
});

describe("what the screen does with the answer to a reply", () => {
  test("accepted: the draft is cleared, the message is in the thread, nothing to say", () => {
    const message = row();
    expect(sendOutcome({ ok: true, message })).toEqual({
      clearDraft: true,
      message,
      notice: null,
      refresh: true,
    });
  });

  test("a message that did not go for sure keeps the draft: what was typed is never lost", () => {
    for (const error of [
      "window_closed",
      "failed",
      "not_configured",
      "invalid",
      "forbidden",
      "not_found",
      "timeout",
    ] as const) {
      const outcome = sendOutcome({ ok: false, error } as SendReply);
      expect({ error, clear: outcome.clearDraft }).toEqual({
        error,
        clear: false,
      });
      expect(outcome.notice).toBe(error);
    }
  });

  test("a message that may have gone out clears the draft (it is in the thread, failed, to be written again by hand) and says so", () => {
    const message = row({ status: "failed", error: "[unconfirmed] timeout" });
    expect(sendOutcome({ ok: false, error: "unconfirmed", message })).toEqual({
      clearDraft: true,
      message,
      notice: "unconfirmed",
      refresh: true,
    });
  });

  test("an `unconfirmed` that carries no message (the call ran out of time) keeps the draft: there is nothing in the thread to write again from", () => {
    expect(sendOutcome({ ok: false, error: "unconfirmed" })).toEqual({
      clearDraft: false,
      message: null,
      notice: "unconfirmed",
      refresh: true,
    });
  });

  test("a failed row that was written is shown in the thread", () => {
    const message = row({ status: "failed", error: "131026: undeliverable" });
    const outcome = sendOutcome({ ok: false, error: "failed", message });
    expect(outcome.message).toBe(message);
    expect(outcome.clearDraft).toBe(false);
  });

  test("a closed window or a missing conversation is read again; a refusal or a bad input is not", () => {
    expect(sendOutcome({ ok: false, error: "window_closed" }).refresh).toBe(
      true,
    );
    expect(sendOutcome({ ok: false, error: "not_found" }).refresh).toBe(true);
    expect(sendOutcome({ ok: false, error: "forbidden" }).refresh).toBe(false);
    expect(sendOutcome({ ok: false, error: "invalid" }).refresh).toBe(false);
  });

  test("a key nobody knows is a plain failure", () => {
    const outcome = sendOutcome({
      ok: false,
      error: "weird",
    } as unknown as SendReply);
    expect(outcome.notice).toBe("failed");
    expect(outcome.clearDraft).toBe(false);
  });

  test("an answer that never came: the draft stays, the thread is read, and the line says to look there first", () => {
    expect(unansweredOutcome()).toEqual({
      clearDraft: false,
      message: null,
      notice: "unknown",
      refresh: true,
    });
  });
});

describe("what the screen does with the answer to a template", () => {
  test("accepted: the message is in the thread and there is nothing to say", () => {
    const message = row({ kind: "template", text: "Hola Ana, seguimos aquí." });
    const reply: SendTemplateReply = { ok: true, message };
    expect(sendOutcome(reply)).toEqual({
      clearDraft: true,
      message,
      notice: null,
      refresh: true,
    });
  });

  test("a number that said STOP, and a template that stopped being sendable, are named, written nothing, and the list is drawn again", () => {
    for (const error of ["opted_out", "template_unavailable"] as const) {
      expect(sendOutcome({ ok: false, error })).toEqual({
        clearDraft: false,
        message: null,
        notice: error,
        refresh: true,
      });
    }
  });

  test("a template that may have gone out is the same case as a text: the row is in the thread, failed, and the team looks before sending again", () => {
    const message = row({
      kind: "template",
      status: "failed",
      error: "[unconfirmed] timeout",
    });
    const outcome = sendOutcome({ ok: false, error: "unconfirmed", message });
    expect(outcome.notice).toBe("unconfirmed");
    expect(outcome.message).toBe(message);
    expect(outcome.refresh).toBe(true);
  });
});

describe("writing a message again by hand", () => {
  test("its text goes in an empty box", () => {
    expect(draftWithRetry("", "Hola")).toBe("Hola");
    expect(draftWithRetry("  \n", "Hola")).toBe("Hola");
  });

  test("after what is already written, once", () => {
    expect(draftWithRetry("Antes", "Hola")).toBe("Antes\nHola");
    expect(draftWithRetry("Antes\nHola", "Hola")).toBe("Antes\nHola");
  });

  test("a message with no text changes nothing", () => {
    expect(draftWithRetry("Antes", null)).toBe("Antes");
  });
});

describe("a file that cannot go", () => {
  test("refused for what it is or what it weighs: nothing was written, the draft stays and the thread is not read again", () => {
    for (const error of ["unsupported", "too_large"] as const) {
      expect(sendOutcome({ ok: false, error })).toEqual({
        clearDraft: false,
        message: null,
        notice: error,
        refresh: false,
      });
    }
  });
});
