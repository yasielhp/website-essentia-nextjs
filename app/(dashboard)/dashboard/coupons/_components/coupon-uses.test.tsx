import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import es from "../../../../../messages/es/dashboard.json";
import en from "../../../../../messages/en/dashboard.json";
import type { CouponUse } from "@/lib/coupons/read";
import { CouponUses, type UsesLoad } from "./coupon-uses";

const use = (extra: Partial<CouponUse> = {}): CouponUse => ({
  id: "u1",
  bookingId: "b-1",
  email: "ana@example.com",
  code: "BIENVENIDA10",
  listCents: 8000,
  discountCents: 800,
  finalCents: 7200,
  createdAt: "2026-11-29T10:30:00.000Z",
  bookingStatus: "confirmed",
  live: true,
  ...extra,
});

const render = (load: UsesLoad, locale: "es" | "en" = "es") =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      timeZone="Atlantic/Canary"
      messages={{ dashboard: locale === "es" ? es : en }}
    >
      <CouponUses load={load} />
    </NextIntlClientProvider>,
  );

const ready = (
  uses: CouponUse[],
  truncated = false,
  totals = { uses: 0, discountCents: 0, paidCents: 0 },
): UsesLoad => ({ status: "ready", uses, truncated, totals });

/** The text of the three totals, in order (the tiles a phone sees). */
const totalsOf = (html: string) =>
  [...html.matchAll(/<dd class="[^"]*font-display[^"]*">([^<]*)<\/dd>/g)].map(
    (m) => m[1]!.replace(/\s+/g, " "),
  );

/** The table of the totals: the first of the two tables of the panel. */
const totalsTable = (html: string) =>
  html.slice(html.indexOf("<table"), html.indexOf("</table>") + 8);

/** The table of the uses: the second. */
const usesTable = (html: string) =>
  html.slice(html.lastIndexOf("<table"), html.lastIndexOf("</table>") + 8);

/** The text of each cell of a piece of a table, in order. */
const cellsOf = (html: string, tag: "th" | "td") =>
  [...html.matchAll(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "g"))].map(
    (m) =>
      m[1]!
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
  );

describe("the uses of a coupon", () => {
  const html = render(
    ready(
      [
        use(),
        use({
          id: "u2",
          bookingId: "b-2",
          email: "bea@example.com",
          discountCents: 700,
          finalCents: 7300,
        }),
        use({
          id: "u3",
          bookingId: "b-3",
          email: "cris@example.com",
          bookingStatus: "cancelled",
          live: false,
        }),
      ],
      false,
      { uses: 2, discountCents: 1500, paidCents: 14500 },
    ),
  );

  test("the totals are the server's: live uses, discount given, and what those bookings hold paid", () => {
    expect(totalsOf(html)).toEqual(["2", "15,00 €", "145,00 €"]);
    expect(html).toContain("Usos vigentes");
    expect(html).toContain("Descuento dado");
    expect(html).toContain("Cobrado de esas reservas");
    expect(html).toContain("menos lo que se ha devuelto");
  });

  test("every use has its date, client, discount, final price and booking status", () => {
    const body = usesTable(html);
    const start = body.indexOf("<tbody>");
    const row = body.slice(start, body.indexOf("</tr>", start));
    const text = row.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(text).toContain("29 nov 2026");
    expect(text).toContain("10:30");
    expect(text).toContain("ana@example.com");
    expect(text).toContain("8,00 €");
    expect(text).toContain("72,00 €");
    expect(text).toContain("Confirmada");
  });

  test("the totals are a table of their own: three headers that say what each is and one row of values", () => {
    const table = totalsTable(html);
    expect(table).toContain("<caption");
    expect(table).toContain("Totales de los usos vigentes");
    expect(cellsOf(table, "th")).toEqual([
      "Usos vigentes",
      "Descuento dado",
      "Cobrado de esas reservas",
    ]);
    // One row of values (the headers' row is in the head).
    const body = table.slice(table.indexOf("<tbody>"));
    expect(body.split("<tr").length - 1).toBe(1);
    expect(cellsOf(body, "td")).toEqual(["2", "15,00 €", "145,00 €"]);
    // It is not the uses table's foot any more, and a phone has the tiles.
    expect(usesTable(html)).not.toContain("<tfoot>");
    expect(html).not.toContain("<tfoot>");
    expect(html).toMatch(/<dl class="[^"]*md:hidden/);
  });

  test("the totals table is above the uses table, and the uses table has none of the totals", () => {
    expect(html.indexOf("Usos vigentes")).toBeLessThan(
      html.lastIndexOf("<table"),
    );
    expect(usesTable(html)).not.toContain("Usos vigentes");
    expect(usesTable(html)).not.toContain("Descuento dado");
  });

  test("the help on what 'paid' means stays, under the table", () => {
    expect(html.indexOf("menos lo que se ha devuelto")).toBeGreaterThan(
      html.lastIndexOf("</table>"),
    );
  });

  test("each links to the booking's page", () => {
    for (const id of ["b-1", "b-2", "b-3"]) {
      expect(html).toContain(`href="/dashboard/bookings/${id}"`);
    }
    expect(html).toContain("Abrir la reserva");
  });

  test("a cancelled booking's row is dimmed and says it does not count", () => {
    const table = usesTable(html);
    const rows = table
      .slice(table.indexOf("<tbody>"), table.indexOf("</tbody>"))
      .split("<tr ")
      .slice(1);
    expect(rows).toHaveLength(3);
    expect(rows[0]).not.toContain("opacity-60");
    expect(rows[2]).toContain("opacity-60");
    // It says once that it no longer counts as a use, and does not also say
    // "Cancelada".
    expect(rows[2]).toContain("No cuenta como uso");
    expect(rows[2]).not.toContain("Cancelada");
    expect(rows[0]).not.toContain("No cuenta como uso");
    expect(rows[0]).toContain("Confirmada");
  });

  test("with no truncation there is no note", () => {
    expect(html).not.toContain("más recientes");
  });
});

