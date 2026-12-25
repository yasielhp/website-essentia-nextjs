"use server";

import { z } from "zod";
import { getAdminClient } from "@/lib/insforge-admin";
import { AuthError, requireRole } from "@/lib/auth-guard";
import type {
  PlanOption,
  Subscription,
  SubscriptionDetail,
  SubscriptionPayload,
} from "@/(dashboard)/dashboard/subscriptions/types";

/**
 * One membership, read and saved for its page. Admin and staff, the two roles
 * the list's policy lets read `memberships`; the browser's key may not update
 * the table, so the save uses the service key behind that check.
 */

const COLUMNS =
  "id, first_name, last_name, email, phone, plan, status, start_date, end_date, notes, created_at";

const STATUSES = ["active", "expired", "cancelled"];

const day = z.iso.date().or(z.literal(""));

const input = z.strictObject({
  plan: z.string().trim().min(1).max(100),
  status: z.string().trim().min(1).max(40),
  // The column does not take an empty one.
  startDate: z.iso.date(),
  endDate: day,
  notes: z.string().max(5000),
}) satisfies z.ZodType<SubscriptionPayload>;

async function allowed(accessToken: string | null): Promise<boolean> {
  try {
    await requireRole(accessToken, ["admin", "staff"]);
    return true;
  } catch (err) {
    if (err instanceof AuthError) return false;
    throw err;
  }
}

export async function getSubscription(
  accessToken: string | null,
  id: string,
): Promise<
  | { ok: true; subscription: SubscriptionDetail; plans: PlanOption[] }
  | { ok: false; error: "unauthorized" | "notFound" | "failed" }
> {
  if (!(await allowed(accessToken))) {
    return { ok: false, error: "unauthorized" };
  }
  if (!z.uuid().safeParse(id).success) return { ok: false, error: "notFound" };

  const db = getAdminClient().database;
  const [row, plans] = await Promise.all([
    db.from("memberships").select(COLUMNS).eq("id", id).maybeSingle(),
    db
      .from("membership_plans")
      .select("id, label")
      .eq("active", true)
      .order("price_monthly"),
  ]);
  if (row.error || plans.error) return { ok: false, error: "failed" };
  if (!row.data) return { ok: false, error: "notFound" };

  // A membership carries the person's address, not a contact id. A contact that
  // cannot be found only costs the link to her file.
  const membership = row.data as unknown as Subscription;
  const { data: contact } = membership.email
    ? await db
        .from("contacts")
        .select("id")
        .eq("email", membership.email.trim().toLowerCase())
        .limit(1)
        .maybeSingle()
    : { data: null };
  return {
    ok: true,
    subscription: {
      ...(membership as Omit<SubscriptionDetail, "contact_id">),
      contact_id: (contact as { id: string } | null)?.id ?? null,
    },
    plans: (plans.data as PlanOption[] | null) ?? [],
  };
}

export async function updateSubscription(
  accessToken: string | null,
  id: string,
  payload: SubscriptionPayload,
): Promise<
  | { ok: true }
  | { ok: false; error: "unauthorized" | "invalid" | "notFound" | "failed" }
> {
  if (!(await allowed(accessToken))) {
    return { ok: false, error: "unauthorized" };
  }
  const parsed = input.safeParse(payload);
  if (!z.uuid().safeParse(id).success || !parsed.success) {
    return { ok: false, error: "invalid" };
  }
  const { plan, status, startDate, endDate, notes } = parsed.data;

  const db = getAdminClient().database;
  const current = await db
    .from("memberships")
    .select("plan, status")
    .eq("id", id)
    .maybeSingle();
  if (current.error) return { ok: false, error: "failed" };
  const before = current.data as { plan: string; status: string } | null;
  if (!before) return { ok: false, error: "notFound" };

  // A value the row already has stays allowed; a new one must be a real one.
  if (status !== before.status && !STATUSES.includes(status)) {
    return { ok: false, error: "invalid" };
  }
  if (plan !== before.plan) {
    const known = await db
      .from("membership_plans")
      .select("id")
      .eq("id", plan)
      .maybeSingle();
    if (known.error) return { ok: false, error: "failed" };
    if (!known.data) return { ok: false, error: "invalid" };
  }

  const { data, error } = await db
    .from("memberships")
    .update({
      plan,
      status,
      start_date: startDate,
      end_date: endDate || null,
      notes: notes.trim() || null,
    })
    .eq("id", id)
    .select("id");
  if (error) {
    console.error("[subscriptions] could not save:", error);
    return { ok: false, error: "failed" };
  }
  if (!(data as unknown[] | null)?.length) {
    return { ok: false, error: "notFound" };
  }
  return { ok: true };
}
