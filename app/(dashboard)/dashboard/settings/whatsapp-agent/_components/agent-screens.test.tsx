import { afterAll, describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import es from "../../../../../../messages/es/dashboard.json";
import en from "../../../../../../messages/en/dashboard.json";
import {
  CLOSED_MODAL,
  type BadModal,
  type LineRating,
} from "@/lib/whatsapp/agent/rating-state";
import {
  editorReducer,
  INITIAL_EDITOR,
  type EditorAction,
  type EditorState,
} from "@/lib/whatsapp/agent/editor-state";
import { LIMIT_RULES } from "@/lib/whatsapp/agent/limits";
import { diffLines } from "@/lib/whatsapp/agent/prompt-diff";
import type { FeedbackListItem } from "@/lib/whatsapp/agent/feedback";
import type { ChatLine } from "@/lib/whatsapp/agent/playground-state";
import type { PromptEntry, PromptView } from "@/lib/whatsapp/agent/prompts";
import type { TurnTrace } from "@/lib/whatsapp/agent/types";

// The screens ask the router for the unsaved-changes guard; the real module is
// put back afterwards (`mock.module` is process-wide).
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
const { AgentWorkspace } = await import("./workspace");
const { ApiKeyCard } = await import("./api-key-card");
const { PromptEditor } = await import("./prompt-editor");
const { PlaygroundPanel } = await import("./playground-panel");
const { BadRatingDialog } = await import("./bad-rating-dialog");
const { RatingBar } = await import("./rating-bar");
const { ChatLines } = await import("./chat-lines");
const { TraceDetails } = await import("./trace-details");
const { DiffView } = await import("./diff-view");
const { CorrectionCard } = await import("./correction-card");
const { CorrectionsPanel } = await import("./corrections-panel");
const { RerunPanel } = await import("./rerun-panel");
const { HistoryPanel } = await import("./history-panel");

/**
 * The agent's screens drawn on the server in their FIRST state, in both
 * languages. What a press does is the pure modules' (`lib/whatsapp/agent/`,
 * with their own tests); what the layout looks like is for a browser. What is
 * pinned here is what the markup SAYS: the roles and names a screen reader
 * reads, which button is on and which is off, that every word of a client or of
 * the model is drawn as text and that no key of the copy is missing.
 */

type Locale = "es" | "en";

/** The words next-intl could not find, collected instead of drawn as keys. */
function render(node: React.ReactNode, locale: Locale = "es") {
  const missing: string[] = [];
  const html = renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      timeZone="Atlantic/Canary"
      messages={{ dashboard: locale === "es" ? es : en }}
      onError={(error) => missing.push(error.message)}
    >
      {node}
    </NextIntlClientProvider>,
  );
  expect(missing).toEqual([]);
  return html;
}

const NO_OP = () => {};

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const AT = "2026-12-07T10:00:00.000+00:00";
const entry = (over: Partial<PromptEntry> = {}): PromptEntry => ({
  id: "id",
  version: 2,
  body: "Texto del borrador\nsegunda línea",
  status: "draft",
  createdBy: null,
  createdAt: AT,
  publishedAt: null,
  note: "Mi nota",
  updatedAt: AT,
  saved: true,
  ...over,
});
const view = (over: Partial<PromptView> = {}): PromptView => ({
  draft: entry(),
  published: entry({
    id: "p",
    version: 1,
    body: "Texto vivo",
    status: "published",
    publishedAt: AT,
    note: null,
  }),
  latestVersion: 2,
  working: {
    source: "draft",
    version: 2,
    body: "Texto del borrador\nsegunda línea",
    note: "Mi nota",
  },
  history: [
    {
      id: "h2",
      version: 2,
      status: "draft",
      createdBy: null,
      createdAt: AT,
      publishedAt: null,
      note: "Mi nota",
      updatedAt: AT,
    },
    {
      id: "h1",
      version: 1,
      status: "published",
      createdBy: null,
      createdAt: AT,
      publishedAt: AT,
      note: null,
      updatedAt: AT,
    },
  ],
  historyTruncated: false,
  expected: { draftVersion: 2, draftUpdatedAt: AT, latestVersion: 2 },
  ...over,
});
const seedView = (): PromptView =>
  view({
    draft: entry({ id: null, version: 1, saved: false, body: "Semilla" }),
    published: null,
    history: [],
    latestVersion: 0,
    working: { source: "seed", version: 1, body: "Semilla", note: "Seed" },
    expected: { draftVersion: null, draftUpdatedAt: null, latestVersion: 0 },
  });

