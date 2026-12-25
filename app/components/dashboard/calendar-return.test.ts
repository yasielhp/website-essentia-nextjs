import { describe, expect, test } from "bun:test";
import en from "../../../messages/en/dashboard.json";
import es from "../../../messages/es/dashboard.json";
import { readCalendarReturn } from "./calendar-return";

const at = (path: string) => readCalendarReturn(`https://x.test${path}`);

describe("readCalendarReturn", () => {
  test("nothing from Google, nothing to say", () => {
    expect(at("/dashboard/account?service_id=a")).toBeNull();
  });

  test("connected, keeping the rest of the address", () => {
    expect(at("/dashboard/account?service_id=a&calendar_connected=1")).toEqual({
      key: "connected",
      clean: "/dashboard/account?service_id=a",
    });
    expect(at("/dashboard/bookings/settings?connected=1")?.key).toBe(
      "connected",
    );
  });

  test("a known code has its own message, anything else the general one", () => {
    for (const code of [
      "access_denied",
      "missing_params",
      "invalid_state",
      "forbidden",
      "token_exchange_failed",
    ] as const) {
      expect(at(`/dashboard/account?error=${code}`)).toEqual({
        key: code,
        clean: "/dashboard/account",
      });
    }
    expect(at("/dashboard/account?error=%3Cscript%3E")?.key).toBe("failed");
  });

  test("every message exists in both languages", () => {
    for (const messages of [en, es]) {
      expect(Object.keys(messages.calendarReturn).sort()).toEqual([
        "access_denied",
        "connected",
        "failed",
        "forbidden",
        "invalid_state",
        "missing_params",
        "token_exchange_failed",
      ]);
    }
  });
});
