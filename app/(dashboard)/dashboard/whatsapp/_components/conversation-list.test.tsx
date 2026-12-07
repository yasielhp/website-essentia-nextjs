import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ConversationSummary } from "@/lib/whatsapp/inbox/types";
import { ConversationList, FilterMenu } from "./conversation-list";
import { hasAttribute, render, tagsOf, textOf } from "./test-render";

/**
 * The list of conversations, drawn to markup: the three filters, the search,
 * a row for each conversation with her name, the last line, the time and the
 * unread count, and the words for an empty list. A name and a preview are a
 * stranger's text.
 */

const NOW = Date.parse("2026-12-10T15:00:00Z");
const ID = "3f1c2b8e-5a47-4d0e-9a52-7b6f0c1d2e34";

function conversation(
  over: Partial<ConversationSummary> = {},
): ConversationSummary {
  return {
    id: ID,
    displayName: "Ana Pérez",
    phone: "+34600112233",
    contact: null,
    preview: "¿Tenéis hueco el viernes?",
    lastMessageAt: "2026-12-10T09:05:00+00:00",
    lastMessageDirection: "in",
    unreadCount: 0,
    unansweredSince: null,
    status: "open",
    window: { open: true, remainingMs: 1000 },
    ...over,
  };
}

function list(
  over: Partial<Parameters<typeof ConversationList>[0]> = {},
  locale: "es" | "en" = "es",
) {
  return render(
    <ConversationList
      filter="all"
      onFilter={() => {}}
      search=""
      onSearch={() => {}}
      status="ready"
      conversations={[conversation()]}
      hasMore={false}
      loadingMore={false}
      loadMoreFailed={false}
      refreshFailed={false}
      onLoadMore={() => {}}
      onRetry={() => {}}
      selectedId={null}
      now={NOW}
      locale={locale}
      unanswered={null}
      {...over}
    />,
    locale,
  );
}

describe("the filters and the search", () => {
  test("no row of tabs and no title on the screen: the filter is one control beside the search", () => {
    const html = list({ filter: "all" });
    expect(html).not.toContain('role="tablist"');
    expect(html).not.toContain('role="tab"');
    // The page's name stays for a screen reader, and only for it.
    expect(html).toContain('<h1 class="sr-only">WhatsApp</h1>');
    // The dashboard's own list, not the browser's: a combobox with a name.
    expect(html).not.toContain("<select");
    expect(html).toMatch(
      /<button[^>]*role="combobox"[^>]*aria-label="Filtrar conversaciones"/,
    );
    expect(list({}, "en")).toContain('aria-label="Filter conversations"');
  });

  test("the list opens with Todas first, the chosen one marked, and the unanswered count beside its option", () => {
    const open = (
      over: Partial<Parameters<typeof FilterMenu>[0]> = {},
      locale: "es" | "en" = "es",
    ) =>
      render(
        <FilterMenu
          filter="all"
          onFilter={() => {}}
          unanswered={null}
          defaultOpen
          {...over}
        />,
        locale,
      );
    const html = open({ unanswered: 4 });
    const options = [...html.matchAll(/<button[^>]*role="option"[^>]*>/g)];
    expect(options).toHaveLength(3);
    const text = textOf(html);
    expect(text.indexOf("Todas")).toBeLessThan(text.indexOf("Sin responder"));
    expect(text.indexOf("Sin responder")).toBeLessThan(
      text.indexOf("Cerradas"),
    );
    // Todas is the one marked, and only it.
    expect(options[0]![0]).toContain('aria-selected="true"');
    expect(options[1]![0]).toContain('aria-selected="false"');
    expect(options[2]![0]).toContain('aria-selected="false"');
    expect(text).toContain("Sin responder 4");
    expect(textOf(open({ unanswered: 0 }))).not.toContain("Sin responder 0");
    // The choice made is the one that is marked.
    expect(
      [
        ...open({ filter: "closed" }).matchAll(
          /<button[^>]*role="option"[^>]*>/g,
        ),
      ][2]![0],
    ).toContain('aria-selected="true"');
    for (const word of ["All", "Unanswered", "Closed"]) {
      expect(textOf(open({}, "en"))).toContain(word);
    }
  });

  test("the icon is filled while the list is narrowed, and says which filter is on", () => {
    const narrowed = list({ filter: "unanswered" });
    expect(narrowed).toMatch(/title="Sin responder"[^>]*bg-petroleum-700/);
    const everything = list({ filter: "all" });
    expect(everything).toMatch(/title="Todas"[^>]*bg-white/);
    expect(everything).not.toMatch(/title="Todas"[^>]*bg-petroleum-700/);
  });

  test("the screen opens on Todas", () => {
    const source = readFileSync(
      join(import.meta.dir, "inbox-screen.tsx"),
      "utf8",
    );
    expect(source).toContain('useState<FilterName>("all")');
  });

  test("a search box with a label, and a way to clear it only when something is typed", () => {
    const empty = list();
    expect(empty).toContain('type="search"');
    expect(empty).toContain('aria-label="Buscar por nombre o número"');
    expect(empty).not.toContain("Borrar la búsqueda");
    expect(list({ search: "Ana" })).toContain("Borrar la búsqueda");
  });
});