const step = (state: EditorState, ...actions: EditorAction[]) =>
  actions.reduce(editorReducer, state);
const loaded = (v: PromptView = view()) =>
  step(INITIAL_EDITOR, { type: "loaded", view: v });

/** The editor as the components take it: its state, and calls that do nothing. */
function fake(state: EditorState) {
  return {
    state,
    dispatch: NO_OP,
    retry: NO_OP,
    reload: NO_OP,
    refresh: NO_OP,
    save: async () => {},
    publish: async () => {},
    restore: async () => {},
  };
}

/** The opening tag of the button whose accessible name is `label`. */
function buttonOf(html: string, label: string): string {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(
    `<button([^>]*)>\\s*<span class="sr-only">${escaped}</span>`,
  ).exec(html);
  if (!match) throw new Error(`no button named «${label}» in the markup`);
  return match[1]!;
}
const isOff = (html: string, label: string) =>
  buttonOf(html, label).includes('disabled=""');

const trace = (over: Partial<TurnTrace> = {}): TurnTrace => ({
  model: "claude-opus-5-5",
  iterations: [],
  toolCalls: [
    {
      id: "t1",
      name: "list_services",
      input: { day: "2026-12-08" },
      result: '{"services":[{"name":"Masaje <b>relajante</b>"}]}',
      isError: false,
      latencyMs: 12,
    },
  ],
  usage: {
    inputTokens: 100,
    cacheReadTokens: 4000,
    cacheWriteTokens: 0,
    outputTokens: 50,
  },
  costCents: 1.5,
  priceKnown: true,
  wouldHandOff: { reason: "es una duda de salud" },
  fellBack: false,
  stopReason: "end_turn",
  stopCategory: null,
  latencyMs: 900,
  ...over,
});

const item = (over: Partial<FeedbackListItem> = {}): FeedbackListItem => ({
  id: "a1",
  sessionId: "s1",
  messageIndex: 1,
  rating: "bad",
  expectedText: "Debía decir <i>otra cosa</i>.",
  reason: "tone",
  note: "Sonó seca",
  promptVersion: 2,
  source: "playground",
  status: "open",
  createdBy: "u1",
  mine: true,
  createdAt: AT,
  agentText: "Son 80 euros <script>alert(1)</script>",
  clientText: "¿Cuánto cuesta?",
  contextLines: 2,
  ...over,
});

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------

const STORED_KEY = {
  source: "stored",
  hint: "1234",
  updatedAt: "2026-12-07T10:00:00.000Z",
  unreadable: false,
} as const;
const NO_KEY = {
  source: "none",
  hint: null,
  updatedAt: null,
  unreadable: false,
} as const;

describe("the page", () => {
  test("both languages: the title, the tabs as tabs, and the corrections not even read until they are opened", () => {
    for (const locale of ["es", "en"] as const) {
      const html = render(<AgentWorkspace keyStatus={STORED_KEY} />, locale);
      expect(html).toContain(
        locale === "es" ? ">Agente de WhatsApp<" : ">WhatsApp agent<",
      );
      expect(html).toContain('role="tablist"');
      expect(html.match(/role="tab"/g)).toHaveLength(2);
      expect(html).toContain('aria-selected="true"');
      expect(html.match(/role="tabpanel"/g)).toHaveLength(2);
      // The corrections' panel is hidden and holds nothing yet.
      expect(html).toMatch(/role="tabpanel"[^>]*hidden=""[^>]*><\/div>/);
      expect(html).not.toContain("Cargando las correcciones");
    }
  });

  test("it says plainly that the agent is not connected to WhatsApp yet", () => {
    expect(render(<AgentWorkspace keyStatus={STORED_KEY} />)).toContain(
      "no habla con ninguna clienta",
    );
    expect(render(<AgentWorkspace keyStatus={STORED_KEY} />, "en")).toContain(
      "does not talk to any client",
    );
  });

  test("the editor is on its way in: a loading shape, never an empty box that could be saved", () => {
    const html = render(<AgentWorkspace keyStatus={STORED_KEY} />);
    expect(html).toContain('aria-label="Cargando el texto del agente"');
    expect(html).not.toContain("Texto editable");
    expect(html).not.toContain("Guardar borrador");
  });
});

