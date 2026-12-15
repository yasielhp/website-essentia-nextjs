import { describe, expect, test } from "bun:test";
import enDashboard from "../../../messages/en/dashboard.json";
import esDashboard from "../../../messages/es/dashboard.json";
import {
  REDSYS_REASON_KINDS,
  normalizeRedsysCode,
  redsysCodeOfError,
  redsysReasonKind,
} from "./redsys-response";

describe("Redsys's response code", () => {
  test("is read from the history entry the webhook writes", () => {
    expect(redsysCodeOfError("Ds_Response 9915")).toBe("9915");
    expect(redsysCodeOfError(" Ds_Response 190 ")).toBe("0190");
    expect(redsysCodeOfError(null)).toBeNull();
    expect(redsysCodeOfError("")).toBeNull();
    expect(redsysCodeOfError("Ds_Response")).toBeNull();
    expect(redsysCodeOfError("message_off")).toBeNull();
    expect(redsysCodeOfError("Ds_Response 99155")).toBeNull();
  });

  test("is four digits whatever way it came", () => {
    expect(normalizeRedsysCode("912")).toBe("0912");
    expect(normalizeRedsysCode("0912")).toBe("0912");
    expect(normalizeRedsysCode("SIS0051")).toBeNull();
    expect(normalizeRedsysCode("")).toBeNull();
  });
});

describe("what a refusal means", () => {
  test("the client pressing «Cancelar» is not a declined card (the case of 2026-12-15)", () => {
    expect(redsysReasonKind("9915")).toBe("user_cancelled");
  });

  test("the common refusals", () => {
    expect(redsysReasonKind("0116")).toBe("insufficient_funds");
    expect(redsysReasonKind("0101")).toBe("expired_card");
    expect(redsysReasonKind("0191")).toBe("expired_card");
    expect(redsysReasonKind("0129")).toBe("wrong_cvv");
    expect(redsysReasonKind("0184")).toBe("authentication_failed");
    expect(redsysReasonKind("0195")).toBe("authentication_failed");
    expect(redsysReasonKind("0102")).toBe("fraud_suspected");
    expect(redsysReasonKind("9093")).toBe("card_not_accepted");
    expect(redsysReasonKind("0190")).toBe("issuer_declined");
    expect(redsysReasonKind("0174")).toBe("issuer_declined");
    expect(redsysReasonKind("912")).toBe("issuer_unavailable");
    expect(redsysReasonKind("9912")).toBe("issuer_unavailable");
    expect(redsysReasonKind("9999")).toBe("left_halfway");
    expect(redsysReasonKind("0904")).toBe("merchant_setup");
    expect(redsysReasonKind("0909")).toBe("system_error");
  });

  test("a code not listed, or none, is unknown and never a guess", () => {
    expect(redsysReasonKind("0000")).toBe("unknown");
    expect(redsysReasonKind("8102")).toBe("unknown");
    expect(redsysReasonKind(null)).toBe("unknown");
    expect(redsysReasonKind("abc")).toBe("unknown");
  });

  test("every kind is said in both languages, title and what to do", () => {
    for (const messages of [esDashboard, enDashboard]) {
      const redsys = messages.transactions.redsys as Record<
        string,
        { title: string; hint: string }
      >;
      expect(Object.keys(redsys).sort()).toEqual(
        [...REDSYS_REASON_KINDS].sort(),
      );
      for (const kind of REDSYS_REASON_KINDS) {
        expect(redsys[kind].title.trim().length).toBeGreaterThan(0);
        expect(redsys[kind].hint.trim().length).toBeGreaterThan(0);
      }
    }
  });
});
