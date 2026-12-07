/**
 * The words of the gift cards screen, in the dashboard's two languages.
 *
 * Kept here, next to the screen, and not in `messages/*\/dashboard.json`: that
 * file is shared with every other dashboard screen and is where the sidebar's
 * name and the breadcrumb live. Moving these into it is a mechanical step
 * (same keys, `dashboard.gifts.*`). They are working labels for the team, not
 * the site's copy.
 */

export type GiftCopy = {
  title: string;
  intro: string;
  loading: string;
  loadFailed: string;
  retry: string;
  empty: string;
  truncated: string;
  showUnpaid: string;
  hideUnpaid: string;
  /** `{count}` unpaid orders are left out. */
  unpaidHidden: string;
  columns: {
    code: string;
    treatment: string;
    from: string;
    to: string;
    status: string;
    delivery: string;
    expires: string;
    notes: string;
    actions: string;
  };
  status: Record<
    "pending" | "paid" | "delivered" | "redeemed" | "cancelled" | "failed",
    string
  >;
  delivery: {
    /** Sent right after the payment. */
    immediate: string;
    /** `{day}` */
    on: string;
    /** `{day}` */
    sentOn: string;
  };
  flags: {
    stuck: string;
    /** `{paid}` and `{price}` */
    amountMismatch: string;
    amountUnreadable: string;
    receiptPending: string;
    expired: string;
  };
  redeem: {
    action: string;
    prompt: string;
    bookingLabel: string;
    bookingHelp: string;
    confirm: string;
    cancel: string;
  };
  resend: { action: string; done: string };
  redeemed: string;
  errors: Record<
    | "forbidden"
    | "failed"
    | "timeout"
    | "invalid"
    | "not_found"
    | "not_redeemable"
    | "already_redeemed"
    | "expired"
    | "booking_not_found"
    | "not_sendable"
    | "rate_limited",
    string
  >;
};

export const GIFT_COPY: Record<"es" | "en", GiftCopy> = {
  es: {
    title: "Tarjetas regalo",
    intro:
      "Las tarjetas que se han comprado en la web. Se canjean al reservar la sesión en recepción.",
    loading: "Cargando…",
    loadFailed: "No se han podido cargar las tarjetas.",
    retry: "Reintentar",
    empty: "Todavía no hay tarjetas regalo.",
    truncated: "Se muestran las 500 más recientes.",
    showUnpaid: "Ver también los pedidos sin pagar",
    hideUnpaid: "Ocultar los pedidos sin pagar",
    unpaidHidden: "{count} pedidos sin pagar ocultos.",
    columns: {
      code: "Código",
      treatment: "Tratamiento",
      from: "De",
      to: "Para",
      status: "Estado",
      delivery: "Entrega",
      expires: "Caduca",
      notes: "Avisos",
      actions: "Acciones",
    },
    status: {
      pending: "Sin pagar",
      paid: "Pagada",
      delivered: "Enviada",
      redeemed: "Canjeada",
      cancelled: "Cancelada",
      failed: "Pago fallido",
    },
    delivery: {
      immediate: "Al pagar",
      on: "El {day}",
      sentOn: "Enviada el {day}",
    },
    flags: {
      stuck:
        "Se reclamó el envío y no consta como enviada: comprueba y pulsa Reenviar.",
      amountMismatch: "El banco cobró {paid} y el precio era {price}: revisa.",
      amountUnreadable: "No se pudo leer el importe cobrado: revisa.",
      receiptPending: "Falta enviar el justificante a quien la compró.",
      expired: "Caducada.",
    },
    redeem: {
      action: "Canjear",
      prompt: "Canjear la tarjeta {code}",
      bookingLabel: "Reserva hecha para ella (opcional)",
      bookingHelp: "Pega el identificador de la reserva si ya la has creado.",
      confirm: "Canjear",
      cancel: "Cancelar",
    },
    resend: { action: "Reenviar", done: "Enviada de nuevo." },
    redeemed: "Tarjeta canjeada.",
    errors: {
      forbidden: "No tienes permiso para esto.",
      failed: "No se ha podido hacer. Inténtalo de nuevo.",
      timeout: "Tarda demasiado: puede que se haya hecho. Recarga la lista.",
      invalid: "Los datos no son válidos.",
      not_found: "No se encuentra la tarjeta.",
      not_redeemable: "Esta tarjeta no se puede canjear.",
      already_redeemed: "Esta tarjeta ya está canjeada.",
      expired: "Esta tarjeta ha caducado.",
      booking_not_found: "No se encuentra esa reserva.",
      not_sendable: "Esta tarjeta no se puede enviar.",
      rate_limited: "Demasiados envíos seguidos. Espera unos minutos.",
    },
  },
  en: {
    title: "Gift cards",
    intro:
      "The cards bought on the website. They are redeemed when the session is booked at reception.",
    loading: "Loading…",
    loadFailed: "The cards could not be loaded.",
    retry: "Try again",
    empty: "There are no gift cards yet.",
    truncated: "The 500 most recent are shown.",
    showUnpaid: "Also show unpaid orders",
    hideUnpaid: "Hide unpaid orders",
    unpaidHidden: "{count} unpaid orders hidden.",
    columns: {
      code: "Code",
      treatment: "Treatment",
      from: "From",
      to: "To",
      status: "Status",
      delivery: "Delivery",
      expires: "Expires",
      notes: "Notes",
      actions: "Actions",
    },
    status: {
      pending: "Unpaid",
      paid: "Paid",
      delivered: "Sent",
      redeemed: "Redeemed",
      cancelled: "Cancelled",
      failed: "Payment failed",
    },
    delivery: {
      immediate: "On payment",
      on: "On {day}",
      sentOn: "Sent on {day}",
    },
    flags: {
      stuck:
        "The send was claimed and is not recorded as sent: check, then press Send again.",
      amountMismatch:
        "The bank collected {paid} and the price was {price}: check.",
      amountUnreadable: "The amount collected could not be read: check.",
      receiptPending: "The receipt to the buyer has not been sent.",
      expired: "Expired.",
    },
    redeem: {
      action: "Redeem",
      prompt: "Redeem card {code}",
      bookingLabel: "Booking made for it (optional)",
      bookingHelp:
        "Paste the booking's identifier if you have already made it.",
      confirm: "Redeem",
      cancel: "Cancel",
    },
    resend: { action: "Send again", done: "Sent again." },
    redeemed: "Card redeemed.",
    errors: {
      forbidden: "You are not allowed to do this.",
      failed: "It could not be done. Try again.",
      timeout: "It is taking too long: it may have been done. Reload the list.",
      invalid: "The data is not valid.",
      not_found: "The card could not be found.",
      not_redeemable: "This card cannot be redeemed.",
      already_redeemed: "This card is already redeemed.",
      expired: "This card has expired.",
      booking_not_found: "That booking could not be found.",
      not_sendable: "This card cannot be sent.",
      rate_limited: "Too many sends in a row. Wait a few minutes.",
    },
  },
};

/** Fills the `{name}` placeholders of a line. */
export function fill(
  text: string,
  values: Record<string, string | number>,
): string {
  return text.replace(/\{(\w+)\}/g, (whole, key: string) =>
    key in values ? String(values[key]) : whole,
  );
}
