import { afterAll, describe, expect, mock, test } from "bun:test";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import es from "../../../../../../messages/es/dashboard.json";
import { defaultContent } from "@/emails/defaults";
import { MESSAGE_CATALOG } from "@/lib/messages/catalog";
import { docTitle } from "@/lib/messages/email-doc";
import { messageListRows } from "@/lib/messages/list-rows";
import { editableLocales } from "@/lib/messages/editor-state";
import type {
  MessageCatalogEntry,
  MessageDefaultEntry,
  MessageTemplateRowView,
} from "@/lib/messages/types";

// The editor reads the router and calls Server Actions; neither exists here.
const calls: unknown[] = [];
// Bun's module mocks outlive the file and are process-wide: the real modules are
// kept before they are replaced and put back in `afterAll`, and what the router
// really exports is kept (only the hooks that need a mounted app are replaced),
// so this file runs the same alone as in the whole suite.
const realNavigation = await import("next/navigation");
const realActions = await import("@/actions/message-templates");
mock.module("next/navigation", () => ({
  ...realNavigation,
  useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}));
mock.module("@/actions/message-templates", () => ({
  ...realActions,
  saveMessageTemplate: async (...args: unknown[]) => {
    calls.push(args);
    return { ok: true, id: "x" };
  },
  sendTestMessage: async () => ({ ok: true, to: "x" }),
  previewMessage: async () => ({ ok: false, error: "generic" }),
  resetMessageTemplate: async () => ({ ok: true, removed: true, kept: null }),
}));
afterAll(() => {
  mock.module("next/navigation", () => realNavigation);
  mock.module("@/actions/message-templates", () => realActions);
});

const { MessageEditor } = await import("./message-editor");
const { BlockView, KickerView } = await import("./email-node-views");

const defaults = (key: MessageEditorKey): MessageDefaultEntry => ({
  key,
  locale: "es",
  subject: "Asunto",
  preheader: "Pre",
  title: "Título",
  doc: defaultContent(key, "es").doc,
});
type MessageEditorKey = MessageCatalogEntry["key"];

const catalogOf = (key: MessageEditorKey): MessageCatalogEntry => ({
  key,
  variables: [...MESSAGE_CATALOG[key].variables],
  fixed: [...MESSAGE_CATALOG[key].fixed],
  afterClosing: [...MESSAGE_CATALOG[key].afterClosing],
  whatsappEligible: MESSAGE_CATALOG[key].whatsappEligible,
});

function render(
  key: MessageEditorKey,
  saved: Partial<MessageTemplateRowView> | null,
) {
  return renderToStaticMarkup(
    <NextIntlClientProvider
      locale="es"
      timeZone="Atlantic/Canary"
      messages={{ dashboard: es }}
    >
      <MessageEditor
        messageKey={key}
        locale="es"
        saved={saved as MessageTemplateRowView | null}
        switchRow={messageListRows(
          saved
            ? editableLocales(key).map(
                (locale) =>
                  ({
                    ...saved,
                    key,
                    channel: "email",
                    locale,
                  }) as MessageTemplateRowView,
              )
            : [],
          [],
          null,
        ).find((r) => r.key === key && r.type === "email")}
        defaults={defaults(key)}
        catalog={catalogOf(key)}
      />
    </NextIntlClientProvider>,
  );
}

/** What the switch in the header says: its word and whether it is on. */
const stateOf = (html: string) => {
  const top = html.slice(html.indexOf("<header"), html.indexOf("</header>"));
  return {
    word: />(Activo|Inactivo)</.exec(top)?.[1],
    checked: /role="switch" aria-checked="(true|false)"/.exec(top)?.[1],
  };
};

