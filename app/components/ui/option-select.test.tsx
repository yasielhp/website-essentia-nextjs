import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import {
  OptionSelect,
  nextEnabledIndex,
  type SelectOption,
} from "./option-select";

const icon = (name: string) => <svg data-icon={name} />;

const render = (
  options: SelectOption<string>[],
  props: Partial<Parameters<typeof OptionSelect<string>>[0]> = {},
) =>
  renderToStaticMarkup(
    <OptionSelect value="a" options={options} onChange={() => {}} {...props} />,
  );

const plain: SelectOption<string>[] = [
  { value: "a", label: "Uno", desc: "Primero" },
  { value: "b", label: "Dos" },
];

describe("what the select looked like before is unchanged", () => {
  test("options with no icon, badge or disabled flag draw no icon slot, no badge and nothing disabled", () => {
    const html = render(plain, { defaultOpen: true });
    expect(html).not.toContain("<svg data-icon");
    expect(html).not.toContain("aria-disabled");
    expect(html).not.toContain("size-9");
    expect(html).not.toContain("rounded-full");
    expect(html).toContain('role="option"');
    expect(html).toContain('aria-selected="true"');
  });
});

describe("an icon on an option", () => {
  const options: SelectOption<string>[] = [
    { value: "a", label: "Uno", desc: "Primero", icon: icon("mail") },
    { value: "b", label: "Dos", desc: "Segundo", icon: icon("bell") },
  ];

  test("shows on the trigger with the chosen option's name and description", () => {
    const html = render(options);
    expect(html).toContain('data-icon="mail"');
    expect(html).not.toContain('data-icon="bell"');
    expect(html).toContain("Uno");
    expect(html).toContain("Primero");
  });

  test("shows in the list for every option, decorative: the name and description say it", () => {
    const html = render(options, { defaultOpen: true });
    expect(html.match(/data-icon="mail"/g)).toHaveLength(2); // trigger and list
    expect(html).toContain('data-icon="bell"');
    // Every icon sits in an aria-hidden box.
    for (const m of html.matchAll(/<span[^>]*size-9[^>]*>/g)) {
      expect(m[0]).toContain('aria-hidden="true"');
    }
  });

  test("when only some options have one, the others keep an empty slot so the names line up", () => {
    const html = render(
      [
        { value: "a", label: "Uno", icon: icon("plus") },
        { value: "b", label: "Dos" },
      ],
      { defaultOpen: true },
    );
    // Trigger icon + list icon + one spacer for the option without.
    expect(html.match(/size-9/g)?.length).toBe(3);
  });
});

describe("an option that cannot be picked", () => {
  const options: SelectOption<string>[] = [
    { value: "a", label: "Uno" },
    { value: "b", label: "Dos", disabled: true, badge: "Próximamente" },
  ];

  test("is drawn greyed, disabled for the keyboard and the screen reader, with its badge", () => {
    const html = render(options, { defaultOpen: true });
    const second = html.slice(html.lastIndexOf("<button"));
    expect(second).toContain("disabled");
    expect(second).toContain('aria-disabled="true"');
    expect(second).toContain("cursor-not-allowed");
    expect(second).toContain("Próximamente");
    const first = html.slice(
      html.indexOf('role="option"'),
      html.lastIndexOf("<li>"),
    );
    expect(first).not.toContain("aria-disabled");
  });

  test("a badge on an option that can be picked is just a badge", () => {
    const html = render([{ value: "a", label: "Uno", badge: "Sugerida" }], {
      defaultOpen: true,
    });
    expect(html).toContain("Sugerida");
    expect(html).not.toContain("aria-disabled");
  });
});

describe("nextEnabledIndex: the arrows skip what cannot be picked", () => {
  const o = (disabled: boolean): SelectOption<string> => ({
    value: String(Math.random()),
    label: "x",
    disabled,
  });
  const list = [o(false), o(true), o(false), o(true)];

  test("forward and backward, wrapping, over the enabled ones only", () => {
    expect(nextEnabledIndex(list, 0, 1)).toBe(2);
    expect(nextEnabledIndex(list, 2, 1)).toBe(0);
    expect(nextEnabledIndex(list, 0, -1)).toBe(2);
    expect(nextEnabledIndex(list, 2, -1)).toBe(0);
  });

  test("with nothing disabled it is the plain step round the list", () => {
    const all = [o(false), o(false), o(false)];
    expect(nextEnabledIndex(all, 0, 1)).toBe(1);
    expect(nextEnabledIndex(all, 2, 1)).toBe(0);
    expect(nextEnabledIndex(all, 0, -1)).toBe(2);
  });

  test("with nothing enabled, or no list, there is nowhere to go", () => {
    expect(nextEnabledIndex([o(true), o(true)], 0, 1)).toBe(-1);
    expect(nextEnabledIndex([], 0, 1)).toBe(-1);
  });

  test("from nothing (-1) it goes to the first or the last enabled", () => {
    expect(nextEnabledIndex(list, -1, 1)).toBe(0);
    expect(nextEnabledIndex(list, -1, -1)).toBe(2);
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
  });

  test("one that was not refused carries neither", () => {
    const html = render(plain, { id: "f" });
    expect(html).not.toContain("aria-invalid");
    expect(html).not.toContain("aria-describedby");
  });
});