describe("a list cut at its limit", () => {
  const totals = { uses: 740, discountCents: 123456, paidCents: 7654321 };

  test("the totals are still of EVERY live use, never added up from the rows shown", () => {
    const html = render(ready([use()], true, totals));
    // One row is shown, which would add up to 1 use and 8,00 €.
    expect(totalsOf(html)).toEqual(["740", "1234,56 €", "76.543,21 €"]);
  });

  test("and the panel says the rows are only the latest, so the two counts are not confused", () => {
    const html = render(ready([use()], true, totals));
    expect(html).toContain("usos más recientes y hay más");
    expect(html).toContain("sí cuentan todos los usos vigentes");
    expect(render(ready([use()], true, totals), "en")).toContain(
      "The totals above do count every live use.",
    );
  });

  test("with no truncation there is no such note", () => {
    expect(render(ready([use()], false, totals))).not.toContain("y hay más");
  });
});

describe("the other states", () => {
  test("no uses yet", () => {
    const html = render(ready([], false));
    expect(html).toContain("Todavía nadie ha usado este cupón.");
    expect(totalsOf(html)).toEqual(["0", "0,00 €", "0,00 €"]);
  });

  test("with no uses it is still a table: the headers, one row that says nobody has used it, and the totals' own table above", () => {
    const html = render(ready([], false));
    expect(html).toContain("<table");
    expect(html).toContain("<thead>");
    for (const column of [
      "Fecha",
      "Correo",
      "Descuento",
      "Precio final",
      "Estado de la reserva",
    ]) {
      expect(html).toContain(`>${column}</th>`);
    }
    const table = usesTable(html);
    const body = table.slice(
      table.indexOf("<tbody>"),
      table.indexOf("</tbody>"),
    );
    // One row, as wide as the table, and it is the only one.
    expect(body.split("<tr").length - 1).toBe(1);
    expect(body).toContain('colSpan="6"');
    expect(body).toContain("Todavía nadie ha usado este cupón.");
    expect(html).not.toContain("<tfoot>");
    expect(cellsOf(totalsTable(html), "td")).toEqual(["0", "0,00 €", "0,00 €"]);
  });

  test("a read that failed is said, with no totals that would read as zeros", () => {
    const html = render({ status: "failed" });
    expect(html).toContain("No se pudieron cargar los usos.");
    expect(html).toContain('role="alert"');
    expect(html).not.toContain("<dl");
  });

  test("a table too long to read says retrying will not help, in place of the usual line", () => {
    const html = render({ status: "failed", tooLarge: true });
    expect(html).toContain("Reintentar no lo arreglará");
    expect(html).not.toContain("No se pudieron cargar los usos.");
    expect(html).not.toContain("<button");
  });

  test("completed and paid bookings have their own words, in both languages, and the column says it is the booking's state", () => {
    const html = render(
      ready([
        use({ bookingStatus: "completed" }),
        use({ id: "u2", bookingStatus: "paid" }),
      ]),
    );
    expect(html).toContain("Completada");
    expect(html).toContain("Pagada");
    expect(html).not.toContain(">completed<");
    expect(html).toContain(">Estado de la reserva</th>");
    const english = render(
      ready([
        use({ bookingStatus: "completed" }),
        use({ id: "u2", bookingStatus: "paid" }),
      ]),
      "en",
    );
    expect(english).toContain("Completed");
    expect(english).toContain("Paid");
    expect(english).toContain(">Booking status</th>");
  });

  test("a booking whose status is not one the dashboard names is shown as it is, and an unseen one as unknown", () => {
    const html = render(
      ready([
        use({ bookingStatus: "waiting_for_bank" }),
        use({ id: "u2", bookingStatus: null }),
      ]),
    );
    expect(html).toContain("waiting_for_bank");
    expect(html).toContain("Desconocida");
  });

  test("in English, money and dates the English way", () => {
    const html = render(ready([use()]), "en");
    expect(html).toContain("Live uses");
    expect(html).toContain("29 Nov 2026");
    expect(html).toContain("€8.00");
    expect(html).toContain("Confirmed");
  });
});
