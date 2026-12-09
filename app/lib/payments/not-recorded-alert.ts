import { officeAddress, sendEmail } from "@/emails/send";
import {
  staffPaymentNotRecordedEmail,
  staffPaymentNotRecordedSubject,
} from "@/emails/templates/staff-payment-not-recorded";
import { formatPrice } from "@/utils/format";

/**
 * The alarm of the Redsys webhook when a PAYMENT arrived and the lookup that
 * should have found its booking, voucher or gift card could not be read (the
 * database answered an error): the money was taken and nothing on our side
 * says so. Redsys was answered as always and does not notify it again, so
 * this is the only trace: ONE loud log line (`PAYMENT NOT RECORDED`, the
 * order number and the amount in cents) and ONE e-mail to the office with the
 * same two facts (`staff-payment-not-recorded.ts`).
 *
 * SERVER ONLY. Never throws, and never logs or sends anything personal: the
 * webhook does not know whose order it is. The office address falls back to
 * the standing copy when the database cannot say who the administrator is
 * (`officeAddress`), which is exactly when this runs.
 */
export async function alertPaymentNotRecorded({
  orderId,
  amountCents,
}: {
  orderId: string;
  /** `Ds_Amount` as the bank sent it (whole cents, as text), if any. */
  amountCents: string | null;
}): Promise<void> {
  const cents =
    amountCents !== null && /^\d{1,12}$/.test(amountCents)
      ? Number(amountCents)
      : null;
  console.error(
    `[webhooks/redsys] PAYMENT NOT RECORDED: Redsys order ${orderId}, ${cents === null ? "amount unreadable" : `${cents} cents`}: the order could not be looked up, settle it by hand`,
  );
  try {
    const to = await officeAddress();
    const { error } = await sendEmail({
      to,
      subject: staffPaymentNotRecordedSubject(orderId, "es"),
      html: staffPaymentNotRecordedEmail({
        orderId,
        amount: cents === null ? "—" : formatPrice(cents / 100, "es"),
        locale: "es",
      }),
    });
    if (error) {
      console.error(
        `[webhooks/redsys] the office could not be e-mailed about order ${orderId}`,
      );
    }
  } catch {
    console.error(
      `[webhooks/redsys] the office could not be e-mailed about order ${orderId}`,
    );
  }
}
