import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import type { CampaignRecipientRow } from "@/types/campaign";
import es from "../../../../../messages/es/dashboard.json";
import { RecipientTable } from "./recipient-table";

const people = (count: number) =>
  Array.from(
    { length: count },
    (_, i) =>
      ({
        id: `r${i}`,
        email: `person${i}@example.com`,
        language: "es",
        status: "delivered",
        error: null,
        vars: null,
      }) as unknown as CampaignRecipientRow,
  );

const render = (count: number, last: Partial<CampaignRecipientRow> = {}) =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale="es"
      timeZone="Atlantic/Canary"
      messages={{ dashboard: es }}
    >
      <RecipientTable
        recipients={people(count).map((row, i) =>
          i === count - 1 ? { ...row, ...last } : row,
        )}
        locale="es"
      />
    </NextIntlClientProvider>,
  );

const bodyRows = (html: string) =>
  (html.match(/<tbody>[\s\S]*<\/tbody>/)?.[0].match(/<tr/g) ?? []).length;

describe("the recipients of a campaign", () => {
  test("come eight to a page, with the way to the next", () => {
    const html = render(35);
    expect(bodyRows(html)).toBe(8);
    expect(html).toContain("person7@example.com");
    expect(html).not.toContain("person8@example.com");
    expect(html).toContain("Página 1 de 5");
  });

  test("that fit on one page have no pagination", () => {
    const html = render(8);
    expect(bodyRows(html)).toBe(8);
    expect(html).not.toContain("Página 1");
  });

  test("beside the heading there is only the filters button: the search is one of the filters", () => {
    const html = render(35);
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain("Filtros");
    expect(html).not.toContain("<input");
  });

  test("there is a column for why it did not arrive only when somebody has a reason, whatever page they are on", () => {
    expect(render(35)).not.toContain("Motivo");
    expect(
      render(35, { status: "failed", error: "skipped:opted_out" }),
    ).toContain("Motivo");
  });

  test("the heading does not repeat the total: «Enviados» says it", () => {
    expect(render(35)).toMatch(/<h2[^>]*>Destinatarios<\/h2>/);
  });
});
