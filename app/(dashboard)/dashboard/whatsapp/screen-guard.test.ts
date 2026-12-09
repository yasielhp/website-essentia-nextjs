import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * What the inbox's screen may and may not do, read from the SOURCE of every
 * file under it (and the menu's entry). The screen draws what strangers wrote
 * to the centre, health matters included, so these are rules about what it
 * must never do with it:
 *
 *  - NEVER MARKUP: nothing sets HTML, evaluates text, or writes to the
 *    document. A client's text, a file's name, Meta's reason are drawn as text
 *    nodes by React, which escapes them; the way to break that is to use the
 *    few APIs that do not, and none is used.
 *  - NO SCRIPT KEEPS A CONVERSATION: no local or session storage, no
 *    IndexedDB, no cookie written. Drafts and the filters live in the page's
 *    memory, and the open conversation's id in the address (so in the
 *    browser's history). WHAT THIS DOES NOT COVER: the browser's own HTTP cache
 *    may keep the files that were drawn (the pictures and sounds come from
 *    signed addresses, and whether the storage server tells the browser not to
 *    keep them has not been checked), and nothing here can see that.
 *  - NEVER THE DATABASE: no table, no function and no bucket of the inbox is
 *    named, and no module that holds the service key is loaded (only its TYPES
 *    are, and a type is erased). The screen reads through the routes and acts
 *    through the actions, which check who asks. (`inbox-writes.test.ts` holds
 *    the same line for the whole app; this one fails with a message that says
 *    which file of the screen did it.)
 *  - NEVER A LINK THE CLIENT CHOSE: a message's text is not linkified, and a
 *    new tab is opened with `noopener`.
 *  - NEVER AN UNCHECKED REQUEST: every call to the routes carries the session's
 *    token (`authFetch`); there is no bare `fetch`.
 */

const ROOT = join(import.meta.dir, "..", "..", "..", "..");
const SCREEN = import.meta.dir;
const TEST = /\.test\.tsx?$/;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !TEST.test(entry.name) ? [path] : [];
  });
}

