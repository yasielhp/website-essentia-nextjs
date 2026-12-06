import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isAwaitingBankPayment } from "./awaiting-payment";
import { isExpiredUnpaid } from "./expire-unpaid";

const web = (over: Record<string, string | null> = {}) => ({
  status: "pending",
  payment_status: "pending",
  payment_mode: "full",
  ...over,
});

describe("isAwaitingBankPayment", () => {
  test("a web booking made at the last step, its payment pending or refused, paid online: waiting for the bank", () => {
    expect(isAwaitingBankPayment(web())).toBe(true);
    expect(isAwaitingBankPayment(web({ payment_status: "failed" }))).toBe(true);
    // A deposit booked before 2026-11-24 waits the same way.
    expect(isAwaitingBankPayment(web({ payment_mode: "deposit" }))).toBe(true);
  });

  test("any other status is not: a draft, a confirmed, paid, completed or cancelled booking", () => {
    for (const status of [
      "draft",
      "confirmed",
      "paid",
      "completed",
      "cancelled",
      null,
    ]) {
      expect(isAwaitingBankPayment(web({ status }))).toBe(false);
    }
  });

  test("money in, or a refund, is the bank's answer: not waiting", () => {
    for (const payment_status of [
      "paid",
      "deposit_paid",
      "refunded",
      null,
      "",
    ]) {
      expect(isAwaitingBankPayment(web({ payment_status }))).toBe(false);
    }
  });

  test("a pending booking that is not paid online (made before deposits, a desk booking paid at the centre) is not at the bank", () => {
    for (const payment_mode of ["none", "bonus", "center", null, ""]) {
      expect(isAwaitingBankPayment(web({ payment_mode }))).toBe(false);
    }
  });

  test("it is the expiry cron's rule: a booking the cron can release is one waiting for the bank, and only those", () => {
    const old = {
      created_by_role: "anonymous",
      created_at: "2026-12-01T10:00:00Z",
    };
    const now = new Date("2026-12-01T12:00:00Z");
    for (const status of ["pending", "confirmed", "draft"]) {
      for (const payment_status of ["pending", "failed", "paid"]) {
        for (const payment_mode of ["full", "deposit", "none", null]) {
          const row = { status, payment_status, payment_mode, ...old };
          expect({ row, expires: isExpiredUnpaid(row, now) }).toEqual({
            row,
            expires: isAwaitingBankPayment(row),
          });
        }
      }
    }
  });

  test("the cron's query asks for the same states", () => {
    const source = readFileSync(
      join(import.meta.dir, "run-expire-unpaid.ts"),
      "utf8",
    );
    expect(source).toContain(
      '.in("payment_status", [...AWAITING_PAYMENT_STATUSES])',
    );
    expect(source).toContain('.in("payment_mode", [...ONLINE_PAYMENT_MODES])');
  });
});