describe("the page of the reminder", () => {
  test("keeps the way to WhatsApp reminders as a note", () => {
    const html = render("booking_reminder", null);
    expect(html).not.toContain("Enviar el recordatorio por correo");
    expect(html).not.toContain("reminder-switch-note");
    expect(html).toContain(
      'href="/dashboard/campaigns/new?channel=whatsapp&amp;kind=appointment"',
    );
    expect(html).toContain("Para recordatorios por WhatsApp");
  });

  test("no other message has that note: only the reminder points to the campaign", () => {
    expect(render("booking_confirmed", null)).not.toContain(
      "Para recordatorios por WhatsApp",
    );
  });

  test("the test button and Save are on the page, and the page has no way to close it", () => {
    const html = render("booking_reminder", null);
    expect(html).toContain("Enviarme prueba");
    expect(html).toContain("Guardar");
    expect(html).not.toContain("Cerrar");
  });
});

describe("a message that is switched off", () => {
  test("its switch, in the header, is off, and says so in a word", () => {
    for (const key of [
      "booking_reminder",
      "booking_confirmed",
      "booking_paid",
      "consent_request",
    ] as const) {
      const html = render(key, { enabled: false });
      expect(stateOf(html)).toEqual({ word: "Inactivo", checked: "false" });
      // A switch alone is not the admin's text, and is not a Reset to offer.
      expect(html).not.toContain("Personalizado");
      expect(html).not.toContain("Restablecer");
    }
  });
  test("on, or with no row, it is on", () => {
    for (const saved of [null, { enabled: true }]) {
      expect(stateOf(render("booking_confirmed", saved as never))).toEqual({
        word: "Activo",
        checked: "true",
      });
    }
  });
  test("there is one switch, named after the message, before Save, and turning off is not asked until it is pressed", () => {
    const html = render("booking_confirmed", null);
    expect(html.match(/role="switch"/g)).toHaveLength(1);
    expect(html).toContain('aria-label="Activar Reserva confirmada, correo"');
    expect(html.indexOf('role="switch"')).toBeLessThan(html.indexOf("Guardar"));
    expect(html).not.toContain("<dialog");
  });
  test("a switched-off message with a text of its own still offers Reset", () => {
    const html = render("booking_confirmed", {
      enabled: false,
      subject: "Mío",
    });
    expect(html).toContain("Restablecer");
    expect(stateOf(html).checked).toBe("false");
  });
});

describe("the page of any other email", () => {
  test("a default one has no Reset", () => {
    const html = render("booking_confirmed", null);
    expect(html).not.toContain("Restablecer");
    expect(html).toContain("Enviarme prueba");
  });

  test("a saved text offers Reset, and says nothing about being 'custom' beside the title", () => {
    const html = render("booking_confirmed", { enabled: true, subject: "Mío" });
    expect(html).toContain("Restablecer");
    const top = html.slice(html.indexOf("<header"), html.indexOf("</header>"));
    expect(top).not.toContain("Personalizado");
  });
});

