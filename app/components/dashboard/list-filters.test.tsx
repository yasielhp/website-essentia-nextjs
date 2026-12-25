import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import es from "../../../messages/es/dashboard.json";
import { FilterDialog, ListFilters, type ListFilter } from "./list-filters";

const filters: ListFilter<"pay" | "state">[] = [
  { key: "pay", label: "Pago", options: [{ value: "paid", label: "Pagada" }] },
  { key: "state", label: "Estado", options: [{ value: "on", label: "Sí" }] },
];

const render = (node: React.ReactNode) =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale="es"
      timeZone="Atlantic/Canary"
      messages={{ dashboard: es }}
    >
      {node}
    </NextIntlClientProvider>,
  );

describe("the filters of a list", () => {
  test("the button counts the filters in use, and the window is closed", () => {
    const button = (applied: Partial<Record<"pay" | "state", string>>) =>
      render(
        <ListFilters filters={filters} applied={applied} onApply={() => {}} />,
      );
    expect(button({})).toContain(">Filtros</span>");
    expect(button({ pay: "paid", state: "" })).toContain("Filtros [1]");
    expect(button({})).not.toContain('role="dialog"');
  });

  test("the window asks each question, with what is applied already chosen", () => {
    const html = render(
      <FilterDialog
        filters={filters}
        applied={{ pay: "paid" }}
        onApply={() => {}}
        onClose={() => {}}
      />,
    );
    expect(html).toContain('role="dialog"');
    for (const { label } of filters) expect(html).toContain(label);
    expect(html).toMatch(/<option value="paid" selected="">Pagada/);
    expect(html).toMatch(/<option value="" selected="">Sin filtrar/);
    expect(html).not.toContain("<input");
  });

  test("a question with no values to choose from is a text to type", () => {
    const html = render(
      <FilterDialog
        filters={[{ key: "query", label: "Nombre o correo" }]}
        applied={{ query: "ana" }}
        onApply={() => {}}
        onClose={() => {}}
      />,
    );
    expect(html).toMatch(/Nombre o correo<\/span><input[^>]*value="ana"/);
    expect(html).not.toContain("<select");
  });
});
