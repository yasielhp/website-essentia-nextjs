import { z } from "zod";
import { recordCounterPayment } from "@/actions/booking-payment";
import { updateContact } from "@/actions/contacts";
import {
  listMessageTemplates,
  setMessageEnabled,
} from "@/actions/message-templates";
import { createPaymentLink } from "@/actions/payment-link";
import { writeContact } from "@/lib/contacts/write-contact";
import { getAdminClient } from "@/lib/insforge-admin";
import { actorToken } from "@/lib/mcp/actor";
import { updateBookingFromAssistant } from "@/lib/mcp/booking-update";
import { dayShape } from "@/lib/mcp/paging";
import { refusal } from "@/lib/mcp/refusal";
import { defineTool, fail, json, type ToolServer } from "@/lib/mcp/tool";
import { DESK_METHODS } from "@/lib/payments/methods";
import { normalizeEmail, normalizePhone } from "@/utils/contact";

/**
 * The day-to-day changes of the dashboard: a booking and its money, contacts
 * and the switches of the automatic messages. Each tool goes through the
 * panel's own action or core, which checks the role again.
 */

const db = () => getAdminClient().database;

const timeShape = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
  .describe("HH:MM, 24 hours.");

export function registerOperationTools(server: ToolServer): void {
  defineTool(
    server,
    "update_booking",
    {
      title: "Change a Booking",
      description:
        "Move a booking (date, time), give it to another professional, change its status (pending, confirmed, completed), notes or the client's details. The client, the professional and the calendars are told, as from the dashboard. expected_date, expected_time and expected_status are what get_booking showed: if it changed since, nothing is written. It does not change the session type, place, price or payment, and cancelling is cancel_booking.",
      needsManage: true,
      annotations: {
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
      inputSchema: {
        id: z.string().uuid(),
        expected_date: dayShape,
        expected_time: timeShape,
        expected_status: z.enum(["pending", "confirmed", "completed", "paid"]),
        date: dayShape.optional(),
        time: timeShape.optional(),
        staff_id: z.string().uuid().optional(),
        status: z.enum(["pending", "confirmed", "completed"]).optional(),
        notes: z.string().trim().max(4000).optional(),
        client: z
          .object({
            first_name: z.string().trim().min(1).max(80).optional(),
            last_name: z.string().trim().max(80).optional(),
            email: z.string().email().max(160).optional(),
            phone: z.string().trim().min(6).max(30).optional(),
          })
          .optional(),
      },
    },
    async (input, auth) => {
      const result = await updateBookingFromAssistant(
        actorToken(auth),
        input.id,
        {
          date: input.expected_date,
          time: input.expected_time,
          status: input.expected_status,
        },
        {
          date: input.date,
          time: input.time,
          staffId: input.staff_id,
          status: input.status,
          notes: input.notes,
          client: input.client && {
            firstName: input.client.first_name,
            lastName: input.client.last_name,
            email: input.client.email?.toLowerCase(),
            phone: input.client.phone,
          },
        },
      );
      if (!result.ok) {
        return refusal(result.error, {
          not_found: "No booking has that id.",
          changed:
            "The booking is not as you last saw it: read it again with get_booking.",
          not_editable:
            "A cancelled or unfinished booking is changed in the dashboard.",
          not_assigned:
            "That professional does not perform this session type (see list_staff).",
          slot_taken: "That professional already has a booking at that hour.",
          not_offered:
            "The dashboard does not offer that day or hour: a day from tomorrow to sixty days on, within the centre's hours.",
        });
      }
      return json({ saved: true, id: input.id });
    },
  );

  defineTool(
    server,
    "record_payment",
    {
      title: "Record a Payment at the Centre",
      description:
        'Record money already taken at the centre for a booking. It never charges a card. method "free" gives the whole booking away (administrators and staff; amount_eur 0; only a booking with no money, bonus, gift card or coupon on it). Otherwise amount_eur cannot exceed what is owed. expected_paid_eur is the paid_eur get_booking shows now: a retry after it was recorded finds another figure and adds nothing. Confirm the amount with the person first.',
      needsManage: true,
      annotations: { destructiveHint: false, idempotentHint: true },
      inputSchema: {
        booking_id: z.string().uuid(),
        amount_eur: z.number().min(0),
        method: z.enum(DESK_METHODS),
        expected_paid_eur: z.number().min(0),
      },
    },
    async (input, auth) => {
      const { error } = await recordCounterPayment(actorToken(auth), {
        bookingId: input.booking_id,
        amountEur: input.amount_eur,
        method: input.method,
        expectedPaidEur: input.expected_paid_eur,
      });
      if (error) {
        return refusal(error, {
          not_found: "No booking has that id.",
          cancelled: "That booking is cancelled.",
          prepaid_booking:
            "That booking is paid with a bonus or a gift card: no money goes on it.",
          has_payment:
            "That booking already has money on it: it cannot be given away.",
          has_coupon:
            "That booking carries a coupon: take it off in the panel first.",
          exceeds_owed: "That is more than is owed.",
          invalid_amount: "That amount cannot be recorded.",
          conflict:
            "The amount paid is not expected_paid_eur: read the booking again. Nothing was recorded.",
        });
      }
      return json({ recorded: true, booking_id: input.booking_id });
    },
  );

  defineTool(
    server,
    "create_payment_link",
    {
      title: "Make a Payment Link",
      description:
        "Make the link a client pays an unpaid booking with (for a booking the team took as waiting for payment). Nothing is sent: give the address to the person. A new link renews how long the hour is held.",
      needsManage: true,
      annotations: { destructiveHint: false, idempotentHint: false },
      inputSchema: { booking_id: z.string().uuid() },
    },
    async ({ booking_id }, auth) => {
      const reply = await createPaymentLink(actorToken(auth), {
        bookingId: booking_id,
      });
      if (!reply.ok) {
        return refusal(
          ["not_found", "forbidden", "failed", "invalid"].includes(reply.error)
            ? reply.error
            : "not_possible",
          {
            not_found: "No booking has that id.",
            not_possible:
              "No link can be made for that booking: it is not waiting for a payment, or its hour is too close.",
          },
        );
      }
      return json({ url: reply.url, expires_at: reply.expiresAt });
    },
  );

  defineTool(
    server,
    "create_contact",
    {
      title: "Create Contact",
      description:
        "Add a contact. If the email already has one, nothing is changed and its id is returned (use update_contact). It records no marketing or WhatsApp consent.",
      needsManage: true,
      annotations: { destructiveHint: false, idempotentHint: true },
      inputSchema: {
        first_name: z.string().trim().min(1).max(200),
        last_name: z.string().trim().max(200),
        email: z.string().trim().max(160).email(),
        phone: z.string().trim().max(40).optional(),
        language: z.enum(["en", "es"]),
        gender: z.enum(["female", "male", "other"]).optional(),
      },
    },
    async (input) => {
      const email = normalizeEmail(input.email)!;
      const { data: before, error } = await db()
        .from("contacts")
        .select("id")
        .eq("email", email)
        .maybeSingle();
      if (error) return refusal("failed");
      const existing = before as { id: string } | null;
      if (existing) return json({ created: false, id: existing.id });
      const id = await writeContact(
        db(),
        {
          email,
          firstName: input.first_name,
          lastName: input.last_name,
          phone: normalizePhone(input.phone),
          language: input.language,
          gender: input.gender ?? null,
          newsletter: null,
          whatsappMarketing: null,
        },
        "link",
      );
      if (!id) return refusal("failed");
      return json({ created: true, id });
    },
  );

  defineTool(
    server,
    "update_contact",
    {
      title: "Change a Contact",
      description:
        "Change a contact's name, email, phone, language, gender or birthdate. Send only what changes; consents are not touched.",
      needsManage: true,
      annotations: { destructiveHint: true, idempotentHint: true },
      inputSchema: {
        id: z.string().uuid(),
        first_name: z.string().trim().min(1).max(200).optional(),
        last_name: z.string().trim().max(200).optional(),
        email: z.string().trim().max(160).email().optional(),
        phone: z.string().trim().max(40).optional(),
        language: z.enum(["en", "es"]).optional(),
        gender: z.enum(["female", "male", "other"]).optional(),
        birthdate: dayShape.optional(),
      },
    },
    async (input, auth) => {
      const { data, error } = await db()
        .from("contacts")
        .select(
          "first_name, last_name, email, phone, gender, preferred_language, birthdate",
        )
        .eq("id", input.id)
        .maybeSingle();
      if (error) return refusal("failed");
      const now = data as {
        first_name: string | null;
        last_name: string | null;
        email: string | null;
        phone: string | null;
        gender: "female" | "male" | "other" | null;
        preferred_language: string | null;
        birthdate: string | null;
      } | null;
      if (!now) return fail("No contact has that id.");
      const firstName = input.first_name ?? now.first_name;
      if (!firstName) return fail("That contact has no name: send first_name.");
      const reply = await updateContact(actorToken(auth), input.id, {
        first_name: firstName,
        last_name: input.last_name ?? now.last_name,
        email: input.email ?? now.email,
        phone:
          input.phone === undefined
            ? now.phone || null
            : normalizePhone(input.phone),
        gender: input.gender ?? now.gender,
        preferred_language:
          input.language ?? (now.preferred_language === "es" ? "es" : "en"),
        birthdate: input.birthdate ?? now.birthdate?.slice(0, 10) ?? null,
      });
      // The action answers in sentences of its own, never the database's.
      if (reply.error) return fail(reply.error);
      return json({ saved: true, id: input.id });
    },
  );

  defineTool(
    server,
    "list_automatic_messages",
    {
      title: "List Automatic Messages",
      description:
        "The automatic messages to clients and the team, with whether each is on, by email and (where it exists) by WhatsApp.",
    },
    async (_args, auth) => {
      const reply = await listMessageTemplates(actorToken(auth));
      if (!reply.ok) return refusal(reply.error);
      const off = (key: string, channel: string) =>
        reply.rows.some(
          (row) =>
            row.key === key && row.channel === channel && row.enabled === false,
        );
      return json(
        reply.catalog.map((message) => ({
          key: message.key,
          email_on: !off(message.key, "email"),
          whatsapp_on: message.whatsappEligible
            ? !off(message.key, "whatsapp")
            : null,
        })),
      );
    },
  );

  defineTool(
    server,
    "set_automatic_message_enabled",
    {
      title: "Switch an Automatic Message On or Off",
      description:
        "Switch one automatic message (key from list_automatic_messages) on or off for one channel, in both languages. Off, clients stop receiving it.",
      needsManage: true,
      annotations: { destructiveHint: true, idempotentHint: true },
      inputSchema: {
        key: z.string().max(80),
        channel: z.enum(["email", "whatsapp"]),
        enabled: z.boolean(),
      },
    },
    async ({ key, channel, enabled }, auth) => {
      const reply = await setMessageEnabled(
        actorToken(auth),
        key,
        channel,
        enabled,
      );
      if (!reply.ok) return refusal(reply.error);
      return json({ key, channel, enabled });
    },
  );
}
