import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * What the WhatsApp inbox and the agent may print to the log, read from the
 * SOURCE. The tables of both hold what clients wrote, what an administrator
 * typed to try the agent and snapshots of a real contact's bookings. PostgREST
 * puts the row it refused in an error's `details` ("Failing row contains
 * (...)"), and the platform's console, and the error monitor's breadcrumbs
 * after it, keep whatever is printed. So a `console.error` or `console.warn`
 * never gets an error OBJECT: it gets its `.message`, or the object through
 * `loggable` (`safe-log.ts`: the code and the message, cut), or `messageOf`.
 *
 * THIS IS A REMINDER, NOT THE BARRIER: it reads the arguments of each call for
 * a bare `error`, `err` or `x.error`. A value that holds an error under
 * another name, or a call made through a helper, is not seen.
 *
 * WHAT IT DOES NOT SCAN: `app/api/webhooks/whatsapp/route.ts`. Its older
 * prints (the template reviews, the opt-outs, the unreachable flags) predate
 * the inbox and print the error as it came; the block the inbox added to it is
 * written the safe way and `store.ts`, which it calls, is scanned.
 */

const ROOT = join(import.meta.dir, "..", "..", "..");

const SCANNED = [
  "app/lib/whatsapp/agent",
  "app/lib/whatsapp/inbox",
  "app/lib/whatsapp/safe-log.ts",
  "app/api/dashboard/whatsapp",
  "app/api/dashboard/whatsapp-agent",
  "app/api/cron/whatsapp-inbox",
  "app/actions/whatsapp-inbox.ts",
  "app/actions/whatsapp-agent.ts",
];

const isSource = (name: string) =>
  /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.startsWith(".");

function sources(path: string): string[] {
  const entries = readdirSync(path, { withFileTypes: true });
  return entries.flatMap((entry) => {
    const next = join(path, entry.name);
    if (entry.isDirectory()) return sources(next);
    return isSource(entry.name) ? [next] : [];
  });
}

function filesOf(entry: string): string[] {
  const path = join(ROOT, entry);
  return /\.tsx?$/.test(entry) ? [path] : sources(path);
}

/** The code of a file without its comments (what they say is not a call). */
function withoutComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

type Mode =
  | { kind: "code"; parens: number; braces: number }
  | { kind: "text"; quote: string }
  | { kind: "template" };

/**
 * The arguments of the call whose `(` is just before `start`, as CODE: the
 * contents of strings and of the text parts of template literals are dropped,
 * and a `${ ... }` is kept as `( ... )`.
 */
