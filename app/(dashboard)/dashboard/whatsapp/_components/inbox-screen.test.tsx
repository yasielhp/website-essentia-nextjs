import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { render, textOf } from "./test-render";

/**
 * The whole screen, drawn once to markup with the router replaced: what a
 * visitor sees before anything has been read. It proves the pieces fit (the
 * provider, the hooks and the components agree on their props and on their
 * keys of copy), that the address decides which column a phone shows, and
 * that nothing is read, sent or stored just by drawing it (effects do not run
 * in a static render, so no request is made).
 */

let search = "";
const real = { navigation: { ...(await import("next/navigation")) } };
mock.module("next/navigation", () => ({
  ...real.navigation,
  useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }),
  useSearchParams: () => new URLSearchParams(search),
}));
afterAll(() => {
  mock.module("next/navigation", () => real.navigation);
});

let InboxScreen: typeof import("./inbox-screen").InboxScreen;
beforeAll(async () => {
  ({ InboxScreen } = await import("./inbox-screen"));
});

const ID = "3f1c2b8e-5a47-4d0e-9a52-7b6f0c1d2e34";

describe("the screen before anything is read", () => {
  test("with no conversation open: the list is the column, and the other side says to choose one", () => {
    search = "";
    const html = render(<InboxScreen />);
    const text = textOf(html);
    expect(text).toContain("WhatsApp");
    expect(html).toContain('aria-label="Filtrar conversaciones"');
    expect(text).toContain("Elige una conversación");
    // On a phone the list shows and the thread does not: the list is not
    // hidden, the other column is.
    expect(html).toMatch(
      /<section aria-label="Conversaciones"[^>]*class="[^"]*\bflex\b[^"]*"/,
    );
    expect(html).not.toMatch(
      /<section aria-label="Conversaciones"[^>]*class="[^"]*\bhidden\b/,
    );
  });

  test("with one open (`?c=`): a phone shows the thread and hides the list", () => {
    search = `c=${ID}`;
    const html = render(<InboxScreen />);
    expect(html).toMatch(
      /<section aria-label="Conversaciones"[^>]*class="[^"]*\bhidden\b/,
    );
    expect(textOf(html)).toContain("Cargando mensajes");
    expect(textOf(html)).not.toContain("Elige una conversación");
  });

  test("an address that is not an id opens nothing", () => {
    search = "c=../../etc/passwd";
    expect(textOf(render(<InboxScreen />))).toContain("Elige una conversación");
    search = "c=" + encodeURIComponent(`${ID}&x=1`);
    expect(textOf(render(<InboxScreen />))).toContain("Elige una conversación");
  });

  test("in English, in the dashboard's own words", () => {
    search = "";
    const html = render(<InboxScreen />, "en");
    const text = textOf(html);
    expect(html).toContain('aria-label="Filter conversations"');
    expect(text).toContain("Choose a conversation");
  });
});