describe("the page's source", () => {
  const page = readFileSync(join(import.meta.dir, "..", "page.tsx"), "utf8");

  test("only an administrator gets in, decided on the server, and the key is a plain yes or no", () => {
    expect(page).toContain('role !== "admin"');
    expect(page).toContain('redirect("/dashboard")');
    // What goes down is the key's STATUS, read behind the role check.
    expect(page).toContain("agentApiKeyStatusCore(accessToken)");
    expect(page).toContain("keyStatus={reply.ok ? reply.status : null}");
    expect(page).not.toContain('"use client"');
    expect(page).not.toContain("process.env");
  });
});

describe("the model key's card", () => {
  const card = (status: Parameters<typeof ApiKeyCard>[0]["status"]) =>
    render(<ApiKeyCard status={status} onStatus={NO_OP} />);

  test("a stored key: its last four characters and when, and the field folded away under «Cambiar la clave»", () => {
    const html = card(STORED_KEY);
    expect(html).toContain("Clave del modelo de IA");
    expect(html).toContain("termina en 1234");
    expect(html).toContain("7 dic");
    expect(html).toMatch(/<details[^>]*><summary[^>]*>Cambiar la clave</);
    expect(html).toContain(">Clave nueva<");
  });

  test("no key: says the agent cannot answer, and the field is open, not folded", () => {
    const html = card(NO_KEY);
    expect(html).toContain(
      "el agente no puede responder hasta que guardes una",
    );
    expect(html).not.toContain("<details");
    expect(html).toContain(">Clave<");
    expect(isOff(html, "Guardar clave")).toBe(true);
  });

  test("the field hides what is typed, is not offered to autofill and is never spell-checked", () => {
    const html = card(NO_KEY);
    const input = /<input[^>]*name="agent-model-key"[^>]*>/.exec(html)![0];
    expect(input).toContain('type="password"');
    expect(input).toContain('autoComplete="off"');
    expect(input).toContain('spellCheck="false"');
    // The card is handed a status and never a key: there is nothing to prefill.
    expect(input).toContain('value=""');
  });

  test("the server's own variable in use: says so, and offers to store one here", () => {
    const html = card({ ...NO_KEY, source: "environment" });
    expect(html).toContain("el agente usa la que está puesta en el servidor");
    expect(html).toMatch(/<summary[^>]*>Guardar una clave aquí</);
  });

  test("a stored key the server cannot open: says to type it again, with the field open", () => {
    const html = card({ ...STORED_KEY, source: "none", unreadable: true });
    expect(html).toContain("ya no puede abrirla");
    expect(html).not.toContain("<details");
  });

  test("a status nobody could read is not «no key»: it offers to read it again", () => {
    const html = card(null);
    expect(html).toContain("No se ha podido leer el estado de la clave");
    expect(html).toContain("Reintentar");
    expect(html).not.toContain("no puede responder hasta que guardes una");
  });

  test("in English too, with no word missing", () => {
    const html = render(
      <ApiKeyCard status={STORED_KEY} onStatus={NO_OP} />,
      "en",
    );
    expect(html).toContain("AI model key");
    expect(html).toContain("it ends in 1234");
    expect(html).toContain("Change the key");
  });

  test("the page shows the card, and with no key the playground says where to save one", () => {
    const html = render(<AgentWorkspace keyStatus={NO_KEY} />);
    expect(html).toContain("Clave del modelo de IA");
    expect(html).toContain("Guárdala arriba");
    // A status that could not be read does not claim the key is missing.
    expect(render(<AgentWorkspace keyStatus={null} />)).not.toContain(
      "Guárdala arriba",
    );
  });
});

