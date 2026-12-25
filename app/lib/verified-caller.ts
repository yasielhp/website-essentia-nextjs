import type { UserRole } from "@/types";

/**
 * A person the SERVER has already verified by other means than a session token:
 * today, the OAuth token of an assistant's connection (the MCP tools).
 *
 * It travels where a core or a Server Action takes `accessToken`, so those
 * apply to an assistant exactly the roles they apply to the panel, with no
 * second copy of any rule. `authenticate` knows it by `instanceof`, which a
 * browser cannot fake: what arrives in a Server Action is decoded as plain
 * data and never gets this prototype.
 *
 * SERVER ONLY. Only the assistants' tools make one
 * (`app/lib/mcp/caller.test.ts` fails if anything else does).
 */
export class VerifiedCaller {
  constructor(
    readonly userId: string,
    readonly role: UserRole,
  ) {}
}

/** The caller as the value of an `accessToken` argument. */
export function callerToken(userId: string, role: UserRole): string {
  return new VerifiedCaller(userId, role) as unknown as string;
}
