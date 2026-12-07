import { describe, expect, test } from "bun:test";
import { PARAM_MAX } from "@/lib/whatsapp/inbox/template-rules";
import type { ApiResult, TemplateListRead } from "./api";
import type { SendTemplateReply } from "@/lib/whatsapp/inbox/template-send";
import {
  fieldLength,
  fieldValue,
  previewOf,
  templateListState,
  templateSendCheck,
  templateSendResult,
  valuesFor,
} from "./template-state";

const two = {
  id: "t1",
  name: "seguimos",
  language: "es",
  body: "Hola {{1}}, hemos leído tu mensaje. {{2}}",
  paramCount: 2,
};
const none = {
  ...two,
  id: "t2",
  body: "Hemos leído tu mensaje.",
  paramCount: 0,
};

const read = (
  over: Partial<TemplateListRead> = {},
): ApiResult<TemplateListRead> => ({
  ok: true,
  value: { locale: "es", templates: [two, none], blocked: false, ...over },
});

describe("what the picker's list is", () => {
  test("not answered yet is loading", () => {
    expect(templateListState(null)).toEqual({ status: "loading" });
  });

  test("a read that failed is `failed` (try again), unless the session is over, which is `denied`", () => {
    for (const error of [
      "failed",
      "timeout",
      "network",
      "not_found",
      "invalid",
    ] as const) {
      expect(templateListState({ ok: false, error })).toEqual({
        status: "failed",
      });
    }
    expect(templateListState({ ok: false, error: "forbidden" })).toEqual({
      status: "denied",
    });
    expect(templateListState({ ok: false, error: "unauthenticated" })).toEqual({
      status: "denied",
    });
  });

  test("a number that said STOP gets no list, whatever the server also sent", () => {
    expect(templateListState(read({ blocked: true }))).toEqual({
      status: "blocked",
    });
  });

  test("no template to choose from is `empty`", () => {
    expect(templateListState(read({ templates: [] }))).toEqual({
      status: "empty",
    });
  });

  test("otherwise the templates, as they came", () => {
    expect(templateListState(read())).toEqual({
      status: "ready",
      templates: [two, none],
    });
  });
});

describe("the fields", () => {
  test("as many as the template has, keeping what was typed", () => {
    expect(valuesFor(two, [])).toEqual(["", ""]);
    expect(valuesFor(two, ["Ana"])).toEqual(["Ana", ""]);
    expect(valuesFor(two, ["Ana", "b", "c"])).toEqual(["Ana", "b"]);
    expect(valuesFor(none, ["Ana"])).toEqual([]);
    expect(valuesFor(null, ["Ana"])).toEqual([]);
  });

  test("a value is one line as it will be sent, and counted in characters", () => {
    expect(fieldValue("  Ana \n María ")).toBe("Ana María");
    expect(fieldLength("😀😀")).toBe(2);
    expect(fieldLength("   ")).toBe(0);
  });
});

describe("the message as she will read it", () => {
  test("the values go in; a field not filled keeps its place", () => {
    expect(previewOf(two, ["Ana", ""])).toBe(
      "Hola Ana, hemos leído tu mensaje. {{2}}",
    );
    expect(previewOf(two, ["  ", "  "])).toBe(
      "Hola {{1}}, hemos leído tu mensaje. {{2}}",
    );
    expect(previewOf(none, [])).toBe("Hemos leído tu mensaje.");
  });

  test("what she types is text: markup stays markup", () => {
    expect(previewOf(two, ["<b>Ana</b>", "x"])).toBe(
      "Hola <b>Ana</b>, hemos leído tu mensaje. x",
    );
  });
});

describe("whether it can be sent", () => {
  test("every field filled in: yes, with the values as they go", () => {
    expect(
      templateSendCheck({
        template: two,
        values: [" Ana ", "Un saludo"],
        sending: false,
      }),
    ).toEqual({ ok: true, params: ["Ana", "Un saludo"] });
  });

  test("a template with no fields can be sent as it is", () => {
    expect(
      templateSendCheck({ template: none, values: [], sending: false }),
    ).toEqual({
      ok: true,
      params: [],
    });
  });

  test("not with a field empty or of only blanks", () => {
    expect(
      templateSendCheck({ template: two, values: ["Ana", ""], sending: false }),
    ).toEqual({
      ok: false,
      reason: "incomplete",
    });
    expect(
      templateSendCheck({
        template: two,
        values: ["Ana", "   "],
        sending: false,
      }),
    ).toEqual({
      ok: false,
      reason: "incomplete",
    });
  });

  test("not with a field over the limit: refused, never cut", () => {
    const long = "x".repeat(PARAM_MAX + 1);
    expect(
      templateSendCheck({
        template: two,
        values: ["Ana", long],
        sending: false,
      }),
    ).toEqual({
      ok: false,
      reason: "too_long",
    });
    const fits = "x".repeat(PARAM_MAX);
    expect(
      templateSendCheck({
        template: two,
        values: ["Ana", fits],
        sending: false,
      }).ok,
    ).toBe(true);
  });

  test("not while a send is going, and not with no template chosen", () => {
    expect(
      templateSendCheck({ template: two, values: ["a", "b"], sending: true }),
    ).toEqual({
      ok: false,
      reason: "busy",
    });
    expect(
      templateSendCheck({ template: null, values: [], sending: false }),
    ).toEqual({
      ok: false,
      reason: "none",
    });
  });
});

describe("what the picker does once the send was answered", () => {
  const view = {
    id: "m",
    direction: "out",
    author: "team",
    kind: "template",
    text: "Hola",
    media: null,
    status: "sent",
    error: null,
    at: "2026-12-10T10:00:00+00:00",
  } as const;

  test("accepted clears the fields", () => {
    expect(templateSendResult({ ok: true, message: view })).toBe("accepted");
  });

  test("a STOP or a template that stopped being sendable means the list is read again", () => {
    for (const error of ["opted_out", "template_unavailable"] as const) {
      const reply: SendTemplateReply = { ok: false, error };
      expect(templateSendResult(reply)).toBe("refresh");
    }
  });

  test("anything else keeps what was typed, a message that may have gone out included", () => {
    for (const error of [
      "forbidden",
      "invalid",
      "not_found",
      "failed",
      "timeout",
      "unconfirmed",
      "not_configured",
    ] as const) {
      expect(templateSendResult({ ok: false, error })).toBe("kept");
    }
  });

  test("an answer that never came keeps them too", () => {
    expect(templateSendResult(null)).toBe("kept");
  });
});
