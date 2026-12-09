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
    /** A cancelled card: the money goes back by hand. */
    cancelled: string;
    /** Beside «Reponer»: the booking the card paid for was cancelled. */
    bookingCancelled: string;
    /** Beside «Reponer»: that booking could not be read. */
    bookingUnreadable: string;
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
  /** The withdrawal: the card stops working, the money is returned by hand. */
  cancel: {
    action: string;
    /** `{code}` */
    prompt: string;
    body: string;
    /** `{days}`: shown only when the withdrawal days have passed. */
    late: string;
    confirm: string;
    back: string;
    /** `{amount}` and `{order}` */
    done: string;
  };
  /** A redeemed card whose session was cancelled in time goes back. */
  restore: {
    action: string;
    /** `{code}` */
    prompt: string;
    body: string;
    confirm: string;
    back: string;
    done: string;
  };
  redeemed: string;
  /** Finding one card by its code or its bank order, past the list's cap. */
  search: {
    label: string;
    placeholder: string;
    action: string;
    clear: string;
    invalid: string;
    none: string;
    /** `{query}` */
    showing: string;
  };
  /** Correcting the address a card is sent to. */
  recipient: {
    action: string;
    /** `{code}` */
    prompt: string;
    label: string;
    help: string;
    confirm: string;
    back: string;
    done: string;
  };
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
    | "scheduled"
    | "in_progress"
    | "rate_limited"
    | "not_cancellable"
    | "already_cancelled"
    | "not_redeemed"
    | "booking_active"
    | "not_editable",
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
    truncated:
      "Se muestran las 500 más recientes. Para una anterior, búscala por su código o su pedido.",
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
      cancelled:
        "Anulada. El importe se devuelve a mano en el portal de Redsys, con el pedido que figura bajo el código.",
      bookingCancelled: "Reserva cancelada: revisar Reponer",
      bookingUnreadable: "No se pudo comprobar la reserva canjeada.",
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
    cancel: {
      action: "Anular",
      prompt: "Anular la tarjeta {code}",
      body: "La tarjeta deja de servir: no se podrá canjear ni reenviar. El importe no se devuelve solo: hay que devolverlo en el portal de Redsys.",
      late: "Han pasado más de {days} días desde el pago, así que el plazo de desistimiento ya terminó. Anúlala solo si hay otra razón.",
      confirm: "Anular tarjeta",
      back: "Volver",
      done: "Tarjeta anulada. Devuelve {amount} en el portal de Redsys (pedido {order}).",
    },
    restore: {
      action: "Reponer",
      prompt: "Reponer la tarjeta {code}",
      body: "Hazlo solo si la sesión canjeada se canceló con 24 horas o más de antelación (cláusulas 3.2 y 3.6 de los Términos): la tarjeta vuelve a poder canjearse hasta su último día. Si se canceló dentro de las 24 horas, o la persona no vino, la sesión cuenta como usada y la tarjeta no se repone.",
      confirm: "Reponer tarjeta",
      back: "Volver",
      done: "Tarjeta repuesta: se puede volver a canjear.",
    },
    redeemed: "Tarjeta canjeada.",
    search: {
      label: "Buscar una tarjeta",
      placeholder: "ESS-XXXXXXXX o 12345678G001",
      action: "Buscar",
      clear: "Ver todas",
      invalid:
        "Escribe el código completo (ESS-XXXXXXXX) o el número de pedido (12345678G001).",
      none: "No hay ninguna tarjeta con ese código o pedido.",
      showing: "Resultado de la búsqueda de {query}.",
    },
    recipient: {
      action: "Corregir correo",
      prompt: "Corregir el correo de entrega de la tarjeta {code}",
      label: "Correo de entrega correcto",
      help: "Si la tarjeta aún no se ha enviado, saldrá a esta dirección el día previsto. Si ya se envió, pulsa Reenviar después.",
      confirm: "Guardar correo",
      back: "Volver",
      done: "Correo corregido. Si la tarjeta ya se había enviado, pulsa Reenviar para mandarla a la nueva dirección.",
    },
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
      scheduled:
        "Esta tarjeta está programada para otro día: se enviará sola ese día.",
      in_progress:
        "Esta tarjeta se está enviando ahora mismo, o acaba de cambiar. Recarga la lista en un par de minutos.",
      rate_limited: "Demasiados envíos seguidos. Espera unos minutos.",
      not_cancellable: "Esta tarjeta no se puede anular.",
      already_cancelled: "Esta tarjeta ya está anulada.",
      not_redeemed: "Esta tarjeta no está canjeada.",
      booking_active:
        "La reserva hecha para esta tarjeta sigue en pie: cancélala antes de reponer la tarjeta.",
      not_editable:
        "El correo de esta tarjeta ya no se puede cambiar: está canjeada, anulada o sin pagar.",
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
    truncated:
      "The 500 most recent are shown. For an older one, search by its code or its order.",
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
      cancelled:
        "Cancelled. The amount is returned by hand in the Redsys portal, with the order shown under the code.",
      bookingCancelled: "Booking cancelled: check Put back",
      bookingUnreadable: "The redeemed booking could not be checked.",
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
    cancel: {
      action: "Cancel card",
      prompt: "Cancel card {code}",
      body: "The card stops working: it can no longer be redeemed or sent again. The money does not go back by itself: it has to be returned in the Redsys portal.",
      late: "More than {days} days have passed since the payment, so the withdrawal period is over. Cancel it only if there is another reason.",
      confirm: "Cancel the card",
      back: "Back",
      done: "Card cancelled. Return {amount} in the Redsys portal (order {order}).",
    },
    restore: {
      action: "Put back",
      prompt: "Put back card {code}",
      body: "Do it only if the redeemed session was cancelled at least 24 hours ahead (clauses 3.2 and 3.6 of the Terms): the card can be redeemed again until its last day. If it was cancelled within the 24 hours, or the person did not come, the session counts as used and the card is not put back.",
      confirm: "Put the card back",
      back: "Back",
      done: "Card put back: it can be redeemed again.",
    },
    redeemed: "Card redeemed.",
    search: {
      label: "Find a card",
      placeholder: "ESS-XXXXXXXX or 12345678G001",
      action: "Search",
      clear: "Show all",
      invalid:
        "Type the whole code (ESS-XXXXXXXX) or the order number (12345678G001).",
      none: "There is no card with that code or order.",
      showing: "Search result for {query}.",
    },
    recipient: {
      action: "Fix email",
      prompt: "Fix the delivery email of card {code}",
      label: "Correct delivery email",
      help: "If the card has not been sent yet, it will go to this address on its day. If it was already sent, press Send again afterwards.",
      confirm: "Save email",
      back: "Back",
      done: "Email corrected. If the card had already been sent, press Send again to send it to the new address.",
    },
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
      scheduled:
        "This card is scheduled for a later day: it will be sent by itself that day.",
      in_progress:
        "This card is being sent right now, or has just changed. Reload the list in a couple of minutes.",
      rate_limited: "Too many sends in a row. Wait a few minutes.",
      not_cancellable: "This card cannot be cancelled.",
      already_cancelled: "This card is already cancelled.",
      not_redeemed: "This card is not redeemed.",
      booking_active:
        "The booking made for this card still stands: cancel it before putting the card back.",
      not_editable:
        "This card's email can no longer be changed: it is redeemed, cancelled or unpaid.",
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
