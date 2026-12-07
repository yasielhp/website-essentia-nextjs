import { afterAll, describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import es from "../../../../messages/es/dashboard.json";
import en from "../../../../messages/en/dashboard.json";
import {
  ALL_SERVICES_ON,
  SERVICE_IDS,
  SERVICE_STATE_FIELDS,
  SERVICE_SWITCH_ERRORS,
  switchOutcome,
  withServiceSwitch,
  type ServiceStates,
} from "@/lib/services/state";

// The block is drawn without a mounted app: the router's hooks are replaced
// and the real module put back afterwards (`mock.module` is process-wide).
const realNavigation = await import("next/navigation");
mock.module("next/navigation", () => ({
  ...realNavigation,
  useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}));
afterAll(() => {
  mock.module("next/navigation", () => realNavigation);
});
const { ServiceSwitchOffDialog, ServiceSwitches, ServiceSwitchesView } =
  await import("./service-switches");

/**
 * «Servicios», the block over the session types in Settings: a row per
 * bookable service with its two switches. Drawn on the server in both
 * languages, in each state it can be in; a translation key that is missing
 * throws, so every word of it exists in Spanish and in English. What a press
 * DOES is the server's (`service-state.test.ts`); what the screen makes of the
 * answer is two pure functions, tested at the end.
 */

type Locale = "es" | "en";
const MESSAGES = { es, en };
const LOCALES: Locale[] = ["es", "en"];

const render = (node: ReactNode, locale: Locale = "es") =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      timeZone="Atlantic/Canary"
      messages={{ dashboard: MESSAGES[locale] }}
      onError={(error) => {
        throw error;
      }}
    >
      {node}
    </NextIntlClientProvider>,
  );

const IDLE = { busy: false, problem: null, onToggle: () => {} };
const view = (
  states: ServiceStates | "failed" | null,
  locale: Locale = "es",
  controls: { busy: boolean; problem: string | null } = IDLE,
) =>
  render(
    <ServiceSwitchesView
      states={states}
      onRetry={() => {}}
      controls={{ ...controls, onToggle: () => {} }}
    />,
    locale,
  );

const states = (over: Partial<ServiceStates> = {}): ServiceStates => ({
  ...ALL_SERVICES_ON,
  ...over,
});

/** The row of one service: its `<li>`. */
const rowOf = (html: string, name: string) =>
  html.match(/<li[\s\S]*?<\/li>/g)?.find((li) => li.includes(`>${name}<`)) ??
  "";
/** Every switch of a piece of markup, as `[its name, whether it is on]`. */
const switchesOf = (html: string) =>
  [...html.matchAll(/<button[^>]*role="switch"[^>]*>/g)].map((m) => [
    /aria-label="([^"]*)"/.exec(m[0])?.[1],
    /aria-checked="true"/.test(m[0]),
  ]);

const t = (locale: Locale) => MESSAGES[locale].settings.serviceSwitches;
const names = (locale: Locale) => MESSAGES[locale].services;

describe("the block", () => {
  test("has a heading like the other cards' and says what the switches are for, and for whom they are not", () => {
    const html = view(ALL_SERVICES_ON);
    expect(html).toContain("<h2");
    expect(html).toContain("h-10");
    expect(html).toContain(">Servicios<");
    expect(html).toContain(
      "El equipo puede reservarlo siempre desde el panel, y las reservas que ya existen no cambian.",
    );
    expect(view(ALL_SERVICES_ON, "en")).toContain(">Services<");
  });

  for (const locale of LOCALES) {
    test(`(${locale}) a row per bookable service, each with its two switches, named for a screen reader by what they do and for which service`, () => {
      const html = view(ALL_SERVICES_ON, locale);
      expect(html.match(/<li/g)).toHaveLength(SERVICE_IDS.length);
      expect(switchesOf(html)).toEqual(
        SERVICE_IDS.flatMap((id) =>
          SERVICE_STATE_FIELDS.map((field) => [
            `${t(locale).fields[field]}: ${names(locale)[id]}`,
            true,
          ]),
        ),
      );
      // The owner's two names, as she said them.
      expect(html).toContain(`>${t(locale).fields.active}<`);
      expect(html).toContain(`>${t(locale).fields.visible}<`);
    });
  }

  test("the owner's words for the two switches", () => {
    expect(es.settings.serviceSwitches.fields).toEqual({
      active: "Se puede reservar",
      visible: "Se ve en la web",
    });
    expect(en.settings.serviceSwitches.fields).toEqual({
      active: "Can be booked",
      visible: "Shown on the website",
    });
  });

  test("the six 'coming soon' services have no row", () => {
    const html = view(ALL_SERVICES_ON);
    for (const other of [
      "contrast-therapy",
      "breathing-sessions",
      "red-light-therapy",
      "hyperbaric-chambers",
      "regenerative-medicine",
      "functional-well-being",
    ] as const) {
      expect(html).not.toContain(`>${es.services[other]}<`);
    }
  });
});

