import { readAllPages } from "@/lib/campaigns/paged-read";
import type { ReadHandle } from "@/lib/coupons/read";

/**
 * The handle the coupon reads (`app/lib/coupons/read.ts`, `app/lib/promo/read.ts`)
 * take, for the MCP server's tools.
 *
 * The administrators' dashboard reads through its own door (an `AdminCall`:
 * the session is checked against the auth service, one clock of eight
 * seconds runs). A tool of the MCP server arrives with an OAuth token whose
 * role `defineTool` has ALREADY checked against the role table
 * (`TOOL_ACCESS`), so there is nothing here to ask again; this only gives the
 * reads what they use: the client, `rows` (one query) and `paged` (a table to
 * its end, a page at a time, a failed page failing the read and a table past
 * the cap an error and never a cut list).
 *
 * Both throw when the database answers with an error, and the text of that
 * error, which names tables and columns, goes to the log and never into what
 * is thrown: the tool answers with a plain sentence of its own. There is NO
 * deadline here, as in the other tools of the server; the platform's limit on
 * the request is the bound.
 *
 * SERVER ONLY, and not a door: it never checks a role. A module that calls it
 * must be one that has (`coupons-mcp.test.ts` pins the list).
 */
export function readHandleOf(db: ReadHandle["db"]): ReadHandle {
  return {
    db,
    async rows(step, work) {
      const { data, error } = await work;
      if (error) {
        console.error(`[mcp] could not ${step}:`, error);
        throw new Error(`could not ${step}`);
      }
      return data;
    },
    paged(step, what, page) {
      return readAllPages(what, page).catch((error: unknown) => {
        console.error(`[mcp] could not ${step}:`, error);
        throw new Error(`could not ${step}`);
      });
    },
  };
}
