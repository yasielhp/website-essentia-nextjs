import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import en from "../../../../messages/en/booking.json";
import es from "../../../../messages/es/booking.json";

/**
 * Where the pieces of «reserving with help» are mounted, and what is left
 * alone. What each piece does is tested beside it (`help.test.ts`,
 * `help-button.test.tsx`, `booking-ways.test.tsx`, `pay-in-full-note.test.tsx`,
 * `app/lib/whatsapp-link.test.ts`); the form's own logic (steps locked, resume,
 * coupons, claims) is pinned by its own tests, which these additions leave
 * alone. All of it read from the source.
 */
const read = (...parts: string[]) =>
  readFileSync(join(import.meta.dir, ...parts), "utf8");
const PAGES = join(
  import.meta.dir,
  "..",
  "..",
  "..",
  "(site)",
  "[locale]",
  "(page)",
  "booking",
);

const SECTION = read("booking-section.tsx");
const STEPPER = read("booking-stepper.tsx");
const CONTENT = read("booking-content.tsx");
const CONFIRM_STEP = read("steps", "confirm-step.tsx");
const CONFIRMATION = readFileSync(
  join(PAGES, "confirmation", "confirmation-content.tsx"),
  "utf8",
);

describe("the two ways to book are on the booking page, over the form, and the form is always there", () => {
  test("the page's section draws them between its heading and the form", () => {
    expect(SECTION).toContain('import { BookingWays } from "./booking-ways";');
    const heading = SECTION.indexOf("<h1");
    const ways = SECTION.indexOf("<BookingWays />");
    const form = SECTION.indexOf("<BookingStepper />");
    expect(heading).toBeGreaterThan(0);
    expect(ways).toBeGreaterThan(heading);
    expect(form).toBeGreaterThan(ways);
  });

  test("the form is never behind a condition, a tab or a toggle", () => {
    expect(SECTION.match(/<BookingStepper \/>/g)).toHaveLength(1);
    expect(SECTION).not.toMatch(/\?\s*<BookingStepper|&&\s*<BookingStepper/);
    expect(SECTION).not.toMatch(/useState|"use client"/);
    expect(read("booking-ways.tsx")).not.toMatch(/useState|"use client"/);
  });
});

describe("the help button is there from the first moment and on every step", () => {
  test("while the form loads (and in the page's own HTML) the stepper shows it for the first step", () => {
    expect(STEPPER).toContain(
      'loading: () => <BookingHelpButton stepId="service" />',
    );
    expect(STEPPER).toContain("ssr: false");
  });

  test("the form puts its own, for the step on screen, in both of its views: the one that waits for a resumed booking and the form itself", () => {
    expect(CONTENT).toContain(
      'import { BookingHelpButton } from "./help-button";',
    );
    expect(
      CONTENT.match(/<BookingHelpButton stepId=\{currentStepId\} \/>/g),
    ).toHaveLength(2);
    // The step it names is computed before the early return that waits for a
    // resumed booking, so both views have it.
    const stepId = CONTENT.indexOf("const currentStepId =");
    const waiting = CONTENT.indexOf('if (resumeView.phase === "loading")');
    expect(stepId).toBeGreaterThan(0);
    expect(waiting).toBeGreaterThan(stepId);
    const first = CONTENT.indexOf("<BookingHelpButton");
    const second = CONTENT.indexOf("<BookingHelpButton", first + 1);
    expect(first).toBeGreaterThan(waiting);
    expect(second).toBeGreaterThan(first);
  });

  test("it is out of the way of the form: after the payment window's block, outside every condition", () => {
    const overlay = CONTENT.indexOf("<PaymentOverlay");
    const button = CONTENT.lastIndexOf("<BookingHelpButton");
    expect(button).toBeGreaterThan(overlay);
    const between = CONTENT.slice(overlay, button);
    // The payment window's own block has closed before it.
    expect(between).toContain(")}");
    expect(CONTENT.slice(button)).toMatch(
      /^<BookingHelpButton stepId=\{currentStepId\} \/>\s*<\/div>\s*\);\s*\}/,
    );
  });

  test("the form's logic was not touched: the pinned markers are all still there", () => {
    for (const marker of [
      "const resumeHandled = useRef(false);",
      "}, [firstStep, offered]);",
      "const locked = stepsLocked(settled);",
      "const startAgain = async",
      "backHidden={locked}",
    ]) {
      expect(CONTENT).toContain(marker);
    }
  });
});

