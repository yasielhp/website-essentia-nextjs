import type { GiftTreatment } from "@/lib/gifts/catalog";
import type { GiftDeskMethod } from "@/lib/gifts/desk-schema";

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
  /** The name of a row's link to the card's page. `{code}` */
  openRow: string;
  /** What only a card's own page says; the rest it takes from the columns. */
  detail: {
    notFound: string;
    back: string;
    price: string;
    dedication: string;
    created: string;
    booking: string;
    transaction: string;
  };
  /** The button to the page where the team makes a card. */
  create: string;
  loading: string;
  /** A confirm button while its call runs. */
  working: string;
  loadFailed: string;
  retry: string;
  empty: string;
  /** The table when the filters leave no card. */
  noMatch: string;
  /** A select nobody has touched yet, and its error. */
  selectOption: string;
  selectRequired: string;
  truncated: string;
  columns: {
    code: string;
    treatment: string;
    from: string;
    to: string;
    payment: string;
    status: string;
    delivery: string;
    expires: string;
  };
  /** How a card made by the team was paid, by the method. */
  methods: Record<GiftDeskMethod, string>;
  /** Under the code of a card made by the team, where a web one has its order. `{method}` */
  paidAtCentre: string;
  /** Where a card is; an order nobody paid is pending. */
  status: Record<
    "pending" | "paid" | "delivered" | "redeemed" | "cancelled",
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
    /** The same for a card paid at the centre: there is no bank order. */
    cancelledDesk: string;
    /** A card given away: nothing to return. */
    cancelledFree: string;
    /** the booking the card paid for was cancelled. */
    bookingCancelled: string;
    /** that booking could not be read. */
    bookingUnreadable: string;
  };
  /** Changing a card to redeemed. */
  redeem: {
    /** A session nobody is assigned to has no hours to choose. */
    noCalendar: string;
    confirm: string;
  };
  resend: { action: string; done: string };
  /** The withdrawal: the card stops working, the money is returned by hand. */
  cancel: {
    action: string;
    /** `{code}` */
    prompt: string;
    body: string;
    /** The same for a card paid at the centre. */
    bodyDesk: string;
    /** `{days}`: shown only when the withdrawal days have passed. */
    late: string;
    confirm: string;
    back: string;
    /** `{amount}` and `{order}` */
    done: string;
    /** `{amount}`: a card paid at the centre. */
    doneDesk: string;
    /** The same two for a card given away. */
    bodyFree: string;
    doneFree: string;
    /** `{amount}`: a card whose treatment was changed for a dearer one. */
    extra: string;
  };
  /** A redeemed card whose session was cancelled in time goes back. */
  restore: {
    /** `{code}` */
    prompt: string;
    body: string;
    confirm: string;
    back: string;
    done: string;
  };
  redeemed: string;
  /** Editing a card; its fields are named as in the form that makes one. */
  edit: {
    /** Beside the form of a card already sent. */
    sent: string;
    save: string;
    back: string;
    done: string;
  };
  /** Changing what the card gives. */
  change: {
    /** `{amount}`: what the new treatment costs over the card's worth. */
    extra: string;
    noExtra: string;
    done: string;
  };
  /** The page where the team makes a card paid at the centre. */
  form: {
    title: string;
    sections: {
      treatment: string;
      sender: string;
      recipient: string;
      delivery: string;
      payment: string;
    };
    treatmentPlaceholder: string;
    treatmentModal: string;
    /** The headings the services are listed under. */
    groups: Record<GiftTreatment["group"], string>;
    close: string;
    /** `{minutes}` and `{price}` */
    treatmentMeta: string;
    noTreatments: string;
    senderName: string;
    senderEmail: string;
    senderEmailHelp: string;
    recipientName: string;
    recipientEmail: string;
    message: string;
    /** `{count}` and `{max}` */
    messageCount: string;
    /** When the card goes out: the select. */
    delivery: string;
    deliveryNow: string;
    deliveryDate: string;
    deliverOn: string;
    /** `{time}` */
    deliverOnHelp: string;
    language: string;
    languages: Record<"es" | "en", string>;
    method: string;
    methodHelp: string;
    total: string;
    /** Closes a step and opens the next one. */
    next: string;
    submit: string;
    submitting: string;
    cancel: string;
    /** What a refused field says. `{months}` in `dateInvalid`. */
    fields: Record<
      | "required"
      | "emailInvalid"
      | "tooLong"
      | "invalidText"
      | "dateInvalid"
      | "chooseTreatment",
      string
    >;
    check: string;
    /** A call whose answer never came: the card may exist. */
    timeout: string;
    /** What the toast says once it is made. `{code}` */
    done: Record<"sent" | "scheduled" | "pending", string>;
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
    | "slot_taken"
    | "not_sendable"
    | "scheduled"
    | "in_progress"
    | "rate_limited"
    | "not_cancellable"
    | "already_cancelled"
    | "not_redeemed"
    | "booking_active"
    | "not_editable"
    | "day_locked"
    | "not_giftable"
    | "price_changed"
    | "treatment_changed",
    string
  >;
};

