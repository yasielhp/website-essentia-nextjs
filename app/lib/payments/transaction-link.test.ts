import { describe, expect, test } from "bun:test";
import { requestedTransaction, transactionHref } from "./transaction-link";

const ID = "5c7afd5e-73b4-4c80-89fe-0e566fe8c92f";

describe("the link to one transaction", () => {
  test("what a booking, a bonus or a card writes, the list reads", () => {
    for (const kind of ["booking", "bonus", "gift"] as const) {
      const url = new URL(transactionHref(ID, kind), "https://example.test");
      expect(url.pathname).toBe("/dashboard/transactions");
      expect(requestedTransaction(url.searchParams)).toEqual({ kind, id: ID });
    }
  });

  test("nothing, or something that is not an id, opens nothing", () => {
    for (const query of ["", "booking=", "booking=abc", "gift=1 or 1=1"]) {
      expect(requestedTransaction(new URLSearchParams(query))).toBeNull();
    }
  });
});
