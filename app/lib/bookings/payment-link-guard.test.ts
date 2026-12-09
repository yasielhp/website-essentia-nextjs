import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * Guards of the PAYMENT LINK (point 2.5 of the corrections), read from the
 * source. They are reminders: the barriers are the signature of the token, the
 * checkout's own judgement of the booking and the database. A new module that
 * touches the link adds itself to a list here ON PURPOSE, in the same change.
 *
 *  - WHO MINTS a token: only `issue-payment-link.ts`, which first checks the
 *    booking may have one and writes its deadline to the history. Nothing else
 *    signs a pay token, and nothing turns a token into a claim.
 *  - WHO ACCEPTS a token: the checkout route (to open a payment, with the total
 *    shown required) and the payment page's loader (to show the booking). Both
 *    only read the token; neither writes a cookie.
 *  - WHO WRITES the deadline entry (`payment_link`): only the module that mints.
 *    The modules that read it are the ones that judge the deadline.
 */

const ROOT = join(import.meta.dir, "..", "..", "..");
const SOURCE = /\.(tsx?|jsx?|mjs|cjs)$/;
const TEST = /\.test\.(tsx?|jsx?|mjs|cjs)$/;
const under = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return under(path);
    return SOURCE.test(entry.name) && !TEST.test(entry.name) ? [path] : [];
  });
const all = [...under(join(ROOT, "app")), ...under(join(ROOT, "scripts"))]
  .map((path) => relative(ROOT, path))
  .sort();
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const code = (path: string) =>
  read(path)
    .split("\n")
    .filter((line) => !/^\s*(\/\/|\/?\*)/.test(line))
    .join("\n");
const using = (pattern: RegExp) =>
  all.filter((path) => pattern.test(code(path))).sort();

const TOKEN_MODULE = "app/lib/bookings/pay-token.ts";
const MINTER = "app/lib/bookings/issue-payment-link.ts";
const CHECKOUT = "app/api/checkout/booking-session/route.ts";

describe("who mints and who accepts a pay token", () => {
  test("only the module that checks the booking and writes the deadline signs one", () => {
    expect(
      using(/\bpayTokenFor\s*\(/).filter((p) => p !== TOKEN_MODULE),
    ).toEqual([MINTER]);
  });

  test("only the checkout and the payment page's loader verify one", () => {
    expect(
      using(/\b(verifyPayToken|payTokenIsFor)\s*\(/).filter(
        (p) => p !== TOKEN_MODULE,
      ),
    ).toEqual(["app/lib/bookings/pay-page.ts", CHECKOUT].sort());
  });

  test("nothing turns a token into a claim, and the checkout sets no cookie", () => {
    // A claim also releases the booking at the bank's cancel address and
    // applies a coupon; a link sent over WhatsApp must do neither.
    for (const path of [TOKEN_MODULE, MINTER, CHECKOUT]) {
      expect({ path, claim: /\bclaimFor\s*\(/.test(code(path)) }).toEqual({
        path,
        claim: false,
      });
    }
    expect(code(CHECKOUT)).not.toMatch(
      /cookies\.set|set-cookie|\.cookies\s*\.\s*set/i,
    );
    expect(code(TOKEN_MODULE)).not.toMatch(/draft-claim/);
  });

  test("the token never reaches an address the proxy's matcher would skip: no dot in it", () => {
    // The matcher leaves out every path that has a dot; the token is a path
    // segment of the payment page.
    expect(code(TOKEN_MODULE)).toContain('split("~")');
    expect(code(TOKEN_MODULE)).toContain("${payload}~${");
  });

  test("the checkout requires the total shown whenever a token is the way in", () => {
    const route = code(CHECKOUT);
    expect(route).toContain('holdsLink && expectation.kind !== "cents"');
    // The token is judged for the booking asked about, after the claim's own check.
    expect(route.indexOf("holdsClaim(")).toBeLessThan(
      route.indexOf("payTokenIsFor("),
    );
  });
});

describe("who writes and who reads the deadline of a link", () => {
  test("the entry is inserted by the minting module and by no other", () => {
    const writers = all.filter((path) => {
      const source = code(path);
      return (
        /["']payment_link["']/.test(source) && /\.insert\s*\(/.test(source)
      );
    });
    expect(writers).toEqual([MINTER]);
  });

  test("it is named by the modules that judge the deadline and by nothing else", () => {
    expect(using(/["']payment_link["']/)).toEqual(
      [
        MINTER,
        "app/lib/bookings/payment-link.ts",
        "app/lib/bookings/run-expire-unpaid.ts",
        "app/lib/booking-events/types.ts",
      ].sort(),
    );
  });

  test("the deadline entry is written strictly: a failed insert means no link", () => {
    const source = code(MINTER);
    const insert = source.indexOf('.from("booking_events").insert(');
    const check = source.indexOf("written.error", insert);
    const url = source.indexOf("payUrl(", insert);
    expect(insert).toBeGreaterThan(-1);
    expect(check).toBeGreaterThan(insert);
    expect(url).toBeGreaterThan(check);
    // Not the best-effort writer, which swallows a refused insert.
    expect(source).not.toMatch(/recordBookingEvent/);
  });
});

describe("the release of an unpaid link booking", () => {
  test("only touches the desk's pending, unpaid bookings, with the guard repeated in the write", () => {
    const source = code("app/lib/bookings/run-expire-unpaid.ts");
    const start = source.indexOf("async function releaseExpiredPayLinks");
    const body = source.slice(start, source.indexOf("\n}\n", start));
    expect(body).toContain('.in("created_by_role", [...DESK_ROLES])');
    expect(body).toContain('.eq("status", "pending")');
    expect(body).toContain('.in("payment_status", ["pending", "failed"])');
    expect(body).toContain("PAY_LINK_EXPIRED_SUMMARY");
    // Never the web's words, which find the bookings owed an email.
    expect(body.replace(/PAY_LINK_EXPIRED_SUMMARY/g, "")).not.toMatch(
      /\b(EXPIRED_SUMMARY|RELEASE_SUMMARY)\b/,
    );
    expect(body).not.toContain("notifyPaymentIncomplete");
  });
});
