import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SENTRY_DATA_COLLECTION } from "./sentry-data-collection";

/**
 * What the error monitor is allowed to take from a request. In the installed
 * SDK every one of these is ON unless it is set: the body of every incoming and
 * outgoing request, the cookies, the user, the text sent to a model, the query
 * of an address and the local variables of a stack frame. The WhatsApp inbox
 * and the agent send through those paths what a client wrote (the webhook's
 * body, the reply's text, the Graph API's body with her number), what an
 * administrator typed and a real contact's bookings (the model's request), and
 * the Privacy Policy presents Sentry as technical-error monitoring in Germany.
 *
 * The three configs read ONE object, so the answer is the same in the server,
 * in the edge and in the browser. The configs are not imported here: each calls
 * `Sentry.init` as it loads.
 */

const ROOT = join(import.meta.dir, "..", "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

describe("what the monitor does not collect", () => {
  test("no body of any request or response, in any direction", () => {
    // An omitted value collects them all: the empty list is what turns it off.
    expect(SENTRY_DATA_COLLECTION.httpBodies).toEqual([]);
  });

  test("no cookie, no user, no query of an address and no local variable of a frame", () => {
    expect(SENTRY_DATA_COLLECTION.cookies).toBe(false);
    expect(SENTRY_DATA_COLLECTION.userInfo).toBe(false);
    expect(SENTRY_DATA_COLLECTION.urlQueryParams).toBe(false);
    expect(SENTRY_DATA_COLLECTION.stackFrameVariables).toBe(false);
  });

  test("no text sent to or read from a model, no content of the MCP server, no data of a database call", () => {
    expect(SENTRY_DATA_COLLECTION.genAI).toEqual({
      inputs: false,
      outputs: false,
    });
    expect(SENTRY_DATA_COLLECTION.mcp).toEqual({
      inputs: false,
      outputs: false,
    });
    expect(SENTRY_DATA_COLLECTION.databaseQueryData).toBe(false);
  });
});

describe("every config of the monitor reads it", () => {
  const CONFIGS = [
    "sentry.server.config.ts",
    "sentry.edge.config.ts",
    "instrumentation-client.ts",
  ];

  test.each(CONFIGS)("%s", (path) => {
    const source = read(path);
    expect(source).toContain("dataCollection: SENTRY_DATA_COLLECTION");
    expect(source).toMatch(
      /import \{ SENTRY_DATA_COLLECTION \} from "\.\/app\/lib\/sentry-data-collection";/,
    );
    // Nothing of its own beside it: a second object would be read instead.
    expect(source.match(/dataCollection\s*:/g)).toHaveLength(1);
  });

  test("the object is data only: it imports types and nothing that runs", () => {
    const source = read("app/lib/sentry-data-collection.ts");
    const imports = source.match(/^import .*$/gm) ?? [];
    for (const line of imports) expect(line).toMatch(/^import type\b/);
  });
});