describe("the header of a message page", () => {
  const header = (html: string) =>
    html.slice(html.indexOf("<header"), html.indexOf("</header>"));

  test("holds the title and, on the right, Reset where the test was, and Save; no fixed bar, no back button", () => {
    const html = render("booking_confirmed", { enabled: true, subject: "Mío" });
    const top = header(html);
    expect(top).toContain("Editar");
    expect(top).toContain("Guardar");
    expect(top).toContain("Restablecer");
    expect(top).not.toContain("Enviarme prueba");
    // Reset now looks like the button it replaces.
    const reset = top.match(/<button[^>]*id="message-reset-button"[^>]*>/)?.[0];
    expect(reset).toContain("border");
    expect(top.indexOf("Restablecer")).toBeLessThan(top.indexOf("Guardar"));
    expect(html).not.toContain("Volver a mensajes");
    expect(html).not.toContain("sticky bottom-0");
  });

  test("Send me a test sits at the right of the preview's heading, before the email, described by its line of help", () => {
    const html = render("booking_confirmed", null);
    const after = html.slice(html.indexOf("</header>"));
    const heading = after.indexOf("Vista previa");
    const test = after.indexOf("Enviarme prueba");
    expect(heading).toBeGreaterThan(-1);
    expect(test).toBeGreaterThan(heading);
    // Same row as the heading: the row closes after the button and before the email.
    const row = after.slice(after.lastIndexOf("<div", heading), test);
    expect(row).toContain("justify-between");
    const frame = after.indexOf("Preparando la vista previa");
    if (frame > -1) expect(test).toBeLessThan(frame);
    expect(after).toContain('aria-describedby="message-test-help"');
    const help = after.match(/<p[^>]*id="message-test-help"[^>]*>/)?.[0] ?? "";
    expect(help).toContain('class="sr-only"');
    expect(after).toContain("La prueba se envía solo a tu email");
    expect(header(html)).not.toContain("message-test-help");
  });

  test("the page never explains whose text it is: that is what the Reset dialog says", () => {
    const savedRow = {
      enabled: true,
      subject: "Asunto propio",
      doc: {
        type: "doc",
        content: [
          ...(defaultContent("booking_confirmed", "es").doc.content ?? []),
          { type: "paragraph", content: [{ type: "text", text: "Más." }] },
        ],
      },
    };
    for (const saved of [null, savedRow]) {
      const html = render("booking_confirmed", saved as never);
      expect(html).not.toContain("Estás viendo el texto actual del correo");
      expect(html).not.toContain("Esta es tu versión guardada");
      expect(html).not.toContain('id="message-notice"');
      expect(header(html)).not.toContain('aria-describedby="message-notice"');
    }
  });

  test("the title is first, and is where focus goes", () => {
    const top = header(render("booking_confirmed", null));
    expect(top.indexOf('id="message-title"')).toBeLessThan(
      top.indexOf("Guardar"),
    );
    expect(top).toContain('tabindex="-1"');
  });

  test("the header stacks on a phone and sits side by side from sm", () => {
    const top = header(render("booking_confirmed", null));
    expect(top).toContain("flex-col");
    expect(top).toContain("sm:flex-row");
    expect(top).toContain("sm:justify-between");
  });

  test("a clean default message has nothing to reset and nothing to save", () => {
    const top = header(render("booking_confirmed", null));
    expect(top).not.toContain("Restablecer");
    expect(top).toMatch(/disabled=""[^>]*>[^<]*(<[^>]*>[^<]*)*Guardar/);
  });
});

describe("the language of the message is chosen inside the page", () => {
  const html = render("booking_confirmed", null);
  const top = html.slice(html.indexOf("<header"), html.indexOf("</header>"));

  test("the title carries no language, and there is no 'Default' badge beside it", () => {
    expect(top).toContain("Editar «Reserva confirmada»");
    expect(top).not.toContain("Español");
    expect(top).not.toContain("Inglés");
    expect(top).not.toContain("Por defecto");
    expect(html).not.toContain("Personalizado");
  });

  test("a switch Spanish | English sits above the subject, as the two pages' links, the open one marked", () => {
    const nav = html.slice(html.indexOf("<nav"), html.indexOf("</nav>"));
    expect(nav).toContain(
      'href="/dashboard/settings/messages/email/booking_confirmed/es"',
    );
    expect(nav).toContain(
      'href="/dashboard/settings/messages/email/booking_confirmed/en"',
    );
    expect(nav.match(/aria-current="page"/g)).toHaveLength(1);
    expect(nav.indexOf("Español")).toBeLessThan(nav.indexOf("Inglés"));
    // The open one is the one marked.
    const marked = nav.slice(nav.indexOf('aria-current="page"'));
    expect(marked.slice(0, marked.indexOf("</a>"))).toContain("Español");
    expect(html.indexOf("<nav")).toBeLessThan(
      html.indexOf('id="message-subject"'),
    );
    expect(html).toContain("Idioma");
  });

  test("the reminder, sent in Spanish only, has nothing to choose", () => {
    const reminder = render("booking_reminder", null);
    expect(reminder).not.toContain("<nav");
    expect(reminder).not.toContain("/booking_reminder/en");
  });
});

