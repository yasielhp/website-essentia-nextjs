import { describe, expect, test } from "bun:test";
import {
  afterCursorFilter,
  decodeCursor,
  encodeCursor,
  isInstant,
  isUuid,
} from "./cursor";

const ID = "0f9d1c2e-3b4a-4c5d-8e6f-7a8b9c0d1e2f";
const T = "2026-12-05T10:00:00.123456+00:00";

/** A cursor as a hostile browser might write one: base64url of anything. */
const forged = (value: unknown) =>
  Buffer.from(
    typeof value === "string" ? value : JSON.stringify(value),
    "utf8",
  ).toString("base64url");

describe("the cursor of the list", () => {
  test("what is encoded is decoded the same, microseconds and all", () => {
    expect(decodeCursor(encodeCursor({ t: T, id: ID }))).toEqual({
      t: T,
      id: ID,
    });
    expect(decodeCursor(encodeCursor({ t: null, id: ID }))).toEqual({
      t: null,
      id: ID,
    });
  });

  test("it is one opaque, URL-safe word", () => {
    expect(encodeCursor({ t: T, id: ID })).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  test("anything that is not exactly an instant and a uuid is refused", () => {
    const refused = [
      undefined,
      null,
      42,
      "",
      "not base64 !",
      forged("not json"),
      forged([T, ID]),
      forged(null),
      forged({ t: T }),
      forged({ id: ID }),
      forged({ t: T, id: ID, extra: 1 }),
      forged({ t: 5, id: ID }),
      forged({ t: "yesterday", id: ID }),
      forged({ t: T, id: "not-a-uuid" }),
      forged({ t: T, id: 7 }),
      "a".repeat(201),
    ];
    for (const text of refused) expect(decodeCursor(text)).toBeNull();
  });

  test("a filter cannot be smuggled in through either half", () => {
    const attacks = [
      "2026-12-05T10:00:00Z),id.not.is.null,and(id.eq.x",
      "2026-12-05T10:00:00Z,id.gt.0",
      "2026-12-05T10:00:00Z)",
      "x or 1=1",
    ];
    for (const t of attacks) {
      expect(decodeCursor(forged({ t, id: ID }))).toBeNull();
    }
    expect(
      decodeCursor(forged({ t: T, id: `${ID},id.not.is.null` })),
    ).toBeNull();
    expect(decodeCursor(forged({ t: T, id: `${ID})` }))).toBeNull();
  });

  test("the filter is built from the re-written pair, in the order of the list", () => {
    expect(afterCursorFilter({ t: T, id: ID })).toBe(
      `last_message_at.lt.${T},and(last_message_at.eq.${T},id.lt.${ID}),last_message_at.is.null`,
    );
    expect(afterCursorFilter({ t: null, id: ID })).toBe(
      `and(last_message_at.is.null,id.lt.${ID})`,
    );
  });

  test("the two checks", () => {
    expect(isInstant("2026-12-05T10:00:00Z")).toBe(true);
    expect(isInstant("2026-12-05T10:00:00.123+00:00")).toBe(true);
    expect(isInstant("2026-12-05")).toBe(false);
    expect(isInstant(5)).toBe(false);
    expect(isUuid(ID)).toBe(true);
    expect(isUuid(ID.toUpperCase())).toBe(true);
    expect(isUuid("nope")).toBe(false);
  });
});
