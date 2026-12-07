import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type {
  ContextLine,
  ConversationSummary,
  MessageView,
} from "@/lib/whatsapp/inbox/types";
import { ContactSheet } from "./contact-sheet";
import { render, textOf } from "./test-render";
import { ThreadPane } from "./thread-pane";

/**
 * The thread, drawn to markup: the header with its close/reopen button, the
 * messages grouped under the day, and the ways the thread can fail to be
 * there. The box to answer and the contact panel are handed in.
 */

const NOW = Date.parse("2026-12-10T15:00:00Z");

const conversation = (
  over: Partial<ConversationSummary> = {},
): ConversationSummary => ({
  id: "3f1c2b8e-5a47-4d0e-9a52-7b6f0c1d2e34",
  displayName: "Ana Pérez",
  phone: "+34600112233",
  contact: null,
  preview: "",
  lastMessageAt: null,
  lastMessageDirection: null,
  unreadCount: 0,
  unansweredSince: null,
  status: "open",
  window: { open: true, remainingMs: 1000 },
  ...over,
});

const message = (
  id: string,
  at: string,
  over: Partial<MessageView> = {},
): MessageView => ({
  id,
  direction: "in",
  author: "client",
  kind: "text",
  text: `texto ${id}`,
  media: null,
  status: "received",
  error: null,
  at,
  ...over,
});

function pane(
  over: Partial<Parameters<typeof ThreadPane>[0]> = {},
  locale: "es" | "en" = "es",
) {
  return render(
    <ThreadPane
      status="ready"
      conversation={conversation()}
      messages={[
        message("a", "2026-12-09T10:00:00+00:00"),
        message("b", "2026-12-10T09:00:00+00:00"),
      ]}
      context={[]}
      hasEarlier={false}
      refreshFailed={false}
      locale={locale}
      now={NOW}
      statusBusy={false}
      statusFailed={false}
      onBack={() => {}}
      onToggleStatus={() => {}}
      onRetry={() => {}}
      onWriteAgain={() => {}}
      contact={<p>FICHA</p>}
      footer={<p>CAJA</p>}
      {...over}
    />,
    locale,
  );
}

const notice = (over: Partial<ContextLine> = {}): ContextLine => ({
  id: "booking:1",
  at: "2026-12-09T12:00:00+00:00",
  source: "booking",
  channel: "whatsapp",
  title: "Recordatorio de la cita enviado por WhatsApp",
  status: "delivered",
  ...over,
});

describe("the notices the system already sent to her", () => {
  test("are read only lines between the messages, in time order, apart from the bubbles", () => {
    const html = pane({ context: [notice()] });
    const text = textOf(html);
    expect(text).toContain("Recordatorio de la cita enviado por WhatsApp");
    expect(text).toContain("Enviado por WhatsApp");
    expect(text).toContain("entregado");
    // After her first message (09 Dec 10:00), before her second (10 Dec 09:00).
    expect(text.indexOf("texto a")).toBeLessThan(
      text.indexOf("Recordatorio de la cita"),
    );
    expect(text.indexOf("Recordatorio de la cita")).toBeLessThan(
      text.indexOf("texto b"),
    );
    expect(html).toContain('data-context-line="booking"');
    // Not a bubble: it has no direction.
    expect(html.match(/data-direction/g)).toHaveLength(2);
  });

  test("a campaign is named as one, by its name", () => {
    const html = pane({
      context: [
        notice({
          id: "campaign:9",
          source: "campaign",
          title: "Navidad",
          status: "read",
        }),
      ],
    });
    expect(textOf(html)).toContain("Campaña «Navidad»");
    expect(textOf(html)).toContain("leído");
    expect(html).toContain('data-context-line="campaign"');
  });

  test("in English too", () => {
    const html = pane(
      { context: [notice({ channel: "email", status: "sent" })] },
      "en",
    );
    expect(textOf(html)).toContain("Sent by email");
    expect(textOf(html)).toContain("sent");
  });

  test("what they say is text: markup in a campaign's name or a line stays characters", () => {
    const html = pane({
      context: [
        notice({
          title: `<img src=x onerror=alert(1)>`,
          source: "campaign",
          id: "campaign:2",
        }),
      ],
    });
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
  });

  test("none of them is no change to the thread", () => {
    expect(pane({ context: [] })).not.toContain("data-context-line");
  });

  test("a thread cut short leaves out what came before its first message", () => {
    const html = pane({
      hasEarlier: true,
      context: [
        notice({
          id: "booking:old",
          at: "2026-12-01T10:00:00+00:00",
          title: "Antiguo",
        }),
        notice(),
      ],
    });
    expect(textOf(html)).not.toContain("Antiguo");
    expect(textOf(html)).toContain("Recordatorio de la cita");
  });
});

