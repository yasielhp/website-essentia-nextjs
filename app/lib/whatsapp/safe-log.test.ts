import { describe, expect, test } from "bun:test";
import { LOGGED_MAX, loggable } from "./safe-log";

/**
 * What of an error may reach the log. PostgREST puts the row it refused in
 * `details` ("Failing row contains (...)"), and the rows of the inbox and of
 * the agent hold what a client wrote, what an administrator typed to test the
 * agent, and the snapshots of a real contact's bookings.
 */

const refused = {
  code: "23514",
  message: 'new row violates check constraint "x"',
  details: "Failing row contains (a, in, client, 'dolor de espalda')",
  hint: "una pista con 'dolor de espalda'",
};

describe("a database error", () => {
  test("keeps its code and its message, and nothing else", () => {
    expect(loggable(refused)).toEqual({
      code: "23514",
      message: 'new row violates check constraint "x"',
    });
    expect(JSON.stringify(loggable(refused))).not.toContain("dolor de espalda");
  });

  test("cuts a long message", () => {
    const logged = loggable({ code: "X", message: "m".repeat(5_000) }) as {
      message: string;
    };
    expect(logged.message).toHaveLength(LOGGED_MAX);
  });

  test("a code or a message that is not text is left out, not printed", () => {
    expect(loggable({ code: { row: "x" }, message: 42 })).toEqual({
      code: undefined,
      message: undefined,
    });
  });
});

describe("a thrown error", () => {
  test("keeps its name and its message, never its stack or what hangs off it", () => {
    const error = Object.assign(new Error("socket hang up"), {
      code: "ECONNRESET",
      details: "Failing row contains (secreto)",
    });
    const logged = loggable(error);
    expect(logged).toEqual({
      name: "Error",
      code: "ECONNRESET",
      message: "socket hang up",
    });
    expect(JSON.stringify(logged)).not.toContain("secreto");
    expect(JSON.stringify(logged)).not.toContain("at ");
  });
});

describe("what is not an object", () => {
  test("a text is cut, anything else is kept as it is", () => {
    expect(loggable("x".repeat(LOGGED_MAX + 50))).toBe("x".repeat(LOGGED_MAX));
    expect(loggable("plain")).toBe("plain");
    expect(loggable(null)).toBeNull();
    expect(loggable(undefined)).toBeUndefined();
    expect(loggable(7)).toBe(7);
  });
});