describe("the whole email in one editor", () => {
  const confirmed = render("booking_confirmed", null);
  const top = confirmed.slice(0, confirmed.indexOf('id="message-body-label"'));

  test("above the editor there are only the language, the subject and the preheader: no Title field, no list of variables", () => {
    expect(top).toContain('id="message-subject"');
    expect(top).toContain('id="message-preheader"');
    expect(top).not.toContain('id="message-title"[^>]*type="text"');
    expect(top).not.toContain("El encabezado grande dentro del correo");
    expect(confirmed).not.toContain('id="message-variables"');
    expect(confirmed).not.toContain("Pulsa una para insertarla");
    // One field called Title is gone; the title is inside the body.
    expect(top).not.toMatch(/<label[^>]*>Título<\/label>/);
  });

  test("the bar of variables is inside the body's card, first, and the editor follows it", () => {
    const body = confirmed.slice(confirmed.indexOf('id="message-body-label"'));
    expect(body.indexOf('role="toolbar"')).toBeGreaterThan(-1);
    expect(body.indexOf('role="toolbar"')).toBeLessThan(
      body.indexOf('role="group"'),
    );
    expect(confirmed).not.toContain("Bloques del sistema de este correo");
    expect(confirmed).not.toContain("Lo añade el sistema; no se edita");
  });

  test("the bar is one stop for the keyboard, with a name on each chip", () => {
    const bar = confirmed.slice(confirmed.indexOf('role="toolbar"'));
    const buttons = [
      ...bar
        .slice(0, bar.indexOf("</div></div>"))
        .matchAll(/<button[^>]*tabindex="(-?\d)"[^>]*>/g),
    ];
    expect(buttons.length).toBe(
      MESSAGE_CATALOG.booking_confirmed.variables.length,
    );
    expect(buttons.filter((m) => m[1] === "0")).toHaveLength(1);
    expect(bar).toContain('aria-orientation="horizontal"');
    expect(bar).toContain('aria-label="Variables"');
  });

  test("the bar shows no text of the variables on a screen with a pointer; each chip is named and has a tooltip", () => {
    const bar = confirmed.slice(confirmed.indexOf('role="toolbar"'));
    const chips = bar.slice(0, bar.indexOf("</div></div>"));
    const buttons = chips.split("<button").slice(1);
    const names = es.messages.email.variables as Record<string, string>;
    const shorts = es.messages.email.variableShort as Record<string, string>;
    expect(buttons.length).toBe(
      MESSAGE_CATALOG.booking_confirmed.variables.length,
    );
    MESSAGE_CATALOG.booking_confirmed.variables.forEach((name, i) => {
      const b = buttons[i]!;
      // The long name is the accessible name (what the tooltip says too)...
      expect(b).toContain(`aria-label="${names[name]}"`);
      expect(b).not.toContain(" title=");
      // ...and the only text is the short name, hidden from `md` up (a phone
      // has no hover) and from screen readers (the label already says it).
      expect(b).toContain(
        `aria-hidden="true" class="md:hidden">${shorts[name]}<`,
      );
      const visible = `<button${b}`
        .replace(/<svg[\s\S]*?<\/svg>/g, "")
        .replace(/<span[^>]*class="md:hidden"[^>]*>[^<]*<\/span>/g, "")
        .replace(/<[^>]*>/g, "");
      expect(visible.trim()).toBe("");
    });
  });

  test("it slides sideways on a phone, and the chips are 44 px high", () => {
    const bar = confirmed.slice(confirmed.indexOf('role="toolbar"'));
    expect(bar.slice(0, 400)).toContain("overflow-x-auto");
    expect(bar).toContain("min-h-11");
    expect(confirmed).toContain("sticky top-0");
  });

  test("every chip has its icon and the tone of its kind", () => {
    const bar = confirmed.slice(confirmed.indexOf('role="toolbar"'));
    const chips = bar.slice(0, bar.indexOf("</div></div>"));
    for (const b of chips.split("<button").slice(1))
      expect(b).toContain("<svg");
    expect(chips).toContain("text-purple-700");
    expect(chips).toContain("text-blue-700");
    expect(chips).toContain("text-teal-700");
  });

  test("with every block in the document there is nothing to add back", () => {
    // The default document has them all: the menu appears only for what is missing.
    expect(confirmed).not.toContain("Añadir bloque");
  });

  test("a hint says the order here is the order of the email", () => {
    expect(confirmed).toContain("Aquí está todo el correo, de arriba abajo");
    expect(confirmed).toContain('aria-describedby="message-body-hint"');
  });

  test("the old lines of help that no longer hold are gone", () => {
    expect(confirmed).not.toContain("el texto de cierre por defecto");
    expect(confirmed).not.toContain("Dejar el cuerpo vacío");
  });
});

