import { describe, expect, test } from "bun:test";
import { offeredStates, passesFilters } from "./uses-view";

const ana = {
  email: "Ana@example.com",
  bookingStatus: "confirmed",
  live: true,
};
const bea = { email: "bea@example.com", bookingStatus: null, live: true };
const cris = {
  email: "cris@example.com",
  bookingStatus: "cancelled",
  live: false,
};

describe("the filters of a coupon's uses", () => {
  const found = (filters: Parameters<typeof passesFilters>[1]) =>
    [ana, bea, cris].filter((use) => passesFilters(use, filters));

  test("nothing chosen is all of them", () => {
    expect(found({})).toHaveLength(3);
    expect(found({ query: " ", status: "" })).toHaveLength(3);
  });

  test("by a part of the address, in any case, and by the state of the booking", () => {
    expect(found({ query: "ANA@" })).toEqual([ana]);
    expect(found({ status: "unknown" })).toEqual([bea]);
    expect(found({ status: "cancelled" })).toEqual([cris]);
    expect(found({ query: "ana", status: "cancelled" })).toEqual([]);
  });

  test("only the states some use is in are offered, once each", () => {
    expect(offeredStates([ana, ana, cris])).toEqual(["confirmed", "cancelled"]);
  });
});
