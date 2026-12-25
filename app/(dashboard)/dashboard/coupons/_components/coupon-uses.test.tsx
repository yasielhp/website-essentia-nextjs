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

const ready = (uses: CouponUse[], truncated = false): UsesLoad => ({
  status: "ready",
  uses,
  truncated,
});

/** The table of the uses. */
const usesTable = (html: string) =>
  html.slice(html.lastIndexOf("<table"), html.lastIndexOf("</table>") + 8);

describe("the uses of a coupon", () => {
  const html = render(
    ready([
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
    ]),
  );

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

  test("it is ONE table, with no totals over it", () => {
    expect(html.match(/<table/g)).toHaveLength(1);
    expect(html).not.toContain("Usos vigentes");
  });

  test("each row opens its booking, through the link of who used it", () => {
    for (const id of ["b-1", "b-2", "b-3"]) {
      expect(html).toContain(`href="/dashboard/bookings/${id}"`);
    }
    expect(html).toContain('aria-label="Abrir la reserva de ana@example.com"');
    expect(html.match(/data-row-link/g)).toHaveLength(6);
    expect(usesTable(html).match(/<tr[^>]*cursor-pointer/g)).toHaveLength(3);
    // No column of its own for it.
    expect(usesTable(html).match(/<th /g)).toHaveLength(5);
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

describe("filters and pages", () => {
  const many = (n: number) =>
    render(ready(Array.from({ length: n }, (_, i) => use({ id: `u${i}` }))));
  const rowsOf = (html: string) =>
    (usesTable(html).split("<tbody>")[1] ?? "").split("<tr").length - 1;

  test("«Filtros» is beside the heading", () => {
    const html = many(1);
    expect(html.indexOf("Filtros")).toBeGreaterThan(html.indexOf("Usos</h2>"));
    expect(html.indexOf("Filtros")).toBeLessThan(html.indexOf("<table"));
  });

  test("eight on a page, and the pages only when there are more", () => {
    expect(rowsOf(many(8))).toBe(8);
    expect(many(8)).not.toContain("Siguiente");
    expect(rowsOf(many(9))).toBe(8);
    expect(many(9)).toContain("Siguiente");
  });
});

describe("a list cut at its limit", () => {
  test("says the rows are only the latest", () => {
    expect(render(ready([use()], true))).toContain(
      "usos más recientes y hay más",
    );
    expect(render(ready([use()], true), "en")).toContain("there are more");
  });
});

describe("the other states", () => {
  test("no uses yet", () => {
    const html = render(ready([], false));
    expect(html).toContain("Todavía nadie ha usado este cupón.");
  });

  test("with no uses it is still a table: the headers and one row that says nobody has used it", () => {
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
    expect(body).toContain('colSpan="5"');
    expect(body).toContain("Todavía nadie ha usado este cupón.");
  });

  test("a read that failed is said, with no table that would read as empty", () => {
    const html = render({ status: "failed" });
    expect(html).toContain("No se pudieron cargar los usos.");
    expect(html).toContain('role="alert"');
    expect(html).not.toContain("<table");
  });

  test("a table too long to read says retrying will not help, in place of the usual line", () => {
    const html = render({ status: "failed", tooLarge: true });
    expect(html).toContain("Reintentar no lo arreglará");
    expect(html).not.toContain("No se pudieron cargar los usos.");
    expect(html).not.toContain("Filtros");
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
    expect(html).toContain(">Uses<");
    expect(html).toContain("29 Nov 2026");
    expect(html).toContain("€8.00");
    expect(html).toContain("Confirmed");
  });
});