describe("an open thread", () => {
  test("the header, the days, the messages in order and the box", () => {
    const html = pane();
    const text = textOf(html);
    expect(text).toContain("Ana Pérez");
    expect(text).toContain("+34600112233");
    expect(text).toContain("Ayer");
    expect(text).toContain("Hoy");
    expect(text.indexOf("texto a")).toBeLessThan(text.indexOf("texto b"));
    expect(text).toContain("CAJA");
    expect(html).toContain('role="log"');
    expect(html).toContain('aria-label="Mensajes de la conversación"');
  });

  test("her details are NOT above the messages: her name is a button that opens them in a sheet", () => {
    const html = pane();
    // Nothing of the record is drawn until the sheet is opened.
    expect(textOf(html)).not.toContain("FICHA");
    expect(html).not.toContain('role="dialog"');
    // No «Ver ficha / Ocultar ficha» toggle any more.
    expect(html).not.toContain("aria-expanded");
    expect(textOf(html)).not.toContain("Ocultar ficha");
    // The heading holds the button, and the button her name and her number.
    expect(html).toMatch(
      /<h2[^>]*><button type="button" aria-haspopup="dialog" title="Ver ficha"[^>]*><span[^>]*>Ana Pérez<\/span>/,
    );
    expect(pane({}, "en")).toContain('title="Show contact"');
  });

  test("an open conversation offers to close it; a closed one says so and offers to reopen it", () => {
    expect(textOf(pane())).toContain("Cerrar conversación");
    expect(textOf(pane())).not.toContain("Cerrada");
    const closed = textOf(
      pane({ conversation: conversation({ status: "closed" }) }),
    );
    expect(closed).toContain("Reabrir conversación");
    expect(closed).toContain("Cerrada");
    expect(textOf(pane({}, "en"))).toContain("Close conversation");
  });

  test("the button waits while the status is being changed, and a failure to change it is said", () => {
    expect(pane({ statusBusy: true })).toMatch(
      /<button[^>]*\sdisabled=""[^>]*>Cerrar conversación/,
    );
    expect(pane({ statusFailed: true })).toContain('role="alert"');
    expect(textOf(pane({ statusFailed: true }))).toContain(
      "No se ha podido cambiar el estado",
    );
  });

  test("a thread longer than what was read says earlier messages are not shown", () => {
    expect(textOf(pane({ hasEarlier: true }))).toContain("mensajes anteriores");
    expect(textOf(pane())).not.toContain("mensajes anteriores");
  });

  test("a session that ended while the thread is on screen keeps what was read and says so", () => {
    const html = pane({ status: "denied" });
    expect(textOf(html)).toContain("texto a");
    expect(html).toContain('role="alert"');
    expect(textOf(html)).toContain("Tu sesión ha terminado");
  });

  test("a thread with no messages says so", () => {
    expect(textOf(pane({ messages: [] }))).toContain("Todavía no hay mensajes");
  });

  test("a refresh that failed keeps what is on screen and says so", () => {
    const text = textOf(pane({ refreshFailed: true }));
    expect(text).toContain("texto a");
    expect(text).toContain("No se ha podido actualizar");
  });

  test("a back button for the phone, which the large screen hides", () => {
    const html = pane();
    expect(html).toContain('aria-label="Volver a la lista"');
    expect(html).toMatch(
      /aria-label="Volver a la lista"[^>]*lg:hidden|lg:hidden[^>]*aria-label="Volver a la lista"/,
    );
  });
});

describe("a thread that is not there", () => {
  test("loading is not an empty thread", () => {
    const html = pane({ status: "loading", conversation: null, messages: [] });
    expect(html).toContain('aria-busy="true"');
    expect(textOf(html)).toContain("Cargando mensajes");
    expect(textOf(html)).not.toContain("Todavía no hay mensajes");
  });

  test("a read that failed has a way to try again", () => {
    const html = pane({ status: "failed", conversation: null, messages: [] });
    expect(textOf(html)).toContain("No se han podido cargar los mensajes");
    expect(textOf(html)).toContain("Reintentar");
  });

  test("a conversation that no longer exists, and a session that ended", () => {
    expect(
      textOf(pane({ status: "missing", conversation: null, messages: [] })),
    ).toContain("ya no existe");
    expect(
      textOf(pane({ status: "denied", conversation: null, messages: [] })),
    ).toContain("Tu sesión ha terminado");
  });
});

describe("the sheet with her details", () => {
  const sheet = () =>
    render(
      <ContactSheet
        label="Ficha"
        title="Ficha"
        closeLabel="Cerrar"
        onClose={() => {}}
      >
        <p>FICHA</p>
      </ContactSheet>,
    );

  test("is a modal dialog with a name, its own word as its title (her name is in the card inside), and what it was handed", () => {
    const html = sheet();
    expect(html).toMatch(
      /<aside role="dialog" aria-modal="true" aria-label="Ficha"/,
    );
    expect(html).toMatch(/<h2[^>]*>Ficha<\/h2>/);
    expect(textOf(html)).toContain("FICHA");
    // No name and no number in its header any more.
    expect(html).not.toContain("+34");
  });

  test("has a close button with a name", () => {
    expect(sheet()).toMatch(/<button type="button" aria-label="Cerrar"/);
  });

  test("the pane's own sheet is titled «Ficha», never with a client's name", () => {
    const source = readFileSync(
      join(import.meta.dir, "thread-pane.tsx"),
      "utf8",
    );
    expect(source).toContain('title={t("contact.heading")}');
    expect(source).not.toMatch(/<ContactSheet[^>]*title=\{conversation\./);
  });
});
