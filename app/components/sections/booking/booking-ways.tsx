import { useTranslations } from "next-intl";
import { Button } from "@components/ui/button";
import { WHATSAPP_NUMBER } from "@/constants/contact";
import { whatsappLink } from "@/lib/whatsapp-link";

/**
 * The two cards over a form made in steps: what the form under them is for
 * (which this does not touch or hide) and «Asesoramiento personalizado», for
 * whoever does not know what to choose, whose button opens WhatsApp with the
 * centre's number and a first message already written, in the page's language.
 * The booking page and the gifts page draw the same two: only the first card
 * and that message are each page's own.
 *
 * Not a client component: it reads translations only, so the page renders it
 * on the server and it is in the page's HTML. The texts are the ones of the
 * meeting's recording, PROVISIONAL until the document of the bookings' texts
 * arrives (`messages/{es,en}/booking.json`, `ways`).
 */
export function WaysCards({
  title,
  body,
  adviceMessage,
}: {
  /** The first card: what is done with the form below. */
  title: string;
  body: string;
  /** What WhatsApp opens with. */
  adviceMessage: string;
}) {
  const t = useTranslations("booking.ways");
  const adviceHref = whatsappLink(WHATSAPP_NUMBER, adviceMessage);

  return (
    <div data-booking-ways className="mb-8 grid gap-4 md:grid-cols-2">
      <section
        aria-labelledby="booking-way-online"
        className="flex flex-col gap-2 rounded-2xl bg-white p-6"
      >
        <h2
          id="booking-way-online"
          className="font-display text-petroleum-700 text-xl"
        >
          {title}
        </h2>
        <p className="text-petroleum-400 text-sm leading-relaxed">{body}</p>
      </section>

      <section
        aria-labelledby="booking-way-advice"
        className="flex flex-col gap-2 rounded-2xl bg-white p-6"
      >
        <h2
          id="booking-way-advice"
          className="font-display text-petroleum-700 text-xl"
        >
          {t("advice.title")}
        </h2>
        <p className="text-petroleum-400 text-sm leading-relaxed">
          {t("advice.body")}
        </p>
        {adviceHref && (
          <Button
            variant="outline"
            size="md"
            href={adviceHref}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`${t("advice.cta")} ${t("advice.opensWhatsApp")}`}
            className="mt-3 w-full self-start sm:w-auto"
          >
            {t("advice.cta")}
          </Button>
        )}
      </section>
    </div>
  );
}

/** The two ways to book, over the booking form: «Reserva online» and advice. */
export function BookingWays() {
  const t = useTranslations("booking.ways");
  return (
    <WaysCards
      title={t("online.title")}
      body={t("online.body")}
      adviceMessage={t("advice.message")}
    />
  );
}