describe("the pay-in-full note is in the payment step and in the confirmation", () => {
  test("in the payment card, between its heading and the cancellation rule, which stays", () => {
    expect(CONFIRM_STEP).toContain(
      'import { PayInFullNote } from "../pay-in-full-note";',
    );
    const heading = CONFIRM_STEP.indexOf('t("paymentHeading")');
    const note = CONFIRM_STEP.indexOf("<PayInFullNote />");
    const rule = CONFIRM_STEP.indexOf('t("cancellationNote")');
    expect(heading).toBeGreaterThan(0);
    expect(note).toBeGreaterThan(heading);
    expect(rule).toBeGreaterThan(note);
  });

  test("in the confirmation, for a booking just paid and for one that was already, centred", () => {
    expect(CONFIRMATION).toContain(
      'import { PayInFullNote } from "@/components/sections/booking/pay-in-full-note";',
    );
    expect(CONFIRMATION.match(/<PayInFullNote /g)).toHaveLength(1);
    expect(CONFIRMATION).toContain('<PayInFullNote align="center" />');
    // Not inside the branch on `alreadyPaid`: it is drawn for both.
    const note = CONFIRMATION.indexOf("<PayInFullNote");
    const before = CONFIRMATION.slice(
      CONFIRMATION.lastIndexOf("\n", note - 80),
      note,
    );
    expect(before).not.toContain("alreadyPaid");
  });

  test("not on the pages that say the hour was NOT reserved", () => {
    for (const page of [
      "requested/requested-content.tsx",
      "cancel/cancel-content.tsx",
    ]) {
      expect(readFileSync(join(PAGES, page), "utf8")).not.toContain(
        "PayInFullNote",
      );
    }
  });
});

describe("the centre's number is written once", () => {
  const ROOT = join(import.meta.dir, "..", "..", "..", "..");
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        return name === "node_modules" || name === ".next" ? [] : files(path);
      }
      return /\.(tsx?|json)$/.test(name) && !/\.test\./.test(name)
        ? [path]
        : [];
    });
  // The code, not what is said about it: a comment may name the number.
  const withoutComments = (text: string) =>
    text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const holding = (needle: RegExp) =>
    [...files(join(ROOT, "app")), ...files(join(ROOT, "messages"))]
      .filter((path) =>
        needle.test(withoutComments(readFileSync(path, "utf8"))),
      )
      .map((path) => path.slice(ROOT.length + 1))
      .sort();

  test("the digits are in `app/constants/contact.tsx` and nowhere else in the app or the translations", () => {
    expect(holding(/34711510031|711\s?51\s?00\s?31/)).toEqual([
      "app/constants/contact.tsx",
    ]);
  });

  test("and the wa.me address is built in one place", () => {
    // The two privacy pages NAME the service in words (`wa.me`), to tell the
    // visitor where a button leads; they build no address, and say so here.
    const PROSE = [
      "app/(site)/[locale]/(page)/(legal)/privacy/content-en.tsx",
      "app/(site)/[locale]/(page)/(legal)/privacy/content-es.tsx",
    ];
    const holders = holding(/wa\.me/);
    expect(holders.filter((path) => !PROSE.includes(path))).toEqual([
      "app/lib/whatsapp-link.ts",
    ]);
    for (const path of PROSE) {
      expect(holders).toContain(path);
      expect(readFileSync(join(ROOT, path), "utf8")).not.toMatch(
        /https?:\/\/wa\.me|wa\.me\/\d/,
      );
    }
  });
});

describe("the new texts", () => {
  const sets = (messages: typeof es) => ({
    ways: messages.ways,
    help: messages.help,
    payInFull: messages.payInFull,
  });
  const keyPaths = (value: unknown, prefix = ""): string[] =>
    typeof value === "object" && value !== null
      ? Object.entries(value).flatMap(([k, v]) =>
          keyPaths(v, prefix ? `${prefix}.${k}` : k),
        )
      : [prefix];

  test("Spanish and English have exactly the same keys", () => {
    expect(keyPaths(sets(es)).sort()).toEqual(keyPaths(sets(en)).sort());
  });

  test("every key is read by the component that shows it", () => {
    const used = {
      ways: read("booking-ways.tsx"),
      help: read("help-button.tsx"),
      payInFull: read("pay-in-full-note.tsx"),
    };
    for (const [group, source] of Object.entries(used)) {
      // Each component reads its own namespace (`booking.<group>`), so the key
      // it asks for is the path inside the group.
      const inside = keyPaths((sets(es) as Record<string, unknown>)[group]);
      expect(inside.length).toBeGreaterThan(0);
      for (const key of inside) {
        expect(`${group}.${key}: ${source.includes(`"${key}"`)}`).toBe(
          `${group}.${key}: true`,
        );
      }
    }
  });

  test("no euro sign, no figure and no word of health in any of them", () => {
    for (const messages of [es, en]) {
      const text = keyPaths(sets(messages))
        .map((path) =>
          path
            .split(".")
            .reduce<unknown>(
              (node, part) => (node as Record<string, unknown>)[part],
              sets(messages),
            ),
        )
        .join(" ");
      expect(text).not.toMatch(/€|\d/);
      expect(text).not.toMatch(/salud|health|clínic|clinic|médic|medical/i);
    }
  });
});