export const GIFT_COPY: Record<"es" | "en", GiftCopy> = {
  es: {
    title: "Tarjetas regalo",
    openRow: "Abrir la tarjeta {code}",
    detail: {
      notFound: "No existe esta tarjeta.",
      back: "Volver a las tarjetas",
      price: "Precio",
      dedication: "Dedicatoria",
      created: "Creada",
      booking: "Ir a la reserva",
      transaction: "Ver la transacción",
    },
    create: "Crear tarjeta",
    loading: "Cargando…",
    working: "Un momento…",
    loadFailed: "No se han podido cargar las tarjetas.",
    retry: "Reintentar",
    empty: "Todavía no hay tarjetas regalo.",
    noMatch: "Ninguna tarjeta coincide con los filtros.",
    selectOption: "Selecciona una opción",
    selectRequired: "Elige una opción.",
    truncated: "Se muestran las 500 más recientes.",
    columns: {
      code: "Código",
      treatment: "Servicio",
      from: "De",
      to: "Para",
      payment: "Pago",
      status: "Estado",
      delivery: "Entrega",
      expires: "Caduca",
    },
    methods: {
      cash: "Efectivo",
      card: "Tarjeta",
      transfer: "Transferencia",
      other: "Otro",
      free: "Gratis",
    },
    paidAtCentre: "En el centro · {method}",
    status: {
      pending: "Pendiente",
      paid: "Por enviar",
      delivered: "Enviada",
      redeemed: "Canjeada",
      cancelled: "Cancelada",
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
        "Anulada. El importe se devuelve a mano en el portal de Redsys, con el pedido que figura en la ficha.",
      cancelledDesk:
        "Anulada. Se cobró en el centro: el importe se devuelve en el centro.",
      cancelledFree: "Anulada. Era gratuita: no hay nada que devolver.",
      bookingCancelled: "Reserva cancelada: revisa si se repone",
      bookingUnreadable: "No se pudo comprobar la reserva canjeada.",
    },
    redeem: {
      noCalendar: "Este servicio no tiene agenda: se canjea sin reserva.",
      confirm: "Canjear",
    },
    resend: { action: "Reenviar", done: "Enviada de nuevo." },
    cancel: {
      action: "Anular",
      prompt: "Anular la tarjeta {code}",
      body: "La tarjeta deja de servir: no se podrá canjear ni reenviar. El importe no se devuelve solo: hay que devolverlo en el portal de Redsys.",
      bodyDesk:
        "La tarjeta deja de servir: no se podrá canjear ni reenviar. El importe no se devuelve solo: se cobró en el centro y hay que devolverlo allí.",
      late: "Han pasado más de {days} días desde el pago, así que el plazo de desistimiento ya terminó. Anúlala solo si hay otra razón.",
      confirm: "Anular tarjeta",
      back: "Volver",
      done: "Tarjeta anulada. Devuelve {amount} en el portal de Redsys (pedido {order}).",
      doneDesk: "Tarjeta anulada. Devuelve {amount} en el centro.",
      bodyFree:
        "La tarjeta deja de servir: no se podrá canjear ni reenviar. Era gratuita: no hay nada que devolver.",
      doneFree: "Tarjeta anulada.",
      extra:
        "Devuelve además en el centro los {amount} que se cobraron al cambiar de servicio.",
    },
    restore: {
      prompt: "Reponer la tarjeta {code}",
      body: "Hazlo solo si la sesión canjeada se canceló con 24 horas o más de antelación (cláusulas 3.2 y 3.6 de los Términos): la tarjeta vuelve a poder canjearse hasta su último día. Si se canceló dentro de las 24 horas, o la persona no vino, la sesión cuenta como usada y la tarjeta no se repone.",
      confirm: "Reponer tarjeta",
      back: "Volver",
      done: "Tarjeta repuesta: se puede volver a canjear.",
    },
    redeemed: "Tarjeta canjeada.",
    edit: {
      sent: "Los cambios se ven al reenviarla.",
      save: "Guardar",
      back: "Volver",
      done: "Cambios guardados.",
    },
    change: {
      extra: "Diferencia a cobrar: {amount}",
      noExtra: "Sin diferencia que cobrar.",
      done: "Servicio cambiado.",
    },
    form: {
      title: "Nueva tarjeta regalo",
      sections: {
        treatment: "Servicio",
        sender: "Quién la regala",
        recipient: "Quién la recibe",
        delivery: "Entrega",
        payment: "Cobro",
      },
      treatmentPlaceholder: "Selecciona un servicio",
      treatmentModal: "Elige un servicio",
      groups: {
        facial: "Faciales",
        body: "Corporales",
        experience: "Experiencias",
        iv: "Terapia IV",
      },
      close: "Cerrar",
      treatmentMeta: "{minutes} min · {price}",
      noTreatments: "Ahora mismo no hay ningún servicio que se pueda regalar.",
      senderName: "Nombre",
      senderEmail: "Correo electrónico",
      senderEmailHelp: "Aquí llega el justificante de la compra.",
      recipientName: "Nombre",
      recipientEmail: "Correo de entrega",
      message: "Dedicatoria",
      messageCount: "{count} / {max}",
      delivery: "Cuándo se envía",
      deliveryNow: "Enviar inmediatamente",
      deliveryDate: "Programar",
      deliverOn: "Fecha de entrega",
      deliverOnHelp: "Sale ese día a partir de las {time} (hora de Canarias).",
      language: "Idioma de los correos",
      languages: { es: "Español", en: "Inglés" },
      method: "Cómo se ha cobrado",
      methodHelp: "Cobra antes de crearla: la tarjeta sirve desde ese momento.",
      total: "Total cobrado",
      next: "Continuar",
      submit: "Crear tarjeta",
      submitting: "Creando…",
      cancel: "Cancelar",
      fields: {
        required: "Este campo es obligatorio.",
        emailInvalid: "Revisa el correo: falta algo o sobra algún carácter.",
        tooLong: "El texto es demasiado largo.",
        invalidText: "Usa solo texto, sin etiquetas ni caracteres especiales.",
        dateInvalid: "Elige un día entre hoy y dentro de {months} meses.",
        chooseTreatment: "Selecciona un servicio.",
      },
      check: "Revisa los campos marcados en rojo.",
      timeout:
        "Tarda demasiado: puede que la tarjeta se haya creado. Mira la lista antes de repetirlo.",
      done: {
        sent: "Tarjeta {code} creada y enviada.",
        scheduled: "Tarjeta {code} creada. Se enviará el día elegido.",
        pending:
          "Tarjeta {code} creada. El envío aún no está confirmado: compruébalo en la lista.",
      },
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
      slot_taken: "Esa hora ya no está libre. Elige otra.",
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
        "Esta tarjeta ya no se puede editar: está canjeada, anulada o sin pagar.",
      day_locked: "Ya se ha enviado: la fecha de entrega no se puede cambiar.",
      not_giftable: "Ese servicio ya no se puede regalar. Elige otro.",
      price_changed:
        "El precio de ese servicio acaba de cambiar. Comprueba el total y vuelve a crear la tarjeta.",
      treatment_changed:
        "La tarjeta o el precio acaban de cambiar y no se ha guardado nada. Revísalo y repítelo.",
    },
  },
  en: {
    title: "Gift cards",
    openRow: "Open card {code}",
    detail: {
      notFound: "This card does not exist.",
      back: "Back to gift cards",
      price: "Price",
      dedication: "Dedication",
      created: "Created",
      booking: "Go to the booking",
      transaction: "See the transaction",
    },
    create: "Create card",
    loading: "Loading…",
    working: "One moment…",
    loadFailed: "The cards could not be loaded.",
    retry: "Try again",
    empty: "There are no gift cards yet.",
    noMatch: "No card matches the filters.",
    selectOption: "Select an option",
    selectRequired: "Choose an option.",
    truncated: "The 500 most recent are shown.",
    columns: {
      code: "Code",
      treatment: "Service",
      from: "From",
      to: "To",
      payment: "Payment",
      status: "Status",
      delivery: "Delivery",
      expires: "Expires",
    },
    methods: {
      cash: "Cash",
      card: "Card",
      transfer: "Bank transfer",
      other: "Other",
      free: "Free",
    },
    paidAtCentre: "At the centre · {method}",
    status: {
      pending: "Pending",
      paid: "To be sent",
      delivered: "Sent",
      redeemed: "Redeemed",
      cancelled: "Cancelled",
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
        "Cancelled. The amount is returned by hand in the Redsys portal, with the order shown on its page.",
      cancelledDesk:
        "Cancelled. It was paid at the centre: the amount is returned at the centre.",
      cancelledFree: "Cancelled. It was free: there is nothing to return.",
      bookingCancelled: "Booking cancelled: check whether to put it back",
      bookingUnreadable: "The redeemed booking could not be checked.",
    },
    redeem: {
      noCalendar:
        "This service has no calendar: it is redeemed without a booking.",
      confirm: "Redeem",
    },
    resend: { action: "Send again", done: "Sent again." },
    cancel: {
      action: "Cancel card",
      prompt: "Cancel card {code}",
      body: "The card stops working: it can no longer be redeemed or sent again. The money does not go back by itself: it has to be returned in the Redsys portal.",
      bodyDesk:
        "The card stops working: it can no longer be redeemed or sent again. The money does not go back by itself: it was paid at the centre and has to be returned there.",
      late: "More than {days} days have passed since the payment, so the withdrawal period is over. Cancel it only if there is another reason.",
      confirm: "Cancel the card",
      back: "Back",
      done: "Card cancelled. Return {amount} in the Redsys portal (order {order}).",
      doneDesk: "Card cancelled. Return {amount} at the centre.",
      bodyFree:
        "The card stops working: it can no longer be redeemed or sent again. It was free: there is nothing to return.",
      doneFree: "Card cancelled.",
      extra:
        "Also return at the centre the {amount} collected when the service was changed.",
    },
    restore: {
      prompt: "Put back card {code}",
      body: "Do it only if the redeemed session was cancelled at least 24 hours ahead (clauses 3.2 and 3.6 of the Terms): the card can be redeemed again until its last day. If it was cancelled within the 24 hours, or the person did not come, the session counts as used and the card is not put back.",
      confirm: "Put the card back",
      back: "Back",
      done: "Card put back: it can be redeemed again.",
    },
    redeemed: "Card redeemed.",
    edit: {
      sent: "Changes show when you resend it.",
      save: "Save",
      back: "Back",
      done: "Changes saved.",
    },
    change: {
      extra: "Difference to collect: {amount}",
      noExtra: "No difference to collect.",
      done: "Service changed.",
    },
    form: {
      title: "New gift card",
      sections: {
        treatment: "Service",
        sender: "Who gives it",
        recipient: "Who receives it",
        delivery: "Delivery",
        payment: "Payment",
      },
      treatmentPlaceholder: "Select a service",
      treatmentModal: "Choose a service",
      groups: {
        facial: "Facials",
        body: "Body",
        experience: "Experiences",
        iv: "IV therapy",
      },
      close: "Close",
      treatmentMeta: "{minutes} min · {price}",
      noTreatments: "There is no service that can be given right now.",
      senderName: "Name",
      senderEmail: "Email",
      senderEmailHelp: "The purchase receipt goes here.",
      recipientName: "Name",
      recipientEmail: "Delivery email",
      message: "Message",
      messageCount: "{count} / {max}",
      delivery: "When it is sent",
      deliveryNow: "Send straight away",
      deliveryDate: "Schedule it",
      deliverOn: "Delivery date",
      deliverOnHelp: "It goes out that day from {time} (Canary Islands time).",
      language: "Language of the emails",
      languages: { es: "Spanish", en: "English" },
      method: "How it was paid",
      methodHelp:
        "Take the payment before creating it: the card works from that moment.",
      total: "Total paid",
      next: "Continue",
      submit: "Create card",
      submitting: "Creating…",
      cancel: "Cancel",
      fields: {
        required: "This field is required.",
        emailInvalid:
          "Check the email: something is missing or there is an extra character.",
        tooLong: "The text is too long.",
        invalidText: "Use plain text only, without tags or special characters.",
        dateInvalid: "Choose a day between today and {months} months from now.",
        chooseTreatment: "Select a service.",
      },
      check: "Check the fields marked in red.",
      timeout:
        "It is taking too long: the card may have been created. Look at the list before trying again.",
      done: {
        sent: "Card {code} created and sent.",
        scheduled: "Card {code} created. It will be sent on the chosen day.",
        pending:
          "Card {code} created. The delivery is not confirmed yet: check it in the list.",
      },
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
      slot_taken: "That time is no longer free. Choose another.",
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
        "This card can no longer be edited: it is redeemed, cancelled or unpaid.",
      day_locked: "It has already been sent: the delivery date cannot change.",
      not_giftable: "That service can no longer be given. Choose another.",
      price_changed:
        "The price of that service has just changed. Check the total and create the card again.",
      treatment_changed:
        "The card or the price has just changed and nothing was saved. Check it and try again.",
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