describe("the editor's nodes for the email", () => {
  test("a title, the blocks, and the guard that keeps them in order", async () => {
    const { emailNodeExtensions } = await import("./email-node-views");
    const nodes = emailNodeExtensions({
      titleLabel: "Título",
      kickerLabel: "Línea sobre el título",
      kickerPlaceholder: "Línea sobre el título (opcional)",
      blockName: () => "",
      blockWhat: () => "",
      up: () => "",
      down: () => "",
      remove: () => "",
      drag: () => "",
    });
    expect(nodes.map((n) => n.name)).toEqual([
      "emailKicker",
      "emailTitle",
      "systemBlock",
      "emailDocGuard",
    ]);
  });
});

describe("the card of a block of the system", () => {
  async function card(kind: string) {
    const ui = {
      titleLabel: "Título",
      blockName: () => "Detalles de la reserva",
      blockWhat: () => "Servicio, tipo de sesión, fecha, hora y duración",
      up: (n: string) => `Subir ${n}`,
      down: (n: string) => `Bajar ${n}`,
      remove: (n: string) => `Quitar ${n}`,
      drag: (n: string) => `Arrastrar ${n}`,
    };
    const editor = { on() {}, off() {}, state: { doc: { forEach() {} } } };
    const props = {
      node: { attrs: { kind }, nodeSize: 1 },
      editor,
      getPos: () => 0,
      selected: false,
      ui,
    } as unknown as ComponentProps<typeof BlockView>;
    return renderToStaticMarkup(<BlockView {...props} />);
  }

  test("has the name, one line of what it is, the controls, and nothing else: no round icon, no row of variables", async () => {
    for (const kind of [
      "details_card",
      "location",
      "payment_note",
      "calendar_button",
      "cancel_link",
      "consent_button",
      "bonus_card",
    ]) {
      const html = await card(kind);
      expect(html).toContain("Detalles de la reserva");
      expect(html).toContain(
        "Servicio, tipo de sesión, fecha, hora y duración",
      );
      // The only pictures are the grip and the three buttons.
      expect((html.match(/<svg/g) ?? []).length).toBe(4);
      expect(html).not.toContain("<ul");
      expect(html).not.toContain("rounded-full bg-sand-100");
      expect(html).toContain('data-drag-handle="true"');
      for (const action of ["up", "down", "remove"]) {
        expect(html).toContain(`data-action="${action}"`);
      }
      expect(html).toContain("border-dashed");
      expect(html).toContain("!text-sm");
      expect(html).toContain("!text-xs");
    }
  });
});

