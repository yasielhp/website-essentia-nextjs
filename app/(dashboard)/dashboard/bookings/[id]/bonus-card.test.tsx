import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import es from "../../../../../messages/es/dashboard.json";
import { bonusState } from "@/lib/bonuses/state";
import type { ContactBonus } from "@/types/bonus";
import { BonusCard } from "./bonus-card";

const bonus = (over: Partial<ContactBonus> = {}): ContactBonus => ({
  id: "bonus-1",
  planId: null,
  tierId: "t",
  tierLabel: "Drenaje",
  sessionsTotal: 5,
  priceEur: 450,
  paidMethod: "cash",
  purchasedAt: "2026-12-01",
  expiresAt: "2999-06-30",
  notes: null,
  voidedAt: null,
  voidReason: null,
  used: 2,
  remaining: 3,
  lost: 0,
  bookings: [],
  ...over,
});

describe("the bonus of a booking", () => {
  test("is a card with what it is, its sessions, its last day and its state, and opens that bonus", () => {
    const html = renderToStaticMarkup(
      <NextIntlClientProvider locale="es" messages={{ dashboard: es }}>
        <BonusCard bonus={bonus()} contactId="contact-1" />
      </NextIntlClientProvider>,
    );
    expect(html).toContain(
      'href="/dashboard/contacts/contact-1?tab=bonuses&amp;bonus=bonus-1"',
    );
    for (const text of [
      ">Bono</h2>",
      "Bono de 5 sesiones",
      "2/5",
      "30/06/2999",
      "Activo",
    ]) {
      expect(html).toContain(text);
    }
  });

  test("its state: voided first, then used up, then expired", () => {
    const at = (over: Partial<ContactBonus>) =>
      bonusState(bonus(over), "2026-12-25");
    expect(at({ voidedAt: "2026-12-20", remaining: 0 })).toBe("voided");
    expect(at({ remaining: 0, expiresAt: "2026-12-24" })).toBe("used");
    expect(at({ expiresAt: "2026-12-24" })).toBe("expired");
    expect(at({ expiresAt: "2026-12-25" })).toBe("active");
  });
});