function argumentsOf(source: string, start: number): string {
  let out = "";
  const modes: Mode[] = [{ kind: "code", parens: 1, braces: 0 }];
  for (let i = start; i < source.length; i++) {
    const mode = modes[modes.length - 1]!;
    const ch = source[i]!;
    if (mode.kind === "text") {
      if (ch === "\\") i++;
      else if (ch === mode.quote) modes.pop();
      continue;
    }
    if (mode.kind === "template") {
      if (ch === "\\") i++;
      else if (ch === "`") modes.pop();
      else if (ch === "$" && source[i + 1] === "{") {
        modes.push({ kind: "code", parens: 0, braces: 1 });
        out += " (";
        i++;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      modes.push({ kind: "text", quote: ch });
      continue;
    }
    if (ch === "`") {
      modes.push({ kind: "template" });
      continue;
    }
    if (ch === "(") mode.parens++;
    else if (ch === ")") {
      mode.parens--;
      if (mode.parens === 0 && modes.length === 1) return out;
    } else if (ch === "{") mode.braces++;
    else if (ch === "}") {
      mode.braces--;
      if (mode.braces === 0 && modes.length > 1) {
        modes.pop();
        out += ") ";
        continue;
      }
    }
    out += ch;
  }
  return out;
}

/** The arguments of every `console.error(` and `console.warn(` of a source. */
export function consoleArguments(source: string): string[] {
  const code = withoutComments(source);
  return [...code.matchAll(/\bconsole\.(?:error|warn)\(/g)].map((call) =>
    argumentsOf(code, call.index + call[0].length),
  );
}

/** `text` without every call to one of `names`, arguments included. */
function withoutCalls(text: string, names: string[]): string {
  let rest = text;
  for (;;) {
    const found = new RegExp(`\\b(?:${names.join("|")})\\s*\\(`).exec(rest);
    if (!found) return rest;
    let depth = 1;
    let end = found.index + found[0].length;
    while (end < rest.length && depth > 0) {
      if (rest[end] === "(") depth++;
      else if (rest[end] === ")") depth--;
      end++;
    }
    rest = `${rest.slice(0, found.index)} ${rest.slice(end)}`;
  }
}

const BARE = new Set(["error", "err", "detail", "details", "hint", "cause"]);

/**
 * The names in the arguments of a call that stand for a whole error or for the
 * parts of one that carry a row: `error`, `err`, `detail`, `details`, `hint`,
 * `cause` or anything ending in one of them, once the safe ways of printing
 * are taken out (`loggable(...)`, `messageOf(...)`, `x.message`, `x instanceof`)
 * and the failure KEY of the door (`run.error`: `failed`, `timeout`, ...).
 */
export function bareErrors(args: string): string[] {
  const text = withoutCalls(args, ["loggable", "messageOf"])
    .replace(/\b(?:error|err)\s+instanceof\b/g, " ")
    .replace(/\brun\.error\b/g, " ");
  const names = text.match(/[A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*)*/g) ?? [];
  return names.filter((name) => {
    const last = name.split(/\??\./).pop()!;
    return BARE.has(last);
  });
}

describe("the scan means something", () => {
  test("it reads the arguments of a call through strings, templates and nested calls", () => {
    const [first, second] = consoleArguments(`
      console.error("[x] it said (this)", error, \`and \${a.b(c)} ok\`);
      console.warn(
        \`[x] \${run.error}\`,
        // a comment with console.error(err) in it
        loggable(err),
      );
    `);
    expect(first).toContain("error");
    expect(first).not.toContain("this");
    expect(second).toContain("loggable(err)");
    expect(consoleArguments("console.log(error)")).toEqual([]);
  });

  test("a bare error is found; the safe ways of printing one are not", () => {
    const flagged = [
      `"x", error`,
      `"x", err`,
      `"x", archived.error`,
      `"x", [error.message, error.detail]`,
      "`x ${err}`",
      `"x", error instanceof Broke ? error : err`,
    ];
    for (const args of flagged) {
      const [found] = consoleArguments(`console.error(${args})`);
      expect({ args, bare: bareErrors(found!).length > 0 }).toEqual({
        args,
        bare: true,
      });
    }
    const safe = [
      `"x", loggable(error)`,
      `"x", error.message`,
      `"x", error?.message ?? "none"`,
      `"x", err instanceof Error ? err.message : "unknown error"`,
      `"x", found.error.message`,
      `"x", messageOf(err)`,
      `"x", error instanceof Broke ? [error.message, loggable(error.detail)] : loggable(error)`,
      "`x (${run.error})`",
      `"x", moveError.message`,
    ];
    for (const args of safe) {
      const [found] = consoleArguments(`console.error(${args})`);
      expect({ args, bare: bareErrors(found!) }).toEqual({ args, bare: [] });
    }
  });
});

describe("no log line of the inbox or the agent prints an error as it came", () => {
  const files = SCANNED.flatMap(filesOf).sort();

  test("it reads the inbox, the agent, their routes and their actions", () => {
    const names = files.map((file) => relative(ROOT, file));
    for (const expected of [
      "app/lib/whatsapp/agent/admin-call.ts",
      "app/lib/whatsapp/agent/playground.ts",
      "app/lib/whatsapp/inbox/admin-call.ts",
      "app/lib/whatsapp/inbox/store.ts",
      "app/api/dashboard/whatsapp-agent/turn/route.ts",
      "app/api/dashboard/whatsapp/_shared.ts",
    ]) {
      expect(names).toContain(expected);
    }
    const calls = files.flatMap((file) =>
      consoleArguments(readFileSync(file, "utf8")),
    );
    expect(calls.length).toBeGreaterThan(40);
  });

  test("every console.error and console.warn gets a message, a code or `loggable`, never the error itself", () => {
    const offenders = files.flatMap((file) => {
      const source = readFileSync(file, "utf8");
      return consoleArguments(source).flatMap((args) => {
        const bare = bareErrors(args);
        return bare.length > 0
          ? [{ file: relative(ROOT, file), bare, args: args.trim() }]
          : [];
      });
    });
    expect(offenders).toEqual([]);
  });
});
