import { NextResponse, type NextRequest } from "next/server";
import { sendEmail } from "@/emails/send";
import { contact } from "@/constants/contact";
import { getAppUrl } from "@/lib/env";
import { getAdminClient } from "@/lib/insforge-admin";
import { runInboxCron } from "@/lib/whatsapp/inbox/cron";

/**
 * POST/GET /api/cron/whatsapp-inbox
 *
 * Every five minutes, three things for the WhatsApp inbox (what each does, and
 * why in that order, is in `app/lib/whatsapp/inbox/cron.ts`):
 *
 *  1. ONE email to the office when clients have waited for an answer more than
 *     15 minutes while the centre is open (names and counts, never what they
 *     wrote);
 *  2. the files whose copy to our own bucket never finished are copied again;
 *  3. conversations whose last message is more than 12 months old are
 *     deleted, with their messages and files.
 *
 * Guarded by `CRON_SECRET`, like the other crons: it reads clients' messages'
 * metadata and sends mail, and the route that deletes is not one to leave
 * open. The route only checks the secret and hands over the client, the
 * storage and the mailer; it names no table. The answer is counts and words,
 * nothing a client wrote. With no WhatsApp inbox yet (the tables not created)
 * every job reads nothing and says so in the log: that is not an error to the
 * scheduler.
 */
export const maxDuration = 60;

async function handle(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.error(
      "[cron/whatsapp-inbox] CRON_SECRET not set — refusing to run",
    );
    return NextResponse.json({ error: "Not configured" }, { status: 503 });
  }

  const authorization = request.headers.get("authorization");
  if (authorization !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const client = getAdminClient();
  const result = await runInboxCron({
    db: client.database,
    storage: client.storage,
    alert: {
      to: contact.email,
      appUrl: getAppUrl(),
      // Without a key `sendEmail` skips quietly: nothing is stamped then.
      isConfigured: () => Boolean(process.env.RESEND_API_KEY),
      // Not blind-copied: the office IS the recipient, and the copy list of
      // the centre (the owner's address and the admin's) would spread the
      // names of clients who are waiting.
      send: (mail) => sendEmail({ ...mail, blindCopy: false }),
    },
  });
  return NextResponse.json({ ok: true, ...result });
}

export async function POST(request: NextRequest) {
  return handle(request);
}

/** Schedulers that can only issue GET are common enough to allow it (Vercel's cron does). */
export async function GET(request: NextRequest) {
  return handle(request);
}
