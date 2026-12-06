import { describe, expect, test } from "bun:test";
import { casesFor } from "@/emails/defaults/legacy-cases";
import { MESSAGE_CATALOG, MESSAGE_KEYS } from "./catalog";
import {
  fixedBlocks,
  fixedBlocksByKind,
  fixedBlocksSplit,
} from "./fixed-blocks";

/**
 * The fixed blocks are copies and re-compositions of markup the legacy
 * templates print. Nothing but this test notices when one of them drifts, so
 * it checks the markup itself: every block must appear, character for
 * character once whitespace is normalised, in the HTML the legacy function of
 * its message produces, and the blocks must appear in the same order.
 */

const normalise = (html: string) =>
  html.replace(/\s+/g, " ").replace(/>\s+/g, ">").replace(/\s+</g, "<").trim();

describe("the fixed blocks are the legacy markup", () => {
  for (const key of MESSAGE_KEYS) {
    for (const locale of ["es", "en"] as const) {
      for (const c of casesFor(key, locale)) {
        test(`${key}/${locale} (${c.label}): every block is in the legacy HTML, in order`, () => {
          const legacy = normalise(c.legacy);
          let from = 0;
          for (const block of fixedBlocks(key, c.fixed)) {
            const at = legacy.indexOf(normalise(block), from);
            expect(at).toBeGreaterThanOrEqual(0);
            from = at + 1;
          }
        });
      }
    }
  }
});

describe("hostile values in the booking data", () => {
  const HOSTILE = `"><script>alert(1)</script> & 'x'`;

  for (const key of MESSAGE_KEYS) {
    test(`${key}: nothing from the booking reaches the HTML unescaped`, () => {
      const [c] = casesFor(key, "es");
      const html = Object.values(
        fixedBlocksByKind(key, {
          ...c!.fixed,
          service: HOSTILE,
          sessionType: HOSTILE,
          date: HOSTILE,
          time: HOSTILE,
          duration: HOSTILE,
          bonus: c!.fixed.bonus && {
            ...c!.fixed.bonus,
            amount: HOSTILE,
            expiresOn: HOSTILE,
          },
        }),
      ).join("\n");
      expect(html).not.toContain("<script");
      expect(html).not.toContain(`"><`);
      // Escaped, not dropped: the text is still there for a human to read.
      // (The consent request and the payment-not-completed email have only a
      // button: no block of theirs prints the booking's data.)
      if (key !== "consent_request" && key !== "booking_payment_incomplete") {
        expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
        expect(html).toContain("&amp;");
      }
    });
  }

  test("the calendar link carries the raw title once, encoded, not escaped twice", () => {
    const [c] = casesFor("booking_confirmed", "es");
    const html = fixedBlocksByKind("booking_confirmed", {
      ...c!.fixed,
      service: "Masaje & Spa",
    }).calendar_button;
    // The `&` in the title is encoded once, by URLSearchParams (`%26`). The
    // helper writes the URL into the href as it is, separators included, and
    // does not escape it as HTML: so the title is not escaped a second time.
    expect(html).toContain("?action=TEMPLATE&text=");
    expect(html).toContain("Masaje+%26+Spa");
    expect(html).not.toContain("&amp;amp;");
  });
});

describe("the blocks by kind", () => {
  for (const key of MESSAGE_KEYS) {
    test(`${key}: a message draws exactly the blocks its catalogue entry lists`, () => {
      const [c] = casesFor(key, "es");
      const drawn = Object.keys(fixedBlocksByKind(key, c!.fixed)).sort();
      expect(drawn).toEqual([...MESSAGE_CATALOG[key].fixed].sort());
    });
  }

  test("a block whose condition does not hold is the empty string, not a missing key", () => {
    const [paid] = casesFor("booking_paid", "es");
    const noDebt = fixedBlocksByKind("booking_paid", {
      ...paid!.fixed,
      owedEur: 0,
      consentUrl: null,
    });
    expect(noDebt.payment_note).toBe("");
    expect(noDebt.consent_button).toBe("");
    expect(noDebt.details_card).not.toBe("");
    const [confirmed] = casesFor("booking_confirmed", "es");
    const noLink = fixedBlocksByKind("booking_confirmed", {
      ...confirmed!.fixed,
      cancelUrl: null,
    });
    expect(noLink.cancel_link).toBe("");
    expect(noLink.details_card).not.toBe("");
  });

  test("the legacy order is the document's default order: before the closing sentence, then after it", () => {
    for (const key of MESSAGE_KEYS) {
      const [c] = casesFor(key, "es");
      const byKind = fixedBlocksByKind(key, c!.fixed);
      const { before, after } = fixedBlocksSplit(key, c!.fixed);
      const expectBefore = MESSAGE_CATALOG[key].fixed
        .filter((b) => !MESSAGE_CATALOG[key].afterClosing.includes(b))
        .map((b) => byKind[b] ?? "")
        .filter(Boolean);
      expect(before).toEqual(expectBefore);
      expect(after.length).toBe(
        MESSAGE_CATALOG[key].afterClosing.filter((b) => byKind[b]).length,
      );
    }
  });
});