describe("where the list opens", () => {
  const many: SelectOption<string>[] = [
    { value: "a", label: "Uno" },
    { value: "b", label: "Dos" },
  ];

  test("by default below the button, exactly as it always was: no other class, no style", () => {
    const html = render(many, { defaultOpen: true });
    expect(html).toContain(
      'class="border-sand-200 absolute top-full right-0 left-0 z-30 mt-2 max-h-80 overflow-auto rounded-2xl border bg-white shadow-lg"',
    );
    expect(html).not.toContain("bottom-full");
    expect(html).not.toContain("style=");
    expect(render(many, { defaultOpen: true, placement: "bottom" })).toBe(html);
  });

  test("'top' opens it above the button, the same list on the other side", () => {
    const html = render(many, { defaultOpen: true, placement: "top" });
    expect(html).toContain("absolute right-0 bottom-full left-0 z-30 mb-2");
    expect(html).not.toContain("top-full");
    expect(html).not.toContain("mt-2");
    expect(html).toContain("max-h-80 overflow-auto");
    // the same options and the same trigger
    expect(html).toContain('role="listbox"');
    expect(html.match(/role="option"/g)).toHaveLength(2);
    expect(html).toContain('role="combobox"');
  });

  test("'auto' draws below until it is opened and measured: before that it is the default, with no style", () => {
    const html = render(many, { defaultOpen: true, placement: "auto" });
    expect(html).toContain("top-full");
    expect(html).not.toContain("bottom-full");
    expect(html).not.toContain("style=");
  });

  test("a closed select draws the same whatever the placement", () => {
    const closed = render(many);
    expect(render(many, { placement: "top" })).toBe(closed);
    expect(render(many, { placement: "auto" })).toBe(closed);
  });

  test("the list's keyboard handling does not depend on the side (arrows, Escape, the filter box)", () => {
    const source = readFileSync(
      join(import.meta.dir, "option-select.tsx"),
      "utf8",
    );
    // the handlers read nothing of `placement` or `side`
    const handlers = source.slice(
      source.indexOf("function handleKeyDown"),
      source.indexOf("function enabledOptionButtons"),
    );
    expect(handlers).not.toContain("placement");
    expect(handlers).not.toContain("side");
    // and the side is decided where the list is opened, not in an effect
    expect(source).toContain("function openList()");
    expect(source).toContain(
      "setAuto(placeList(options, searchable, triggerRef.current))",
    );
  });
});

describe("the words of the filter box and of an empty result", () => {
  const many: SelectOption<string>[] = Array.from({ length: 9 }, (_, i) => ({
    value: `v${i}`,
    label: `V${i}`,
  }));

  test("default to the English the component has always had", () => {
    const html = render(many, { defaultOpen: true });
    expect(html).toContain('placeholder="Search…"');
    expect(html).toContain('aria-label="Search"');
  });

  test("a screen in another language passes its own", () => {
    const html = render(many, {
      defaultOpen: true,
      searchLabel: "Buscar",
      searchPlaceholder: "Buscar…",
      emptyText: "Sin resultados.",
    });
    expect(html).toContain('placeholder="Buscar…"');
    expect(html).toContain('aria-label="Buscar"');
    expect(html).not.toContain("Search");
  });

  test("the empty result is said in the words given", () => {
    const source = readFileSync(
      join(import.meta.dir, "option-select.tsx"),
      "utf8",
    );
    expect(source).toContain("{emptyText}");
    expect(source).not.toContain("No matches.\n");
  });

  test("a refused select has a red border on its button", () => {
    const html = render(many, { invalid: true });
    expect(html).toContain("aria-[invalid=true]:border-red-400");
    expect(html).toContain('aria-invalid="true"');
  });
});

describe("an icon as the trigger", () => {
  const trigger = {
    icon: <svg data-icon="filter" />,
    title: "Uno",
    className: "size-10 rounded-full",
  };

  test("the button is the icon alone: no label, no chevron, the caller's look and its tooltip", () => {
    const html = render(plain, { iconTrigger: trigger, ariaLabel: "Filtrar" });
    expect(html).toContain('<svg data-icon="filter"');
    expect(html).toContain('class="size-10 rounded-full"');
    expect(html).toContain('title="Uno"');
    expect(html).toContain('role="combobox"');
    expect(html).toContain('aria-label="Filtrar"');
    // The usual trigger's box and the selected option's words are not drawn.
    expect(html).not.toContain("justify-between");
    expect(html).not.toContain("Primero");
  });

  test("its list opens under the button, aligned to its right edge and as wide as a menu", () => {
    const html = render(plain, { iconTrigger: trigger, defaultOpen: true });
    const list = /<ul[^>]*role="listbox"[^>]*class="([^"]*)"/.exec(html)?.[1];
    expect(list).toBeDefined();
    expect(list).toContain("right-0");
    expect(list).toContain("w-64");
    expect(list).not.toContain("left-0");
    // Without an icon trigger the list is the button's width, as it always was.
    const usual = /<ul[^>]*role="listbox"[^>]*class="([^"]*)"/.exec(
      render(plain, { defaultOpen: true }),
    )?.[1];
    expect(usual).toContain("left-0");
    expect(usual).not.toContain("w-64");
  });
});
