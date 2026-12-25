import { describe, expect, test } from "bun:test";
import { requestedBooking, transactionHref } from "./transaction-link";

const ID = "5c7afd5e-73b4-4c80-89fe-0e566fe8c92f";

describe("the link to a booking's transaction", () => {
  test("what the booking writes, the list reads", () => {
    const url = new URL(transactionHref(ID), "https://example.test");
    expect(url.pathname).toBe("/dashboard/transactions");
    expect(requestedBooking(url.searchParams)).toBe(ID);
  });

  test("no booking, or something that is not one, opens nothing", () => {
    for (const query of ["", "booking=", "booking=abc", "booking=1 or 1=1"]) {
      expect(requestedBooking(new URLSearchParams(query))).toBeNull();
    }
  });
});