/** The code of a file, without its comments (what they say about a rule is not a use of it). */
function code(path: string): string {
  return readFileSync(path, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

const FILES = [...sources(SCREEN), join(ROOT, "app/constants/nav.tsx")].map(
  (path) => ({ name: relative(ROOT, path), source: code(path) }),
);

/** Test support: only tests import them. */
const SUPPORT = /test-render\.tsx$|test-keys\.ts$/;
const PRODUCTION = FILES.filter((file) => !SUPPORT.test(file.name));

const offenders = (pattern: RegExp, files = PRODUCTION) =>
  files.filter((file) => pattern.test(file.source)).map((file) => file.name);

describe("the scan reads the screen", () => {
  test("it finds the files of the screen, its pure rules and the menu", () => {
    const names = PRODUCTION.map((file) => file.name);
    for (const expected of [
      "inbox-screen.tsx",
      "message-bubble.tsx",
      "media-attachment.tsx",
      "reply-box.tsx",
      "poller.ts",
      "api.ts",
      "nav.tsx",
    ]) {
      expect(names.some((name) => name.endsWith(expected))).toBe(true);
    }
    expect(PRODUCTION.length).toBeGreaterThan(25);
  });
});

describe("nothing a client wrote is ever markup", () => {
  test("no API that sets, evaluates or writes HTML or code", () => {
    expect(
      offenders(
        /dangerouslySetInnerHTML|\.innerHTML|\.outerHTML|insertAdjacentHTML|document\.write|\beval\s*\(|new Function\s*\(|\bsrcDoc\b|createContextualFragment/,
      ),
    ).toEqual([]);
  });

  test("no linkifying: a text is never searched for addresses to turn into links", () => {
    expect(
      offenders(/linkif|autolink|autoLink|urlRegex|https\?:\\\/\\\//i),
    ).toEqual([]);
  });

  test("a new tab is opened without the opener, and every blank target says noopener", () => {
    for (const file of PRODUCTION) {
      for (const call of file.source.matchAll(/window\.open\(([^)]*)\)/g)) {
        expect({
          file: file.name,
          noopener: /noopener/.test(call[1]!),
        }).toEqual({
          file: file.name,
          noopener: true,
        });
      }
      for (const tag of file.source.matchAll(
        /<[a-zA-Z][^>]*target=["']_blank["'][^>]*>/g,
      )) {
        expect({ file: file.name, noopener: /noopener/.test(tag[0]) }).toEqual({
          file: file.name,
          noopener: true,
        });
      }
    }
  });

  test("the answer of window.open is never read: a tab opened with noopener always answers null, so it says nothing", () => {
    expect(offenders(/=\s*window\.open\(/)).toEqual([]);
    expect(offenders(/\bopened\b\s*===\s*null/)).toEqual([]);
  });

  test("a picture is loaded lazily and without telling the file's host where the page is", () => {
    for (const file of PRODUCTION) {
      for (const tag of file.source.matchAll(/<img\b[^>]*>/g)) {
        expect({
          file: file.name,
          ok:
            /referrerPolicy="no-referrer"/.test(tag[0]) &&
            /loading="lazy"/.test(tag[0]),
        }).toEqual({
          file: file.name,
          ok: true,
        });
      }
    }
  });
});

describe("no script of the screen keeps a conversation in the browser", () => {
  test("no storage, no IndexedDB, no cookie written", () => {
    expect(
      offenders(
        /localStorage|sessionStorage|indexedDB|document\.cookie|cookieStore|caches\.open|serviceWorker/,
      ),
    ).toEqual([]);
  });
});

describe("the screen never touches the database", () => {
  test("no table, function or bucket of the inbox is named, and no `.rpc(` is called", () => {
    expect(
      offenders(
        /whatsapp_conversations|whatsapp_messages|record_whatsapp_inbound|whatsapp-media|\.rpc\s*[<(]/,
      ),
    ).toEqual([]);
  });

  test("no client of the database is made or imported", () => {
    expect(
      offenders(
        /@supabase\/|insforge(-admin|-public|-server)?["']|getAdminClient|createClient\s*\(/,
      ),
    ).toEqual([]);
  });

  test("a module of the inbox's server side is imported only for its TYPES", () => {
    const server =
      /from\s+["']@\/lib\/whatsapp\/inbox\/(read|send|state|store|media|admin-call|bucket|cursor)["']/;
    for (const file of PRODUCTION) {
      for (const line of file.source.split("\n")) {
        if (server.test(line) || /@\/lib\/whatsapp\/client["']/.test(line)) {
          expect({
            file: file.name,
            typeOnly: /^\s*(import|export)\s+type\b/.test(line),
          }).toEqual({
            file: file.name,
            typeOnly: true,
          });
        }
      }
    }
  });

  test("the imports that span several lines are caught too: a `type` before the braces, or the module is not from the list", () => {
    for (const file of PRODUCTION) {
      for (const m of file.source.matchAll(
        /\b(import|export)\s+(type\s+)?\{[^}]*\}\s+from\s+["']@\/lib\/whatsapp\/inbox\/(read|send|state|store|media|admin-call|bucket|cursor)["']/g,
      )) {
        expect({ file: file.name, typeOnly: Boolean(m[2]) }).toEqual({
          file: file.name,
          typeOnly: true,
        });
      }
    }
  });
});

describe("every request carries the session", () => {
  test("no bare `fetch(`: the reads go through `authFetch`, in one place", () => {
    expect(offenders(/(?<![\w.])fetch\s*\(/)).toEqual([]);
    const client = PRODUCTION.find((file) =>
      file.name.endsWith("_lib/client.ts"),
    )!;
    expect(client.source).toContain("authFetch(");
  });

  test("the actions are called with the token the browser holds", () => {
    const screen = PRODUCTION.find((file) =>
      file.name.endsWith("inbox-screen.tsx"),
    )!;
    for (const action of [
      "sendInboxReply",
      "sendInboxTemplate",
      "markInboxRead",
      "createPaymentLink",
    ]) {
      expect(screen.source).toMatch(
        new RegExp(`${action}\\(\\s*getAccessToken\\(\\)`),
      );
    }
  });
});

describe("opening a thread marks it, and a renewed wait marks it again", () => {
  test("the mark is sent once per `markKeyOf` (which carries the wait), with the last message of hers drawn", () => {
    const screen = PRODUCTION.find((file) =>
      file.name.endsWith("inbox-screen.tsx"),
    )!;
    expect(screen.source).toContain("markKeyOf(");
    expect(screen.source).toContain("seenMessageId");
    // The key of the first build (the conversation and `seenAt` only) never
    // changed when a message with an older time renewed the wait.
    expect(screen.source).not.toMatch(/`\$\{selectedId\}\|\$\{seenAt\}`/);
  });
});

describe("the components of the screen run in the browser", () => {
  test("every component file but the template's slot opens with the directive", () => {
    const components = PRODUCTION.filter(
      (file) =>
        file.name.includes("/_components/") && file.name.endsWith(".tsx"),
    );
    expect(components.length).toBeGreaterThan(6);
    for (const file of components) {
      if (file.name.endsWith("template-slot.tsx")) continue;
      const raw = readFileSync(join(ROOT, file.name), "utf8");
      expect({
        file: file.name,
        client: /^\s*["']use client["']/m.test(raw),
      }).toEqual({
        file: file.name,
        client: true,
      });
    }
  });
});
