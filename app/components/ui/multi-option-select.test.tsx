import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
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

describe("where the list opens", () => {
  test("by default below the button, exactly as it always was: no other class, no style", () => {
    const html = render(plain, { defaultOpen: true });
    expect(html).toContain(
      'class="border-sand-200 absolute top-full right-0 left-0 z-30 mt-2 max-h-80 overflow-auto rounded-2xl border bg-white shadow-lg"',
    );
    expect(html).not.toContain("bottom-full");
    expect(html).not.toContain("style=");
    expect(render(plain, { defaultOpen: true, placement: "bottom" })).toBe(
      html,
    );
  });

  test("'top' opens it above the button, the same list on the other side", () => {
    const html = render(plain, { defaultOpen: true, placement: "top" });
    expect(html).toContain("absolute right-0 bottom-full left-0 z-30 mb-2");
    expect(html).not.toContain("top-full");
    expect(html).not.toContain("mt-2");
    expect(html).toContain('aria-multiselectable="true"');
    expect(html.match(/role="option"/g)).toHaveLength(2);
  });

  test("the filter box and the options keep their place in a list that is above", () => {
    const many = Array.from({ length: 9 }, (_, i) => ({
      value: `v${i}`,
      label: `V${i}`,
    }));
    const html = render(many, { defaultOpen: true, placement: "top" });
    expect(html.indexOf('type="search"')).toBeLessThan(
      html.indexOf('role="option"'),
    );
    expect(html).toContain("bottom-full");
  });

  test("'auto' draws below until it is opened and measured, with no style", () => {
    const html = render(plain, { defaultOpen: true, placement: "auto" });
    expect(html).toContain("top-full");
    expect(html).not.toContain("bottom-full");
    expect(html).not.toContain("style=");
  });

  test("a closed select draws the same whatever the placement", () => {
    const closed = render(plain);
    expect(render(plain, { placement: "top" })).toBe(closed);
    expect(render(plain, { placement: "auto" })).toBe(closed);
  });

  test("the side is decided where the list is opened, in the click, not in an effect", () => {
    const source = readFileSync(
      join(import.meta.dir, "multi-option-select.tsx"),
      "utf8",
    );
    expect(source).toContain("function openList()");
    expect(source).toContain("onClick={() => (open ? close() : openList())}");
    expect(source).toContain(
      "setAuto(placeList(options, searchable, triggerRef.current))",
    );
  });
});

describe("a field that was refused", () => {
  test("announces itself as invalid and points at the line that says why", () => {
    const html = render(plain, {
      id: "f",
      invalid: true,
      ariaDescribedBy: "f-error",
    });
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('aria-describedby="f-error"');
    expect(html).toContain("aria-[invalid=true]:border-red-400");
  });

  test("one that was not refused carries neither attribute", () => {
    const html = render(plain, { id: "f" });
    expect(html).not.toContain('aria-invalid="true"');
    expect(html).not.toContain("aria-describedby");
  });
});

describe("Escape", () => {
  test("closes the list and gives the focus back to the button, as the single select does", () => {
    const source = readFileSync(
      join(import.meta.dir, "multi-option-select.tsx"),
      "utf8",
    );
    const handler = source.slice(
      source.indexOf("function handleKeyDown"),
      source.indexOf(
        "document.addEventListener",
        source.indexOf("function handleKeyDown"),
      ),
    );
    expect(handler).toContain('e.key !== "Escape"');
    expect(handler).toContain("close();");
    expect(handler).toContain("triggerRef.current?.focus();");
    // the button is the one the ref holds
    expect(source).toContain("ref={triggerRef}");
  });
});
