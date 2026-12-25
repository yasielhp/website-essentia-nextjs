import { describe, expect, test } from "bun:test";
import { toGiftTreatment } from "@/lib/gifts/catalog";
import { cardMeta, toTierPrices } from "@/lib/treatments/prices";
import { toSessionTypes } from "@/lib/whatsapp/agent/tools";
import { announcedMinutes, clientDuration } from "./announced";
import { readClientDuration } from "./announced-read";

const SIGNATURE = { duration_minutes: 150, announced_minutes: 120 };

describe("announcedMinutes", () => {
  test("the advertised length when there is one, else the reserved one", () => {
    expect(announcedMinutes(SIGNATURE)).toBe(120);
    expect(announcedMinutes({ duration_minutes: 60 })).toBe(60);
    expect(
      announcedMinutes({ duration_minutes: 60, announced_minutes: null }),
    ).toBe(60);
    expect(announcedMinutes({ duration_minutes: null })).toBeNull();
  });

  test("one longer than the reserved, or with nothing reserved, is not one", () => {
    expect(
      announcedMinutes({ duration_minutes: 60, announced_minutes: 90 }),
    ).toBe(60);
    expect(
      announcedMinutes({ duration_minutes: null, announced_minutes: 90 }),
    ).toBeNull();
  });
});

describe("clientDuration: what a message about a booking says", () => {
  test("the reserved length of the booking is replaced by the advertised one", () => {
    expect(clientDuration("150 min", SIGNATURE)).toBe("120 min");
  });

  test("anything else is left as the booking has it", () => {
    expect(clientDuration("90 min", SIGNATURE)).toBe("90 min");
    expect(clientDuration("150 min", { duration_minutes: 150 })).toBe(
      "150 min",
    );
    expect(clientDuration("150 min", null)).toBe("150 min");
    expect(clientDuration("", SIGNATURE)).toBe("");
    expect(clientDuration(null, SIGNATURE)).toBeNull();
  });
});

describe("readClientDuration fails open", () => {
  const db = (answer: () => unknown) => ({
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => answer() }),
      }),
    }),
  });

  test("the session type of the booking decides", async () => {
    const found = db(() => ({
      data: { service_tiers: SIGNATURE },
      error: null,
    }));
    expect(await readClientDuration(found, "b1", "150 min")).toBe("120 min");
  });

  test("an error, a missing column or a throw leaves the booking's own", async () => {
    const refused = db(() => ({ data: null, error: { code: "42703" } }));
    const broken = db(() => {
      throw new Error("down");
    });
    expect(await readClientDuration(refused, "b1", "150 min")).toBe("150 min");
    expect(await readClientDuration(broken, "b1", "150 min")).toBe("150 min");
  });
});

describe("a session type reserved for 150 and advertised as 120", () => {
  const row = {
    id: "11111111-1111-4111-8111-111111111111",
    service_id: "manual-therapies",
    label: "Essentia Signature",
    ...SIGNATURE,
    price_eur: 350,
    price_center_eur: 350,
    active: true,
    sort_order: 0,
  };

  test("the card that says 120 min finds it and prints its price", () => {
    expect(
      cardMeta(toTierPrices([row]), "Essentia Signature", ["120 min"], "en"),
    ).toBe("120 min · €350");
  });

  test("the gift card is of 120 minutes", () => {
    expect(toGiftTreatment(row)?.minutes).toBe(120);
  });

  test("the agent keeps 150 for the calendar and 120 to say", () => {
    expect(toSessionTypes([row])[0]).toMatchObject({
      durationMinutes: 150,
      announcedMinutes: 120,
    });
  });
});