describe("what each row says its two switches come to", () => {
  for (const locale of LOCALES) {
    test(`(${locale}) on the website and bookable`, () => {
      const row = rowOf(
        view(ALL_SERVICES_ON, locale),
        names(locale)["manual-therapies"],
      );
      expect(row).toContain(t(locale).status.offered);
      expect(switchesOf(row).map(([, on]) => on)).toEqual([true, true]);
    });

    test(`(${locale}) on the website but not bookable: the first switch is off, and the row says clients cannot book it from the web`, () => {
      const row = rowOf(
        view(
          states({ "manual-therapies": { active: false, visible: true } }),
          locale,
        ),
        names(locale)["manual-therapies"],
      );
      expect(row).toContain(t(locale).status.notBookable);
      expect(switchesOf(row).map(([, on]) => on)).toEqual([false, true]);
    });

    test(`(${locale}) off the website: the row says it cannot be booked from it either, WHATEVER the other switch says`, () => {
      for (const active of [true, false]) {
        const row = rowOf(
          view(
            states({ "intravenous-therapy": { active, visible: false } }),
            locale,
          ),
          names(locale)["intravenous-therapy"],
        );
        expect(row).toContain(t(locale).status.hidden);
        expect(row).not.toContain(t(locale).status.offered);
        expect(row).not.toContain(t(locale).status.notBookable);
        // The first switch still shows what is saved: it is not rewritten.
        expect(switchesOf(row).map(([, on]) => on)).toEqual([active, false]);
      }
    });
  }

  test("the sentence for a service off the website names the other switch", () => {
    expect(es.settings.serviceSwitches.status.hidden).toContain(
      "tampoco se puede reservar desde ella",
    );
    expect(es.settings.serviceSwitches.status.hidden).toContain(
      "«Se puede reservar»",
    );
    expect(en.settings.serviceSwitches.status.hidden).toContain(
      "cannot be booked from there either",
    );
  });

  test("one row's state does not leak into another's", () => {
    const html = view(
      states({ "facial-therapies": { active: false, visible: false } }),
    );
    expect(rowOf(html, es.services["manual-therapies"])).toContain(
      es.settings.serviceSwitches.status.offered,
    );
    expect(rowOf(html, es.services["facial-therapies"])).toContain(
      es.settings.serviceSwitches.status.hidden,
    );
  });
});

describe("while it reads, when it cannot, and while a switch waits", () => {
  for (const locale of LOCALES) {
    test(`(${locale}) before the states arrive it draws their shape and says it is loading, with no switch to press`, () => {
      const html = view(null, locale);
      expect(html).toContain('role="status"');
      expect(html).toContain('aria-busy="true"');
      expect(html).toContain(`aria-label="${t(locale).loading}"`);
      expect(switchesOf(html)).toEqual([]);
    });

    test(`(${locale}) a read that fails is said as one, with a way to try again: never drawn as switches that are off`, () => {
      const html = view("failed", locale);
      expect(html).toContain('role="alert"');
      expect(html).toContain(t(locale).failed);
      expect(html).toContain(`>${t(locale).retry}<`);
      expect(switchesOf(html)).toEqual([]);
    });
  }

  test("what mounts in the page starts by loading: nothing is read until the browser has it", () => {
    const html = render(<ServiceSwitches />);
    expect(html).toContain(">Servicios<");
    expect(html).toContain('aria-busy="true"');
    expect(switchesOf(html)).toEqual([]);
  });

  test("while one switch waits, EVERY switch waits", () => {
    const html = view(ALL_SERVICES_ON, "es", { busy: true, problem: null });
    const buttons = html.match(/<button[^>]*role="switch"[^>]*>/g) ?? [];
    expect(buttons).toHaveLength(6);
    for (const button of buttons) {
      expect(button).toMatch(/\sdisabled=""/);
      expect(button).toContain('aria-busy="true"');
    }
    const idle = view(ALL_SERVICES_ON).match(
      /<button[^>]*role="switch"[^>]*>/g,
    );
    expect(idle).toHaveLength(6);
    for (const button of idle ?? []) {
      expect(button).not.toMatch(/\sdisabled=""/);
    }
  });

  test("why the last press did not move its switch is said over the rows, as an alert", () => {
    const why = es.settings.serviceSwitches.errors.failed.replace(
      "{name}",
      "Terapias manuales",
    );
    const html = view(ALL_SERVICES_ON, "es", { busy: false, problem: why });
    expect(html).toContain('role="alert"');
    expect(html).toContain(why);
    expect(html.indexOf(why)).toBeLessThan(html.indexOf("<ul"));
    expect(view(ALL_SERVICES_ON)).not.toContain('role="alert"');
  });
});