describe("a row", () => {
  test("her name, the last line and the time, as a link that opens the conversation", () => {
    const html = list();
    const text = textOf(html);
    expect(text).toContain("Ana Pérez");
    expect(text).toContain("¿Tenéis hueco el viernes?");
    // Winter in the Canaries is UTC: 09:05.
    expect(text).toContain("09:05");
    expect(html).toContain(`href="/dashboard/whatsapp?c=${ID}"`);
  });

  test("the selected one is marked as the current", () => {
    expect(list({ selectedId: ID })).toContain('aria-current="true"');
    expect(list({ selectedId: null })).not.toContain("aria-current");
  });

  test("unread shows the count, said in words for a screen reader; waiting without unread shows a dot", () => {
    const unread = list({
      conversations: [
        conversation({
          unreadCount: 3,
          unansweredSince: "2026-12-10T09:05:00+00:00",
        }),
      ],
    });
    expect(textOf(unread)).toContain("3");
    expect(unread).toContain('aria-label="3 mensajes sin leer"');
    expect(unread).toContain("font-semibold");
    const waiting = list({
      conversations: [
        conversation({ unansweredSince: "2026-12-10T09:05:00+00:00" }),
      ],
    });
    expect(waiting).toContain('aria-label="Esperando respuesta"');
    const calm = list();
    expect(calm).not.toContain("Esperando respuesta");
    expect(calm).not.toContain("sin leer");
  });

  test("a line the team wrote is marked as hers to read: «Tú:»", () => {
    const html = list({
      conversations: [
        conversation({ lastMessageDirection: "out", preview: "Sí, a las 10." }),
      ],
    });
    expect(textOf(html)).toContain("Tú: Sí, a las 10.");
  });

  test("a conversation with no line says so", () => {
    const html = list({ conversations: [conversation({ preview: "" })] });
    expect(textOf(html)).toContain("Sin mensajes");
  });

  test("a name and a line that are markup are text", () => {
    const html = list({
      conversations: [
        conversation({
          displayName: `<img src=x onerror=alert(1)>`,
          preview: `<script>alert(1)</script>`,
        }),
      ],
    });
    expect(tagsOf(html).has("img")).toBe(false);
    expect(tagsOf(html).has("script")).toBe(false);
    expect(hasAttribute(html, "onerror")).toBe(false);
    expect(textOf(html)).toContain("<script>alert(1)</script>");
  });
});

describe("when there is nothing to show", () => {
  test("each filter has its own words, and a search has its own", () => {
    const none = { conversations: [] as ConversationSummary[] };
    expect(textOf(list({ ...none, filter: "unanswered" }))).toContain(
      "No hay conversaciones sin responder",
    );
    expect(textOf(list({ ...none, filter: "all" }))).toContain(
      "Todavía no ha escrito nadie",
    );
    expect(textOf(list({ ...none, filter: "closed" }))).toContain(
      "No hay conversaciones cerradas",
    );
    expect(textOf(list({ ...none, search: "zzz" }))).toContain(
      "Ninguna conversación coincide",
    );
  });

  test("loading is not «nothing»: no empty-state words while the first read is on its way", () => {
    const html = list({ status: "loading", conversations: [] });
    expect(html).toContain('aria-busy="true"');
    expect(textOf(html)).not.toContain("No hay conversaciones");
  });

  test("a read that failed says so with a way to try again, never an empty list", () => {
    const html = list({ status: "failed", conversations: [] });
    expect(textOf(html)).toContain("Reintentar");
    expect(textOf(html)).not.toContain("No hay conversaciones");
  });

  test("a session that ended says so", () => {
    const html = list({ status: "denied", conversations: [] });
    expect(html).toContain('role="alert"');
    expect(textOf(html)).toContain("Tu sesión ha terminado");
  });
});

describe("pages and a failed refresh", () => {
  test("«load more» only when there are more, and a failure to load them is said", () => {
    expect(textOf(list())).not.toContain("Cargar más");
    expect(textOf(list({ hasMore: true }))).toContain("Cargar más");
    expect(textOf(list({ hasMore: true, loadMoreFailed: true }))).toContain(
      "No se han podido cargar más",
    );
  });

  test("a refresh that failed while the list is on screen keeps it and says so", () => {
    const html = list({ refreshFailed: true });
    expect(textOf(html)).toContain("Ana Pérez");
    expect(textOf(html)).toContain("No se ha podido actualizar la lista");
  });
});