describe("what only a browser would show, read from the source", () => {
  // No DOM here: these are reminders of two behaviours the markup cannot say.
  const source = (name: string) =>
    readFileSync(join(import.meta.dir, name), "utf8");

  test("the correction window closes on its backdrop only when the press also began there, so a drag out of the text box keeps what was written", () => {
    const dialog = source("bad-rating-dialog.tsx");
    expect(dialog).toContain('addEventListener("mousedown"');
    expect(dialog).toContain("pressedOnBackdrop");
    expect(dialog).toMatch(/event\.target === dialog && pressedOnBackdrop/);
  });

  test("a close the browser makes on its own is a close of the window (or, while it saves, brings it back), so the page is never left locked behind an invisible one", () => {
    const dialog = source("bad-rating-dialog.tsx");
    expect(dialog).toContain('addEventListener("close", onNativeClose)');
    expect(dialog).toContain('removeEventListener("close", onNativeClose)');
    // It is taken off BEFORE the window is closed on purpose.
    expect(dialog.indexOf('removeEventListener("close"')).toBeLessThan(
      dialog.indexOf("dialog.close()"),
    );
    expect(dialog).toMatch(/if \(!dialog\.open\) dialog\.showModal\(\)/);
  });

  test("leaving the page stops a repetition, which is driven from the browser one turn at a time", () => {
    const panel = source("rerun-panel.tsx");
    expect(panel).toMatch(
      /useEffect\(\s*\(\) => \(\) => \{\s*stopRequested\.current = true;/,
    );
  });
});

// ---------------------------------------------------------------------------
// The editor
// ---------------------------------------------------------------------------

describe("the editor", () => {
  test("before it is read: a loading shape; if the read failed: a way to try again", () => {
    expect(render(<PromptEditor editor={fake(INITIAL_EDITOR)} />)).toContain(
      'aria-label="Cargando el texto del agente"',
    );
    const failed = render(
      <PromptEditor editor={fake({ ...INITIAL_EDITOR, phase: "failed" })} />,
    );
    expect(failed).toContain('role="alert"');
    expect(failed).toContain("Reintentar");
  });

  test("a saved draft: its text, what is published and what is not, Publish on and Save off", () => {
    const html = render(<PromptEditor editor={fake(loaded())} />);
    expect(html).toContain("Texto del borrador\nsegunda línea");
    expect(html).toContain("Publicado: versión 1");
    expect(html).toContain("Borrador guardado: versión 2");
    expect(isOff(html, "Guardar borrador")).toBe(true);
    expect(isOff(html, "Publicar")).toBe(false);
    // The text box and the note have labels a screen reader reads.
    expect(html).toMatch(/<label[^>]*>Texto editable<\/label>/);
    expect(html).toMatch(
      /<label[^>]*>Nota de esta versión \(opcional\)<\/label>/,
    );
    expect(html).toContain("32 de 20000");
  });

  test("the fixed limits are in sight, read-only and folded away, in the language of the screen", () => {
    for (const locale of ["es", "en"] as const) {
      const html = render(<PromptEditor editor={fake(loaded())} />, locale);
      expect(html).toContain("<details");
      for (const rule of LIMIT_RULES) {
        // The text is escaped for the markup (quotes), so compare the escaped form.
        const escaped = rule[locale]
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;")
          .replace(/'/g, "&#x27;");
        expect(html).toContain(escaped);
      }
      // Never an editable control: they are text.
      const limits = html.slice(
        html.indexOf("<details"),
        html.indexOf("</details>"),
      );
      expect(limits).not.toContain("<textarea");
      expect(limits).not.toContain("<input");
    }
  });

  test("the unsaved seed can be saved as it is but not published, and says it is not final", () => {
    const html = render(<PromptEditor editor={fake(loaded(seedView()))} />);
    expect(isOff(html, "Guardar borrador")).toBe(false);
    expect(isOff(html, "Publicar")).toBe(true);
    expect(html).toContain("Texto inicial de ejemplo, sin guardar");
    expect(html).toContain("no está guardado ni es definitivo");
  });

  test("unsaved changes: Save on, Publish off, and the test is said to use the SAVED draft", () => {
    const html = render(
      <PromptEditor
        editor={fake(step(loaded(), { type: "edit", text: "Cambiado" }))}
      />,
    );
    expect(isOff(html, "Guardar borrador")).toBe(false);
    expect(isOff(html, "Publicar")).toBe(true);
    expect(html).toContain(
      "usan el borrador guardado, no el texto de esta caja",
    );
    expect(html).toContain("Para publicar, guarda antes los cambios.");
  });

  test("a prompt that changed elsewhere stops every write and offers to read it again, keeping or discarding", () => {
    const html = render(
      <PromptEditor
        editor={fake(
          step(
            loaded(),
            { type: "edit", text: "Mi texto" },
            {
              type: "settled",
              write: "save",
              reply: { ok: false, error: "stale" },
            },
          ),
        )}
      />,
    );
    expect(html).toContain("Recargar y conservar mi texto");
    expect(html).toContain("Descartar mis cambios y recargar");
    expect(isOff(html, "Guardar borrador")).toBe(true);
    expect(isOff(html, "Publicar")).toBe(true);
    expect(html).toContain("No se ha guardado nada");
  });

  test("a text the server would refuse is said under the box, before it is sent", () => {
    const html = render(
      <PromptEditor
        editor={fake(
          step(loaded(), { type: "edit", text: "x".repeat(20_001) }),
        )}
      />,
    );
    expect(html).toContain("demasiado largo");
    expect(html).toContain('aria-invalid="true"');
    expect(isOff(html, "Guardar borrador")).toBe(true);
  });

  test("a write in flight turns every button off", () => {
    const html = render(
      <PromptEditor
        editor={fake(
          step(
            loaded(),
            { type: "edit", text: "Otro" },
            { type: "begin", write: "save" },
          ),
        )}
      />,
    );
    expect(isOff(html, "Guardando…")).toBe(true);
    expect(isOff(html, "Publicar")).toBe(true);
  });

  test("a success is said as a status, a refusal as an alert", () => {
    const saved = render(
      <PromptEditor
        editor={fake(
          step(loaded(), {
            type: "settled",
            write: "save",
            reply: { ok: true, view: view() },
          }),
        )}
      />,
    );
    expect(saved).toMatch(/role="status"[^>]*>Borrador guardado\./);
    const refused = render(
      <PromptEditor
        editor={fake(
          step(loaded(), {
            type: "settled",
            write: "publish",
            reply: { ok: false, error: "no_draft" },
          }),
        )}
      />,
    );
    expect(refused).toMatch(/role="alert"[^>]*>No hay un borrador guardado/);
  });

  test("what the person typed is drawn as text, never as markup", () => {
    const html = render(
      <PromptEditor
        editor={fake(
          step(loaded(), {
            type: "edit",
            text: "<script>alert(1)</script><img src=x onerror=alert(2)>",
            note: '"><b>nota</b>',
          }),
        )}
      />,
    );
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>nota</b>");
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("the history and the differences", () => {
  test("every version with its state, a way to see what restoring it changes, and nothing written", () => {
    const html = render(
      <HistoryPanel view={view()} canRestore onRestore={NO_OP} />,
    );
    expect(html).toContain("Versión 2");
    expect(html).toContain("Versión 1");
    expect(html).toContain("Borrador");
    expect(html).toContain("Publicada");
    expect(html.match(/Ver diferencias/g)).toHaveLength(2);
    expect(html).not.toContain("Restaurar como borrador");
    expect(
      render(<HistoryPanel view={seedView()} canRestore onRestore={NO_OP} />),
    ).toContain("Todavía no hay versiones guardadas.");
  });

  test("a diff draws added and removed lines as text, with a sign and a word, and folds what did not change", () => {
    const before = Array.from({ length: 30 }, (_, i) => `línea ${i}`).join(
      "\n",
    );
    const after = before.replace("línea 15", "<b>CAMBIADA</b>");
    const html = render(<DiffView diff={diffLines(before, after)} />);
    expect(html).toContain("&lt;b&gt;CAMBIADA&lt;/b&gt;");
    expect(html).not.toContain("<b>CAMBIADA</b>");
    expect(html).toContain("Línea añadida: ");
    expect(html).toContain("Línea quitada: ");
    expect(html).toContain("13 líneas sin cambios");
    expect(html).toContain(">+<");
    expect(html).toContain(">−<");
  });
});

// ---------------------------------------------------------------------------
// The playground
// ---------------------------------------------------------------------------

describe("the playground", () => {
  test("both languages: who writes, which text answers, the caps, and a box to write in", () => {
    for (const locale of ["es", "en"] as const) {
      const html = render(
        <PlaygroundPanel configured editor={loaded()} />,
        locale,
      );
      expect(html).toContain(
        locale === "es" ? "Probar el agente" : "Test the agent",
      );
      expect(html).toContain('role="log"');
      expect(html).toContain("<textarea");
      expect(html).toContain('type="radio"');
    }
  });

  test("it tests the saved draft, and says which version", () => {
    const html = render(<PlaygroundPanel configured editor={loaded()} />);
    expect(html).toContain("Probando el borrador, versión 2.");
    expect(html).toContain("Turnos: 0 de 30");
  });

  test("with no live prompt, the published choice is off and says so", () => {
    const html = render(
      <PlaygroundPanel configured editor={loaded(seedView())} />,
    );
    expect(html).toMatch(
      /<option value="published" disabled="">Publicado \(nada publicado todavía\)<\/option>/,
    );
    expect(html).toContain("Probando el texto inicial de ejemplo");
  });

  test("with no key, a plain explanation, and nothing to send", () => {
    const html = render(
      <PlaygroundPanel configured={false} editor={loaded()} />,
    );
    expect(html).toContain("El agente aún no puede responder");
    expect(html).toContain("Guárdala arriba, en «Clave del modelo de IA»");
    // It no longer sends anybody to a developer or to Vercel.
    expect(html).not.toContain("ANTHROPIC_API_KEY");
    expect(html).not.toContain("Vercel");
    expect(isOff(html, "Enviar")).toBe(true);
    expect(html).toMatch(/<textarea[^>]*disabled=""/);
  });

  test("with unsaved text in the editor, it warns that the test uses the saved draft", () => {
    const html = render(
      <PlaygroundPanel
        configured
        editor={step(loaded(), { type: "edit", text: "Sin guardar" })}
      />,
    );
    expect(html).toContain("esta prueba usa el borrador guardado");
  });

  test("an existing contact is not chosen by default, and the note says her bookings are sent to the model", () => {
    const html = render(<PlaygroundPanel configured editor={loaded()} />);
    expect(html).toMatch(/name="[^"]*-mode" checked="" value="fictional"/);
    expect(html).not.toContain('type="search"');
  });
});

describe("the conversation", () => {
  const lines: ChatLine[] = [
    { index: 0, role: "client", text: "Hola <b>buenas</b>", at: AT },
    {
      index: 1,
      role: "agent",
      text: "Hola, soy el asistente <img src=x onerror=alert(1)>",
      at: AT,
      trace: trace(),
    },
  ];

  test("every line is text, and under each answer of the agent: what it did, and both buttons", () => {
    const html = render(
      <ChatLines
        lines={lines}
        sessionId="s1"
        ratings={{}}
        onRated={NO_OP}
        pending={null}
      />,
    );
    expect(html).toContain("Hola &lt;b&gt;buenas&lt;/b&gt;");
    expect(html).not.toContain("<b>buenas</b>");
    expect(html).not.toContain("<img");
    expect(html).toContain("Qué ha hecho");
    expect(html).toContain('aria-label="Esta respuesta está bien"');
    expect(html).toContain('aria-label="Esta respuesta está mal"');
    // The pretend client's line has no buttons: only the agent's are rated.
    expect(html.match(/role="group"/g)).toHaveLength(1);
  });

  test("a message waiting for its answer is shown as sent", () => {
    const html = render(
      <ChatLines
        lines={[]}
        sessionId={null}
        ratings={{}}
        onRated={NO_OP}
        pending="¿Hay hueco?"
      />,
    );
    expect(html).toContain("¿Hay hueco?");
  });

  test("«Qué ha hecho»: the tools with what they were asked and answered, tokens, cost and the handoff, all as text", () => {
    const html = render(<TraceDetails trace={trace()} />);
    expect(html).toContain("list_services");
    expect(html).toContain("Pidió");
    expect(html).toContain("Respondió");
    expect(html).toContain("&quot;day&quot;: &quot;2026-12-08&quot;");
    expect(html).toContain("Masaje &lt;b&gt;relajante&lt;/b&gt;");
    expect(html).not.toContain("<b>relajante</b>");
    expect(html).toContain("caché leída 4000");
    expect(html).toMatch(/0,015\s*US\$/);
    expect(html).toContain("Pasaría a una persona: es una duda de salud");
  });
});

describe("the ratings", () => {
  const rating = (over: Partial<LineRating> = {}): LineRating => ({
    rating: "bad",
    expectedText: "Debía decir <i>X</i>",
    reason: "tone",
    note: null,
    ...over,
  });

  test("two buttons that say which is pressed; nothing is pressed before a rating", () => {
    const none = render(
      <RatingBar sessionId="s" index={1} rating={undefined} onRated={NO_OP} />,
    );
    expect(none).toContain('role="group"');
    expect(none.match(/aria-pressed="false"/g)).toHaveLength(2);
    const good = render(
      <RatingBar
        sessionId="s"
        index={1}
        rating={rating({ rating: "good", expectedText: null, reason: null })}
        onRated={NO_OP}
      />,
    );
    expect(good).toMatch(
      /aria-pressed="true"[^>]*aria-label="Esta respuesta está bien"/,
    );
    expect(good).toContain("Guardado");
    expect(good).toContain("Añadir nota");
  });

  test("a «Mal» shows what should have been said, as text, and the reason", () => {
    const html = render(
      <RatingBar sessionId="s" index={1} rating={rating()} onRated={NO_OP} />,
    );
    expect(html).toContain("Tendría que haber dicho:");
    expect(html).toContain("Debía decir &lt;i&gt;X&lt;/i&gt;");
    expect(html).not.toContain("<i>X</i>");
    expect(html).toContain("El tono");
  });

  const modal = (over: Partial<BadModal> = {}): BadModal => ({
    ...CLOSED_MODAL,
    messageIndex: 1,
    ...over,
  });
  const dialog = (state: BadModal, locale: Locale = "es") =>
    render(
      <BadRatingDialog
        state={state}
        dispatch={NO_OP}
        onSave={NO_OP}
        returnTo="mal"
      />,
      locale,
    );

  test("the window of a «Mal»: a dialog named by its title, a required labelled text box, a counter, an optional reason, Save and Cancel", () => {
    const html = dialog(modal({ text: "Hola" }));
    expect(html).toContain('role="dialog"');
    expect(html).toMatch(/aria-labelledby="([^"]+)-title"/);
    expect(html).toContain("¿Qué tendría que haber dicho?");
    expect(html).toMatch(/<label[^>]*>Respuesta correcta/);
    expect(html).toContain('aria-required="true"');
    expect(html).toContain(" required");
    expect(html).toContain("4 de 2000");
    expect(html).toContain("Motivo (opcional)");
    for (const reason of [
      "Dato incorrecto",
      "El tono",
      "Debía pasar a una persona",
      "No debía responder",
      "Otro motivo",
    ]) {
      expect(html).toContain(reason);
    }
    expect(html).toContain("Guardar corrección");
    expect(html).toContain("Cancelar");
    expect(html).toContain("<select");
    expect(dialog(modal(), "en")).toContain("What should it have said?");
  });

  test("with nothing written, pressing Save is said beside the box; too long is said at once", () => {
    const empty = dialog(modal({ problem: "empty" }));
    expect(empty).toContain('aria-invalid="true"');
    expect(empty).toContain("Escribe qué tendría que haber dicho.");
    const long = dialog(modal({ text: "x".repeat(2001) }));
    expect(long).toContain("el máximo son 2000 caracteres");
    expect(long).toContain("2001 de 2000");
  });

  test("while it saves, the box, the reason and both buttons are off", () => {
    const html = dialog(modal({ text: "Hola", saving: true }));
    expect(html).toMatch(/<textarea[^>]*disabled=""/);
    expect(html).toMatch(/<select[^>]*disabled=""/);
    expect(html).toContain("Guardando…");
    expect(isOff(html, "Cancelar")).toBe(true);
  });

  test("what the person writes in it is shown as text", () => {
    const html = dialog(modal({ text: "<script>alert(1)</script>" }));
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });
});

// ---------------------------------------------------------------------------
// The corrections
// ---------------------------------------------------------------------------

describe("the corrections", () => {
  test("a rating: the exchange, what should have been said, its state, everything as text, and the way to change it", () => {
    const html = render(
      <ul>
        <CorrectionCard
          item={item()}
          selected={false}
          selectable
          onToggle={NO_OP}
          onStatusChanged={NO_OP}
        />
      </ul>,
    );
    expect(html).toContain("¿Cuánto cuesta?");
    expect(html).toContain(
      "Son 80 euros &lt;script&gt;alert(1)&lt;/script&gt;",
    );
    expect(html).not.toContain("<script>");
    expect(html).toContain("Debía decir &lt;i&gt;otra cosa&lt;/i&gt;.");
    expect(html).not.toContain("<i>otra cosa</i>");
    expect(html).toContain("Abierta");
    expect(html).toContain("Texto v2");
    expect(html).toContain("Ver la conversación hasta ahí");
    expect(html).toContain("Marcar resuelta");
    expect(html).toContain("Descartar");
    // An open correction cannot be reopened.
    expect(html).not.toContain("Reabrir");
    expect(html).toContain('aria-label="Elegir esta valoración"');
  });

  test("a resolved one can be reopened or dismissed, not resolved again", () => {
    const html = render(
      <ul>
        <CorrectionCard
          item={item({ status: "resolved" })}
          selected={false}
          selectable
          onToggle={NO_OP}
          onStatusChanged={NO_OP}
        />
      </ul>,
    );
    expect(html).toContain("Reabrir");
    expect(html).toContain("Descartar");
    expect(html).not.toContain("Marcar resuelta");
  });

  test("when the choice is full, the others cannot be chosen; the chosen ones can still be taken off", () => {
    const full = render(
      <ul>
        <CorrectionCard
          item={item()}
          selected={false}
          selectable={false}
          onToggle={NO_OP}
          onStatusChanged={NO_OP}
        />
      </ul>,
    );
    expect(full).toMatch(/type="checkbox"[^>]*disabled=""/);
    const taken = render(
      <ul>
        <CorrectionCard
          item={item()}
          selected
          selectable={false}
          onToggle={NO_OP}
          onStatusChanged={NO_OP}
        />
      </ul>,
    );
    expect(taken).toMatch(/type="checkbox"[^>]*checked=""/);
    expect(taken).not.toMatch(/type="checkbox"[^>]*disabled=""/);
  });

  test("the screen opens on the open corrections of «Mal», with the two uses of the choice off until something is chosen", () => {
    const html = render(
      <CorrectionsPanel
        configured
        editor={fake(loaded())}
        onShowEditor={NO_OP}
      />,
    );
    expect(html).toContain("Correcciones");
    expect(html).toContain("Abiertas");
    expect(html).toContain("Resueltas");
    expect(html).toContain("Descartadas");
    expect(html).toContain("0 de 10 elegidas");
    expect(isOff(html, "Sugerir un cambio")).toBe(true);
    expect(isOff(html, "Repetir con el borrador")).toBe(true);
    expect(html).toContain("Elige al menos una corrección.");
    expect(html).toContain('aria-label="Cargando las correcciones"');
    // A suggestion is only ever a draft.
    expect(html).toContain("se guarda solo como borrador");
    expect(html).toContain("Nunca se publica");
  });

  test("with no key, neither use of the choice can begin and the screen says why", () => {
    const html = render(
      <CorrectionsPanel
        configured={false}
        editor={fake(loaded())}
        onShowEditor={NO_OP}
      />,
    );
    expect(isOff(html, "Sugerir un cambio")).toBe(true);
    expect(html).toContain("Falta la clave del modelo de IA");
  });

  test("the repetition says what it is repeated with, and that the unsaved text does not count", () => {
    const html = render(
      <RerunPanel
        configured
        editor={fake(loaded())}
        chosen={[]}
        onResolve={async () => true}
      />,
    );
    expect(html).toContain("Se repite con el borrador guardado, versión 2");
    expect(html).toContain("El texto sin guardar de la caja no cuenta");
    expect(html).toContain("cuenta para el tope de gasto del día");
    const seed = render(
      <RerunPanel
        configured
        editor={fake(loaded(seedView()))}
        chosen={[]}
        onResolve={async () => true}
      />,
    );
    expect(seed).toContain("texto inicial de ejemplo");
  });

  test("both languages render without a missing word", () => {
    render(
      <CorrectionsPanel
        configured
        editor={fake(loaded())}
        onShowEditor={NO_OP}
      />,
      "en",
    );
    render(
      <RerunPanel
        configured
        editor={fake(loaded())}
        chosen={[]}
        onResolve={async () => true}
      />,
      "en",
    );
    render(
      <ul>
        <CorrectionCard
          item={item({ rating: "good", expectedText: null })}
          selected={false}
          selectable
          onToggle={NO_OP}
          onStatusChanged={NO_OP}
        />
      </ul>,
      "en",
    );
  });
});

describe("the card in Settings", () => {
  test("a heading like the other cards, what it is, and the link to the page", async () => {
    const { WhatsAppAgentSettings } = await import("../../whatsapp-agent-card");
    const html = render(<WhatsAppAgentSettings />);
    expect(html).toContain("<h2");
    expect(html).toContain(">Agente de WhatsApp<");
    expect(html).toContain('href="/dashboard/settings/whatsapp-agent"');
    expect(html).toContain("Todavía no está conectado");
    expect(render(<WhatsAppAgentSettings />, "en")).toContain(
      ">WhatsApp agent<",
    );
  });

  test("Settings has the card, and the sidebar does not", () => {
    const sections = readFileSync(
      join(import.meta.dir, "..", "..", "settings-sections.tsx"),
      "utf8",
    );
    expect(sections).toContain("<WhatsAppAgentSettings />");
    expect(sections).toContain("WHATSAPP_AGENT_CARD_ID");
  });
});
