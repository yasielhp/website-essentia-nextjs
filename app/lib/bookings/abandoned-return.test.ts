import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  RETURN_PARAMS,
  abandonedBookingFromSearch,
  withoutReturnParams,
} from "./abandoned-return";

const ID = "bbbbbbbb-0000-4000-8000-000000000001";

describe("a return from the bank without paying", () => {
  test("`?payment=cancel&bookingId=…` names the booking left there, from a query string or from the search params", () => {
    expect(abandonedBookingFromSearch(`?payment=cancel&bookingId=${ID}`)).toBe(
      ID,
    );
    expect(abandonedBookingFromSearch(`payment=cancel&bookingId=${ID}`)).toBe(
      ID,
    );
    expect(
      abandonedBookingFromSearch(
        new URLSearchParams(`bookingId=${ID}&service=wellness&payment=cancel`),
      ),
    ).toBe(ID);
  });

  test("the exact address the checkout sends her to", () => {
    const route = readFileSync(
      join(
        import.meta.dir,
        "..",
        "..",
        "api",
        "checkout",
        "booking-session",
        "route.ts",
      ),
      "utf8",
    );
    // The web form's return. A payment link's own is the page of the link
    // (`holdsLink ? payUrl(...) : <this>`), pinned in the route's test.
    expect(route).toContain(
      ": `${appUrl}/booking?payment=cancel&bookingId=${bookingId}`",
    );
    expect(abandonedBookingFromSearch(`?payment=cancel&bookingId=${ID}`)).toBe(
      ID,
    );
  });

  test("an upper-case id is read in lower case, as the claim is kept", () => {
    expect(
      abandonedBookingFromSearch(
        `?payment=cancel&bookingId=${ID.toUpperCase()}`,
      ),
    ).toBe(ID);
  });

  test("anything else is not a return she left behind", () => {
    for (const bad of [
      "",
      `?bookingId=${ID}`,
      `?payment=success&bookingId=${ID}`,
      `?payment=unpaid&bookingId=${ID}`,
      `?payment=CANCEL&bookingId=${ID}`,
      "?payment=cancel",
      "?payment=cancel&bookingId=",
      "?payment=cancel&bookingId=not-a-uuid",
      `?payment=cancel&bookingId=${ID}x`,
      "?payment=cancel&bookingId=1%27%20OR%201=1",
      "?service=wellness",
    ]) {
      expect(abandonedBookingFromSearch(bad)).toBeNull();
    }
    expect(abandonedBookingFromSearch(null)).toBeNull();
    expect(abandonedBookingFromSearch(undefined)).toBeNull();
  });

  test("an object whose lookup throws is no return", () => {
    expect(
      abandonedBookingFromSearch({
        get: () => {
          throw new Error("nope");
        },
      }),
    ).toBeNull();
  });
});

describe("the address once it has been read", () => {
  test("the two parameters go, every other one stays in its order, the path and the fragment too", () => {
    expect(
      withoutReturnParams(
        "/es/reserva",
        `?payment=cancel&service=wellness&bookingId=${ID}&cupon=BIENVENIDA10`,
        "#pago",
      ),
    ).toBe("/es/reserva?service=wellness&cupon=BIENVENIDA10#pago");
  });

  test("with nothing else, no question mark is left behind", () => {
    expect(
      withoutReturnParams("/booking", `?payment=cancel&bookingId=${ID}`),
    ).toBe("/booking");
  });

  test("an address with nothing to remove is the same address", () => {
    expect(withoutReturnParams("/booking", "?service=wellness")).toBe(
      "/booking?service=wellness",
    );
    expect(withoutReturnParams("/booking", "")).toBe("/booking");
  });

  test("a repeated parameter goes whole, and only these two are touched", () => {
    expect(RETURN_PARAMS).toEqual(["payment", "bookingId"]);
    expect(
      withoutReturnParams(
        "/booking",
        `?payment=cancel&payment=cancel&bookingId=${ID}&treatment=drenaje`,
      ),
    ).toBe("/booking?treatment=drenaje");
  });
});

describe("the module is safe for the browser's side", () => {
  test("it imports nothing", () => {
    const source = readFileSync(
      join(import.meta.dir, "abandoned-return.ts"),
      "utf8",
    );
    expect(source).not.toMatch(/^import\s/m);
  });
});
