import type { Storage } from "@/lib/supabase-client";

/**
 * The private bucket of the WhatsApp inbox: what clients send (photos, voice
 * notes, documents), copied here the moment it arrives because Meta keeps a
 * file about 30 days and gives out its address for 5 minutes.
 *
 * The bucket has NO policy: only the service key reaches it, so nothing in it
 * is readable with the public key. Files are kept under
 * `<conversation_id>/<message_id>.<ext>` and are shown through a signed address
 * of 60 seconds that the server gives only to an administrator. It is made by
 * `scripts/whatsapp-inbox/create-bucket.ts` (private), never by a migration.
 *
 * ITS OWN SMALL MODULE, handed the storage and importing no database client,
 * for a reason a guard test reads: the name has a hyphen, and the source scan
 * of `coupons-writes.test.ts` counts a `from(` whose argument is not a plain
 * word as a table name in a variable, in every module that holds a client. The
 * modules that do hold one (`media.ts`, `read.ts`) reach the bucket only
 * through here, so the name is written in ONE place and
 * `inbox-writes.test.ts` fails if it is written anywhere else.
 */

export const WHATSAPP_MEDIA_BUCKET = "whatsapp-media";

/** The storage API of the inbox's bucket. */
export function mediaBucket(storage: Storage) {
  return storage.from(WHATSAPP_MEDIA_BUCKET);
}

/** How long the address of a file lives. A window opens a file, it does not keep it. */
export const SIGNED_URL_SECONDS = 60;
