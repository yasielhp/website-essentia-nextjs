import { describe, expect, test } from "bun:test";
import {
  GIFT_MESSAGE_MAX,
  GIFT_NAME_MAX,
  deliverOnBounds,
  giftPurchaseSchema,
} from "./schema";

const TIER = "6f1c2a4e-8d3b-4f5a-9c7e-1a2b3c4d5e6f";

const valid = {
  tierId: TIER,
  senderName: "Ana",
  senderEmail: "ana@example.test",
  recipientName: "Lucía",
  recipientEmail: "lucia@example.test",
  message: "Para ti",
  deliverOn: null,
  locale: "es" as const,
  expectedPriceCents: 7000,
};

const parse = (over: Record<string, unknown>) =>
  giftPurchaseSchema.safeParse({ ...valid, ...over });

describe("deliverOnBounds", () => {
  test("from the Canary day to a year ahead", () => {
    expect(deliverOnBounds(new Date("2026-12-07T10:00:00Z"))).toEqual({
      min: "2026-12-07",
      max: "2027-12-07",
    });
  });

  test("uses the Canary day, not the UTC one", () => {
    expect(deliverOnBounds(new Date("2026-07-14T23:30:00Z")).min).toBe(
      "2026-07-15",
    );
  });
});

describe("giftPurchaseSchema", () => {
  test("accepts a complete purchase and a purchase with no dedication", () => {
    expect(parse({}).success).toBe(true);
    const { message: _message, ...noMessage } = valid;
    void _message;
    expect(giftPurchaseSchema.safeParse(noMessage).success).toBe(true);
  });

  test("refuses any other key: a price cannot ride along", () => {
    for (const extra of [
      { priceCents: 1 },
      { price: 1 },
      { status: "paid" },
      { code: "ESS-AAAAAAAA" },
    ]) {
      expect(parse(extra).success).toBe(false);
    }
  });

  test("the price she was shown is required, in whole positive cents", () => {
    expect(parse({}).success).toBe(true);
    for (const bad of [undefined, null, 0, -1, 70.5, "7000", NaN, Infinity]) {
      expect(parse({ expectedPriceCents: bad }).success).toBe(false);
    }
  });

  test("the tier is a uuid", () => {
    expect(parse({ tierId: "nope" }).success).toBe(false);
    expect(parse({ tierId: "" }).success).toBe(false);
  });

  test("names are required, plain and capped in code points", () => {
    expect(parse({ senderName: "   " }).success).toBe(false);
    expect(parse({ recipientName: "" }).success).toBe(false);
    expect(parse({ senderName: "a".repeat(GIFT_NAME_MAX) }).success).toBe(true);
    expect(parse({ senderName: "a".repeat(GIFT_NAME_MAX + 1) }).success).toBe(
      false,
    );
    // Emoji count once, as a person counts them.
    expect(parse({ senderName: "😀".repeat(GIFT_NAME_MAX) }).success).toBe(
      true,
    );
    expect(parse({ senderName: "<b>Ana</b>" }).success).toBe(false);
    expect(parse({ recipientName: "A\nB" }).success).toBe(false);
    expect(parse({ recipientName: "A‮b" }).success).toBe(false);
    expect(parse({ recipientName: "A\uD800" }).success).toBe(false);
  });

  test("emails are emails", () => {
    expect(parse({ senderEmail: "ana" }).success).toBe(false);
    expect(parse({ recipientEmail: "a@b" }).success).toBe(false);
    expect(parse({ recipientEmail: `${"a".repeat(250)}@b.es` }).success).toBe(
      false,
    );
  });

  test("the dedication is plain text of at most 500 characters", () => {
    expect(parse({ message: "x".repeat(GIFT_MESSAGE_MAX) }).success).toBe(true);
    expect(parse({ message: "x".repeat(GIFT_MESSAGE_MAX + 1) }).success).toBe(
      false,
    );
    expect(parse({ message: "<script>" }).success).toBe(false);
    expect(parse({ message: "a > b" }).success).toBe(false);
    expect(parse({ message: "line\nbreak" }).success).toBe(false);
    expect(parse({ message: "tab\there" }).success).toBe(false);
    expect(parse({ message: "" }).success).toBe(true);
  });

  test("the language is es or en", () => {
    expect(parse({ locale: "fr" }).success).toBe(false);
    expect(parse({ locale: "en" }).success).toBe(true);
    expect(parse({ locale: undefined }).success).toBe(false);
  });

  test("deliverOn: null, today, a year ahead; nothing earlier or later", () => {
    const { min, max } = deliverOnBounds();
    expect(parse({ deliverOn: null }).success).toBe(true);
    expect(parse({ deliverOn: min }).success).toBe(true);
    expect(parse({ deliverOn: max }).success).toBe(true);
    expect(parse({ deliverOn: "2020-01-01" }).success).toBe(false);
    expect(parse({ deliverOn: "2999-01-01" }).success).toBe(false);
    expect(parse({ deliverOn: undefined }).success).toBe(false);
  });

  test("deliverOn must be a real day", () => {
    for (const bad of [
      "2027-02-31",
      "tomorrow",
      "2027-1-1",
      "",
      "2027-13-01",
    ]) {
      expect(parse({ deliverOn: bad }).success).toBe(false);
    }
  });
});