describe("turning a switch OFF asks first, in plain words", () => {
  const dialog = (
    field: "active" | "visible",
    locale: Locale,
    over: { busy?: boolean; error?: string | null } = {},
  ) =>
    render(
      <ServiceSwitchOffDialog
        which={{ serviceId: "manual-therapies", field }}
        busy={over.busy ?? false}
        error={over.error ?? null}
        onCancel={() => {}}
        onConfirm={() => {}}
      />,
      locale,
    );

  for (const locale of LOCALES) {
    test(`(${locale}) «Se puede reservar»: clients cannot book it from the web, its pages stay, the team still can`, () => {
      const html = dialog("active", locale);
      const words = t(locale).offDialog;
      expect(html).toContain('role="alertdialog"');
      expect(html).toContain(
        words.active.title.replace("{name}", names(locale)["manual-therapies"]),
      );
      expect(html).toContain(words.active.body);
      expect(html).toContain(words.note);
      expect(html).toContain(`>${words.no}<`);
      expect(html).toContain(words.yes);
    });

    test(`(${locale}) «Se ve en la web»: its pages disappear and it cannot be booked from the web, the team still can`, () => {
      const html = dialog("visible", locale);
      const words = t(locale).offDialog;
      expect(html).toContain(
        words.visible.title.replace(
          "{name}",
          names(locale)["manual-therapies"],
        ),
      );
      expect(html).toContain(words.visible.body);
      expect(html).toContain(words.note);
      expect(html).not.toContain(words.active.body);
    });
  }

  test("the words say what the owner asked them to say", () => {
    const off = es.settings.serviceSwitches.offDialog;
    expect(off.active.body).toContain(
      "Las clientas no podrán reservarlo desde la web",
    );
    expect(off.active.body).toContain("Sus páginas siguen en la web");
    expect(off.visible.body).toContain("Sus páginas desaparecen de la web");
    expect(off.visible.body).toContain("tampoco se podrá reservar desde ella");
    expect(off.note).toBe(
      "El equipo puede seguir reservándolo desde el panel, y las reservas que ya existen no cambian.",
    );
    const offEn = en.settings.serviceSwitches.offDialog;
    expect(offEn.active.body).toContain(
      "Clients will not be able to book it from the website",
    );
    expect(offEn.visible.body).toContain(
      "Its pages disappear from the website",
    );
    expect(offEn.note).toContain("The team can still book it");
  });

  test("the focus goes back to the switch that asked, and a failure is shown inside with the button ready again", () => {
    const source = readFileSync(
      join(import.meta.dir, "service-switches.tsx"),
      "utf8",
    );
    expect(source).toContain("returnTo={switchId(which)}");
    expect(view(ALL_SERVICES_ON)).toContain(
      'id="service-switch-manual-therapies-active"',
    );
    const html = dialog("active", "es", { error: "No se pudo guardar." });
    expect(html).toContain("No se pudo guardar.");
    expect(html).toContain(es.settings.serviceSwitches.offDialog.yes);
    expect(dialog("active", "es", { busy: true })).toContain(
      es.settings.serviceSwitches.offDialog.working,
    );
  });

  test("turning OFF opens the dialog and writes nothing yet; turning ON writes at once and asks nothing", () => {
    const source = readFileSync(
      join(import.meta.dir, "service-switches.tsx"),
      "utf8",
    );
    const toggle = source.slice(
      source.indexOf("function toggle("),
      source.indexOf("return (", source.indexOf("function toggle(")),
    );
    // Off: the dialog, and out.
    expect(toggle).toMatch(
      /if \(!turningOn\) \{[\s\S]*?setAsking\(which\);\s*return;\s*\}/,
    );
    // On: the write, with `true`, and its reason (if any) over the rows.
    expect(toggle).toContain("void write(which, true).then(setProblem);");
    // While one waits, a press is not taken.
    expect(toggle).toMatch(/if \(busy \|\|/);
    // The dialog's yes is the only write of `false`.
    expect(source.split("write(which, false)").length - 1).toBe(1);
  });
});

describe("every word the block can say exists in both languages", () => {
  const keys = (value: unknown, path = ""): string[] =>
    value && typeof value === "object"
      ? Object.entries(value).flatMap(([key, child]) =>
          keys(child, path ? `${path}.${key}` : key),
        )
      : [path];

  test("the same keys in Spanish and in English, none empty", () => {
    expect(keys(es.settings.serviceSwitches).sort()).toEqual(
      keys(en.settings.serviceSwitches).sort(),
    );
    for (const messages of [es, en]) {
      const walk = (value: unknown): void => {
        if (typeof value === "string") expect(value.trim()).not.toBe("");
        else if (value && typeof value === "object") {
          Object.values(value).forEach(walk);
        }
      };
      walk(messages.settings.serviceSwitches);
    }
  });

  test("a sentence for every way a switch can fail to move, each naming the service", () => {
    for (const messages of [es, en]) {
      const errors = messages.settings.serviceSwitches.errors as Record<
        string,
        string
      >;
      expect(Object.keys(errors).sort()).toEqual(
        [...SERVICE_SWITCH_ERRORS, "generic"].sort(),
      );
      for (const [key, sentence] of Object.entries(errors)) {
        if (key !== "forbidden") expect(sentence).toContain("{name}");
      }
    }
  });

  test("a toast for each switch, on and off, and a name for each service with a row", () => {
    for (const messages of [es, en]) {
      const saved = messages.settings.serviceSwitches.saved;
      for (const field of SERVICE_STATE_FIELDS) {
        expect(saved[field].on).toContain("{name}");
        expect(saved[field].off).toContain("{name}");
      }
      for (const id of SERVICE_IDS) {
        expect(messages.services[id].trim()).not.toBe("");
      }
    }
  });
});

describe("what the screen makes of the answer to a press", () => {
  test("saved: the switch shows the new state, and only that switch of that service moves", () => {
    expect(switchOutcome({ ok: true })).toEqual({ kind: "done" });
    const after = withServiceSwitch(
      ALL_SERVICES_ON,
      "facial-therapies",
      "visible",
      false,
    );
    expect(after).toEqual(
      states({ "facial-therapies": { active: true, visible: false } }),
    );
    // A copy: what was on screen is not changed under React.
    expect(ALL_SERVICES_ON["facial-therapies"]).toEqual({
      active: true,
      visible: true,
    });
  });

  test("refused: the switch stays where it was and the reason is one the screen can say", () => {
    for (const error of ["forbidden", "invalid", "failed"] as const) {
      expect(switchOutcome({ ok: false, error })).toEqual({
        kind: "refused",
        problem: error,
        reread: false,
      });
    }
  });

  test("no answer in time, or a service that was not there: the states are read again, since nobody knows what is saved", () => {
    for (const error of ["timeout", "not_found"] as const) {
      expect(switchOutcome({ ok: false, error })).toEqual({
        kind: "refused",
        problem: error,
        reread: true,
      });
    }
  });

  test("an answer this build does not know, or none at all (the action threw), is never taken for a save", () => {
    for (const reply of [
      undefined,
      null,
      "ok",
      {},
      { ok: "true" },
      { ok: false },
      { ok: false, error: "colorTaken" },
      { error: "failed" },
    ]) {
      expect(switchOutcome(reply)).toEqual({
        kind: "refused",
        problem: "generic",
        reread: true,
      });
    }
  });

  test("the block reads the states with the same read as the public site, and writes only through the action", () => {
    const source = readFileSync(
      join(import.meta.dir, "service-switches.tsx"),
      "utf8",
    );
    expect(source).toContain("readServiceStates(insforge.database)");
    expect(source).toContain(
      "setServiceState(getAccessToken(), { ...which, value })",
    );
    expect(source).not.toMatch(/\.(update|insert|upsert|delete|rpc)\s*\(/);
    // Over the session types, in the same card, mounted once.
    const card = readFileSync(
      join(import.meta.dir, "bookings-settings.tsx"),
      "utf8",
    );
    expect(card.split("<ServiceSwitches />").length - 1).toBe(1);
    expect(card.indexOf("<ServiceSwitches />")).toBeLessThan(
      card.indexOf("<ServicesContent"),
    );
  });
});
