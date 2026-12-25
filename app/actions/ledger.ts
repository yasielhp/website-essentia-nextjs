"use server";

import { ADMIN_ROLES, AuthError, requireRole } from "@/lib/auth-guard";
import { readLedger, type Ledger } from "@/lib/payments/read-ledger";

/** The transactions screen's read. Administrators only. */
export async function fetchLedger(
  accessToken: string | null,
): Promise<({ ok: true } & Ledger) | { ok: false }> {
  try {
    await requireRole(accessToken, ADMIN_ROLES);
    return { ok: true, ...(await readLedger()) };
  } catch (err) {
    if (!(err instanceof AuthError)) {
      console.error(
        "[ledger] the transactions could not be read:",
        err instanceof Error ? err.message : "error",
      );
    }
    return { ok: false };
  }
}
