/**
 * The address that opens one transaction: the transactions screen with its
 * sheet already open. Written here because two screens must agree on the
 * parameter: the one that links and the list that reads it.
 */
export const TRANSACTIONS_PATH = "/dashboard/transactions";

/** What can link to its own line, and the parameter of each. */
export const TRANSACTION_KINDS = ["booking", "bonus", "gift"] as const;

export type TransactionKind = (typeof TRANSACTION_KINDS)[number];

export function transactionHref(
  id: string,
  kind: TransactionKind = "booking",
): string {
  return `${TRANSACTIONS_PATH}?${kind}=${encodeURIComponent(id)}`;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** The line the address asks for, or null for none or for anything else. */
export function requestedTransaction(params: {
  get(name: string): string | null;
}): { kind: TransactionKind; id: string } | null {
  for (const kind of TRANSACTION_KINDS) {
    const id = params.get(kind);
    if (id && UUID.test(id)) return { kind, id };
  }
  return null;
}