describe("a block the email must carry and the document lacks", () => {
  /** The default document without one kind of block, as a saved row. */
  const without = (key: Parameters<typeof render>[0], kind: string) => ({
    enabled: true,
    doc: {
      type: "doc",
      content: (defaultContent(key, "es").doc.content ?? []).filter(
        (n) => !(n.type === "systemBlock" && n.attrs?.kind === kind),
      ),
    },
  });
  const header = (html: string) =>
    html.slice(html.indexOf("<header"), html.indexOf("</header>"));

  test("it is an alert over the editor that names it, with a button to add it", () => {
    const html = render(
      "booking_confirmed",
      without("booking_confirmed", "cancel_link") as never,
    );
    const alert = html.slice(html.indexOf('id="message-missing-blocks"'));
    expect(alert).toContain('role="alert"');
    expect(alert.slice(0, alert.indexOf("</div></div>"))).toContain(
      "Falta «Enlace para cancelar o cambiar la cita». Este correo debe llevarlo.",
    );
    expect(alert.slice(0, 900)).toContain(">Añadir<");
    expect(html.indexOf('id="message-missing-blocks"')).toBeLessThan(
      html.indexOf('role="toolbar"'),
    );
  });

  test("one line for each that is missing", () => {
    const html = render("booking_confirmed", {
      enabled: true,
      doc: {
        type: "doc",
        content: [docTitle(defaultContent("booking_confirmed", "es").doc)],
      },
    } as never);
    const alert = html.slice(
      html.indexOf('id="message-missing-blocks"'),
      html.indexOf('role="toolbar"'),
    );
    expect((alert.match(/Este correo debe llevarlo/g) ?? []).length).toBe(2);
    expect(alert).toContain("Botón para firmar el consentimiento");
    expect(alert).toContain("Enlace para cancelar o cambiar la cita");
  });

  test("Save waits, and says why", () => {
    const top = header(
      render(
        "booking_confirmed",
        without("booking_confirmed", "cancel_link") as never,
      ),
    );
    expect(top).toMatch(/disabled=""[^>]*>[^<]*(<[^>]*>[^<]*)*Guardar/);
    expect(top).toContain("Falta un bloque que este correo debe llevar");
    expect(top).toContain('aria-describedby="message-missing-blocks"');
  });

  test("a block that only informs may be missing without a word", () => {
    const html = render(
      "booking_confirmed",
      without("booking_confirmed", "location") as never,
    );
    expect(html).not.toContain('id="message-missing-blocks"');
    expect(html).not.toContain("Este correo debe llevarlo");
    // It can be put back from the bar.
    expect(html).toContain("Añadir bloque");
  });

  test("with nothing missing there is no alert, and no lock anywhere", () => {
    const html = render("booking_confirmed", null);
    expect(html).not.toContain('id="message-missing-blocks"');
    expect(html).not.toContain("No se puede quitar");
  });
});

describe("the question about resetting", () => {
  const edited = {
    enabled: true,
    subject: "Asunto propio",
    doc: {
      type: "doc",
      content: [
        ...(defaultContent("booking_confirmed", "es").doc.content ?? []),
        { type: "paragraph", content: [{ type: "text", text: "Más." }] },
      ],
    },
  };

  test("the button is in the header and the dialog is not in the page until it is pressed", () => {
    const html = render("booking_confirmed", edited as never);
    expect(html).toContain('id="message-reset-button"');
    expect(html).toContain("Restablecer");
    expect(html).not.toContain("<dialog");
    expect(html).not.toContain('role="alertdialog"');
    // And nothing of the old line of confirmation that pushed the page down.
    expect(html).not.toContain("Volver al texto por defecto");
    expect(html).not.toContain("Sí, restablecer");
  });
});

describe("the kicker in the editor", () => {
  const ui = {
    titleLabel: "Título",
    kickerLabel: "Línea sobre el título",
    kickerPlaceholder: "Línea sobre el título (opcional)",
    blockName: () => "",
    blockWhat: () => "",
    up: () => "",
    down: () => "",
    remove: () => "",
    drag: () => "",
  };
  const draw = (size: number) => {
    const props = {
      node: { content: { size } },
      ui,
    } as unknown as ComponentProps<typeof KickerView>;
    return renderToStaticMarkup(<KickerView {...props} />);
  };

  test("it looks like the email's line: small, in capitals, soft colour, spaced letters, above the title", () => {
    const html = draw(5);
    expect(html).toContain("uppercase");
    expect(html).toContain("tracking-[1px]");
    expect(html).toContain("text-[14px]!");
    expect(html).toContain("text-petroleum-400!");
    expect(html).toContain("font-body!");
  });

  test("it has no visible label; its name is for a screen reader", () => {
    const html = draw(5);
    expect(html).toContain('aria-label="Línea sobre el título"');
    expect(html).not.toContain(">Línea sobre el título<");
  });

  test("empty, a faint line says where to write it, and it is the editor's only: it is hidden from a screen reader and does not take the pointer", () => {
    const html = draw(0);
    expect(html).toContain("Línea sobre el título (opcional)");
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain("pointer-events-none");
    expect(draw(3)).not.toContain("(opcional)");
  });
});
