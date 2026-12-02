import { selectInChunks } from "@/lib/chunk-ids";
import type { Database } from "@/lib/supabase-client";

/**
 * The names behind the registrations of a race or a course, for the
 * dashboard's lists. Browser-safe: it takes the client it is handed.
 *
 * A registration points at a contact (a guest) or at an account (a signed-in
 * person), and a race can have hundreds of them: the ids travel in the address
 * of the request, so each lookup goes a hundred at a time (`selectInChunks`).
 * A lookup that fails leaves its people without a name, as it always did: the
 * list is worth showing even then.
 */

export type RegistrantContact = {
  full_name: string | null;
  email: string | null;
  phone: string | null;
};

export type RegistrantProfile = {
  full_name: string | null;
  email: string | null;
};

type ContactRow = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone: string | null;
};

type ProfileRow = {
  id: string;
  full_name: string | null;
  email: string | null;
};

export async function readRegistrantNames(
  db: Database,
  contactIds: readonly string[],
  userIds: readonly string[],
): Promise<{
  contactMap: Record<string, RegistrantContact>;
  profileMap: Record<string, RegistrantProfile>;
}> {
  const contactMap: Record<string, RegistrantContact> = {};
  const profileMap: Record<string, RegistrantProfile> = {};

  const [contacts, profiles] = await Promise.all([
    contactIds.length > 0
      ? selectInChunks<ContactRow, { message: string }>(contactIds, (ids) =>
          db
            .from("contacts")
            .select("id, first_name, last_name, email, phone")
            .in("id", ids),
        )
      : null,
    userIds.length > 0
      ? selectInChunks<ProfileRow, { message: string }>(userIds, (ids) =>
          db.from("profiles").select("id, full_name, email").in("id", ids),
        )
      : null,
  ]);

  for (const c of contacts?.data ?? []) {
    contactMap[c.id] = {
      full_name: [c.first_name, c.last_name].filter(Boolean).join(" ") || null,
      email: c.email,
      phone: c.phone,
    };
  }
  for (const p of profiles?.data ?? []) {
    profileMap[p.id] = { full_name: p.full_name, email: p.email };
  }
  return { contactMap, profileMap };
}
