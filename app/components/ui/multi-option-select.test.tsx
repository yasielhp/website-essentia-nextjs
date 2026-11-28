import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MultiOptionSelect } from "./multi-option-select";
import type { SelectOption } from "./option-select";

const render = (
  options: SelectOption<string>[],
  props: Partial<Parameters<typeof MultiOptionSelect<string>>[0]> = {},
) =>
  renderToStaticMarkup(
    <MultiOptionSelect
      value={[]}
      options={options}
      onChange={() => {}}
      {...props}
    />,
  );

const plain: SelectOption<string>[] = [
  { value: "a", label: "Uno", desc: "Primero" },
  { value: "b", label: "Dos" },
];

describe("what the select looked like before is unchanged", () => {
  test("options with no badge or disabled flag draw neither, and the filter box keeps its English words", () => {
    const html = render(plain, { defaultOpen: true });
    expect(html).toContain('aria-multiselectable="true"');
    expect(html).not.toContain("aria-disabled");
    expect(html).not.toContain("rounded-full");
    expect(html).not.toContain("cursor-not-allowed");
    const many = render(
      Array.from({ length: 9 }, (_, i) => ({ value: `v${i}`, label: `V${i}` })),
      { defaultOpen: true },
    );
    expect(many).toContain('placeholder="Search…"');
    expect(many).toContain('aria-label="Search"');
  });

  test("the trigger lists the chosen labels, or the placeholder", () => {
    expect(render(plain, { value: ["a", "b"] })).toContain("Uno, Dos");
    expect(render(plain, { placeholder: "Elige…" })).toContain("Elige…");
  });
});

describe("an option that cannot be toggled", () => {
  const options: SelectOption<string>[] = [
    { value: "a", label: "Uno" },
    { value: "b", label: "Dos", disabled: true, badge: "Incluido" },
  ];

  test("is drawn greyed, disabled for the keyboard and the screen reader, with its badge", () => {
    const html = render(options, { defaultOpen: true });
    const second = html.slice(html.lastIndexOf("<button"));
    expect(second).toContain("disabled");
    expect(second).toContain('aria-disabled="true"');
    expect(second).toContain("cursor-not-allowed");
    expect(second).toContain("Incluido");
    const first = html.slice(
      html.indexOf('role="option"'),
      html.lastIndexOf("<li>"),
    );
    expect(first).not.toContain("aria-disabled");
  });

  test("a badge on an option that can be toggled is just a badge", () => {
    const html = render([{ value: "a", label: "Uno", badge: "Apagado" }], {
      defaultOpen: true,
    });
    expect(html).toContain("Apagado");
    expect(html).not.toContain("aria-disabled");
  });
});

describe("the words of the filter box can be given", () => {
  const many = Array.from({ length: 9 }, (_, i) => ({
    value: `v${i}`,
    label: `V${i}`,
  }));

  test("its label, its placeholder and the empty answer", () => {
    const html = render(many, {
      defaultOpen: true,
      searchLabel: "Buscar tratamientos",
      searchPlaceholder: "Buscar…",
      emptyText: "Sin resultados.",
    });
    expect(html).toContain('aria-label="Buscar tratamientos"');
    expect(html).toContain('placeholder="Buscar…"');
    expect(html).not.toContain("Search");
  });

  test("the filter shows only from `searchableFrom` options", () => {
    expect(render(many, { defaultOpen: true })).toContain('type="search"');
    expect(
      render(many, { defaultOpen: true, searchableFrom: 20 }),
    ).not.toContain('type="search"');
  });
});
