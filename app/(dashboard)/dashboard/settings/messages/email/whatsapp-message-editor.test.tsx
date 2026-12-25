import { afterAll, describe, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import es from "../../../../../../messages/es/dashboard.json";
import en from "../../../../../../messages/en/dashboard.json";
import {
  messageListRows,
  type WhatsAppListRow,
} from "@/lib/messages/list-rows";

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

const { WhatsAppMessageEditor } = await import("./whatsapp-message-editor");

const NOT_SET_UP = messageListRows([], [], null).find(
  (r): r is WhatsAppListRow =>
    r.key === "booking_confirmed" && r.type === "whatsapp",
)!;

function render(locale: "es" | "en", switchRow = NOT_SET_UP) {
  return renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      timeZone="Atlantic/Canary"
      messages={{ dashboard: locale === "es" ? es : en }}
    >
      <WhatsAppMessageEditor
        messageKey="booking_confirmed"
        locale="es"
        saved={null}
        switchRow={switchRow}
        templates={[]}
        canTest
      />
    </NextIntlClientProvider>,
  );
}

describe("the page of a message's WhatsApp notice", () => {
  test("says once, under the header and before the form, where reminders are set up, with the link", () => {
    const html = render("es");
    const note = "se configuran en Campañas &gt; Aviso de cita";
    expect(html.split(note)).toHaveLength(2);
    expect(html).toContain(
      'href="/dashboard/campaigns/new?channel=whatsapp&amp;kind=appointment"',
    );
    expect(html).toContain("Crear un Aviso de cita");
    expect(html.indexOf(note)).toBeGreaterThan(html.indexOf("</header>"));
    expect(html.indexOf(note)).toBeLessThan(
      html.indexOf("wa-message-template"),
    );
  });

  test("and in English", () => {
    const html = render("en");
    expect(html).toContain("Create an Appointment notice");
    expect(html).toContain(
      'href="/dashboard/campaigns/new?channel=whatsapp&amp;kind=appointment"',
    );
  });
});

describe("the switch in the header", () => {
  const tag = (html: string) =>
    /<button[^>]*role="switch"[^>]*>/.exec(
      html.slice(html.indexOf("<header"), html.indexOf("</header>")),
    )![0];

  test("with no template it is off, cannot be pressed and says why", () => {
    const html = tag(render("es"));
    expect(html).toContain('aria-checked="false"');
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain(
      "Configura la plantilla de WhatsApp para poder activarlo.",
    );
  });

  test("with one it shows what is saved, and can be pressed", () => {
    const on = tag(render("es", { ...NOT_SET_UP, hasTemplate: true }));
    expect(on).toContain('aria-checked="true"');
    expect(on).not.toContain("aria-disabled");
    const off = tag(
      render("es", {
        ...NOT_SET_UP,
        hasTemplate: true,
        switch: { state: "off", offLocales: ["es", "en"] },
      }),
    );
    expect(off).toContain('aria-checked="false"');
  });
});

describe("the state beside the title", () => {
  test("nothing configured says so, since nothing is sent: not 'by default'", () => {
    const html = render("es");
    const top = html.slice(html.indexOf("<header"), html.indexOf("</header>"));
    expect(top).toContain("Sin configurar");
    expect(top).not.toContain("Por defecto");
    expect(render("en")).toContain("Not set up");
  });
});

describe("the explanation of the page", () => {
  test("the five rules are a list, after the line that says when it goes out and before the note on Campaigns", () => {
    const html = render("es");
    const list = html.slice(html.indexOf("<ul"), html.indexOf("</ul>"));
    expect((list.match(/<li>/g) ?? []).length).toBe(5);
    expect(html.indexOf("Se envía cuando")).toBeLessThan(html.indexOf("<ul"));
    expect(html.indexOf("</ul>")).toBeLessThan(
      html.indexOf("Los recordatorios y avisos posteriores"),
    );
  });
});

describe("the language of the WhatsApp notice is chosen inside the page", () => {
  const html = render("es");
  const top = html.slice(html.indexOf("<header"), html.indexOf("</header>"));

  test("the title carries no language, and says WhatsApp first", () => {
    expect(top).toContain("WhatsApp · «Reserva confirmada»");
    expect(top).not.toContain("Español");
  });
  test("the 'Not set up' state stays beside the title", () => {
    expect(top).toContain("Sin configurar");
  });
  test("a switch Spanish | English sits above the template, as links with the open one marked", () => {
    const nav = html.slice(html.indexOf("<nav"), html.indexOf("</nav>"));
    expect(nav).toContain(
      'href="/dashboard/settings/messages/whatsapp/booking_confirmed/es"',
    );
    expect(nav).toContain(
      'href="/dashboard/settings/messages/whatsapp/booking_confirmed/en"',
    );
    expect(nav.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html.indexOf("<nav")).toBeLessThan(
      html.indexOf("wa-message-template"),
    );
    expect(render("en")).toContain("Language");
  });
});

describe("the question about removing the WhatsApp setup", () => {
  test("is not in the page until the button is pressed, and the old line is gone", () => {
    const html = render("es");
    expect(html).not.toContain("<dialog");
    expect(html).not.toContain('role="alertdialog"');
    expect(html).not.toContain("Sí, quitar");
  });
});
