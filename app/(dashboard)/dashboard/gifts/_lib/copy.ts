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
  intro: string;
  /** The button to the page where the team makes a card. */
  create: string;
  loading: string;
  loadFailed: string;
  retry: string;
  empty: string;
  truncated: string;
  /** The two views over the table: the cards, and the orders never paid. */
  views: { label: string; cards: string; unpaid: string };
  /** The table of unpaid orders with none in it. */
  noUnpaid: string;
  columns: {
    code: string;
    treatment: string;
    from: string;
    to: string;
    status: string;
    delivery: string;
    expires: string;
    actions: string;
  };
  /** How a card made by the team was paid, by the method. */
  methods: Record<GiftDeskMethod, string>;
  /** Under the code of a card made by the team, where a web one has its order. `{method}` */
  paidAtCentre: string;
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
    /** The same for a card paid at the centre: there is no bank order. */
    cancelledDesk: string;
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
  /** The page where an administrator chooses what can be given. */
  catalog: {
    /** Also the button that opens it. */
    title: string;
    intro: string;
    groups: Record<"facial" | "body" | "experience" | "iv", string>;
    ivHelp: string;
    /** `{name}` */
    switchLabel: string;
    /** Why a switch is locked. */
    blocked: Record<"session_off" | "service_off" | "incomplete", string>;
    toSettings: string;
    /** The three cards of the home page's gifts band. */
    home: {
      title: string;
      intro: string;
      /** `{number}` */
      place: string;
      automatic: string;
      automaticHelp: string;
      /** One of the featured cannot be given any more. */
      gone: string;
    };
    save: string;
    saving: string;
    saved: string;
    /** A save whose answer never came: it may have been made. */
    timeout: string;
  };
  /** The page where the team makes a card paid at the centre. */
  form: {
    title: string;
    intro: string;
    sections: {
      treatment: string;
      sender: string;
      recipient: string;
      delivery: string;
      payment: string;
    };
    treatment: string;
    treatmentPlaceholder: string;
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
    | "booking_not_found"
    | "not_sendable"
    | "scheduled"
    | "in_progress"
    | "rate_limited"
    | "not_cancellable"
    | "already_cancelled"
    | "not_redeemed"
    | "booking_active"
    | "not_editable"
    | "not_giftable"
    | "price_changed",
    string
  >;
};

export const GIFT_COPY: Record<"es" | "en", GiftCopy> = {
  es: {
    title: "Tarjetas regalo",
    intro:
      "Las compradas en la web y las creadas aquí. Se canjean al reservar la sesión en recepción.",
    create: "Crear tarjeta",
    loading: "Cargando…",
    loadFailed: "No se han podido cargar las tarjetas.",
    retry: "Reintentar",
    empty: "Todavía no hay tarjetas regalo.",
    truncated: "Se muestran las 500 más recientes.",
    views: {
      label: "Qué se muestra",
      cards: "Tarjetas",
      unpaid: "Sin pagar",
    },
    noUnpaid: "No hay pedidos sin pagar.",
    columns: {
      code: "Código",
      treatment: "Tratamiento",
      from: "De",
      to: "Para",
      status: "Estado",
      delivery: "Entrega",
      expires: "Caduca",
      actions: "Acciones",
    },
    methods: {
      cash: "Efectivo",
      card: "Tarjeta",
      transfer: "Transferencia",
      other: "Otro",
    },
    paidAtCentre: "En el centro · {method}",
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
      cancelledDesk:
        "Anulada. Se cobró en el centro: el importe se devuelve en el centro.",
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
      bodyDesk:
        "La tarjeta deja de servir: no se podrá canjear ni reenviar. El importe no se devuelve solo: se cobró en el centro y hay que devolverlo allí.",
      late: "Han pasado más de {days} días desde el pago, así que el plazo de desistimiento ya terminó. Anúlala solo si hay otra razón.",
      confirm: "Anular tarjeta",
      back: "Volver",
      done: "Tarjeta anulada. Devuelve {amount} en el portal de Redsys (pedido {order}).",
      doneDesk: "Tarjeta anulada. Devuelve {amount} en el centro.",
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
    recipient: {
      action: "Corregir correo",
      prompt: "Corregir el correo de entrega de la tarjeta {code}",
      label: "Correo de entrega correcto",
      help: "Si la tarjeta aún no se ha enviado, saldrá a esta dirección el día previsto. Si ya se envió, pulsa Reenviar después.",
      confirm: "Guardar correo",
      back: "Volver",
      done: "Correo corregido. Si la tarjeta ya se había enviado, pulsa Reenviar para mandarla a la nueva dirección.",
    },
    catalog: {
      title: "Qué se puede regalar",
      intro:
        "Activa los tratamientos que se venden como tarjeta regalo y elige los tres que salen en la página de inicio.",
      groups: {
        facial: "Faciales",
        body: "Corporales",
        experience: "Experiencias",
        iv: "Terapia IV",
      },
      ivHelp:
        "Se hacen siempre tras una valoración individual. A quien compra la tarjeta se le avisa antes de pagar.",
      switchLabel: "Se puede regalar {name}",
      blocked: {
        session_off:
          "Su tipo de sesión está apagado, así que no se puede regalar.",
        service_off:
          "Su servicio no se puede reservar en la web, así que no se puede regalar.",
        incomplete:
          "Le falta el precio o la duración, así que no se puede regalar.",
      },
      toSettings: "Ir a Ajustes",
      home: {
        title: "Destacados en la página de inicio",
        intro:
          "Los tres tratamientos del bloque de regalos, en este orden. Cámbialos cuando quieras promocionar otros.",
        place: "Tarjeta {number}",
        automatic: "Automático",
        automaticHelp: "La web pone uno que se pueda regalar.",
        gone: "Uno de los que tenías destacados ya no se puede regalar: en su lugar saldrá otro.",
      },
      save: "Guardar",
      saving: "Guardando…",
      saved: "Cambios guardados. Ya se ven en la web.",
      timeout:
        "Tarda demasiado: puede que se haya guardado. Vuelve a cargar la página para comprobarlo.",
    },
    form: {
      title: "Nueva tarjeta regalo",
      intro:
        "Para una tarjeta que se cobra en el centro. Al crearla queda pagada, se envía el justificante a quien la regala y la tarjeta a quien la recibe.",
      sections: {
        treatment: "Tratamiento",
        sender: "Quién la regala",
        recipient: "Quién la recibe",
        delivery: "Entrega",
        payment: "Cobro",
      },
      treatment: "Tratamiento que se regala",
      treatmentPlaceholder: "Elige un tratamiento",
      treatmentMeta: "{minutes} min · {price}",
      noTreatments:
        "Ahora mismo no hay ningún tratamiento que se pueda regalar.",
      senderName: "Nombre",
      senderEmail: "Correo electrónico",
      senderEmailHelp: "Aquí llega el justificante de la compra.",
      recipientName: "Nombre",
      recipientEmail: "Correo de entrega",
      message: "Dedicatoria",
      messageCount: "{count} / {max}",
      deliveryNow: "Enviar inmediatamente",
      deliveryDate: "Programar",
      deliverOn: "Fecha de entrega",
      deliverOnHelp: "Sale ese día a partir de las {time} (hora de Canarias).",
      language: "Idioma de los correos",
      languages: { es: "Español", en: "Inglés" },
      method: "Cómo se ha cobrado",
      methodHelp: "Cobra antes de crearla: la tarjeta sirve desde ese momento.",
      total: "Total cobrado",
      submit: "Crear tarjeta",
      submitting: "Creando…",
      cancel: "Cancelar",
      fields: {
        required: "Este campo es obligatorio.",
        emailInvalid: "Revisa el correo: falta algo o sobra algún carácter.",
        tooLong: "El texto es demasiado largo.",
        invalidText: "Usa solo texto, sin etiquetas ni caracteres especiales.",
        dateInvalid: "Elige un día entre hoy y dentro de {months} meses.",
        chooseTreatment: "Elige un tratamiento.",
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
      not_giftable: "Ese tratamiento ya no se puede regalar. Elige otro.",
      price_changed:
        "El precio de ese tratamiento acaba de cambiar. Comprueba el total y vuelve a crear la tarjeta.",
    },
  },
  en: {
    title: "Gift cards",
    intro:
      "The ones bought on the website and the ones made here. They are redeemed when the session is booked at reception.",
    create: "Create card",
    loading: "Loading…",
    loadFailed: "The cards could not be loaded.",
    retry: "Try again",
    empty: "There are no gift cards yet.",
    truncated: "The 500 most recent are shown.",
    views: { label: "What is shown", cards: "Cards", unpaid: "Unpaid" },
    noUnpaid: "There are no unpaid orders.",
    columns: {
      code: "Code",
      treatment: "Treatment",
      from: "From",
      to: "To",
      status: "Status",
      delivery: "Delivery",
      expires: "Expires",
      actions: "Actions",
    },
    methods: {
      cash: "Cash",
      card: "Card",
      transfer: "Bank transfer",
      other: "Other",
    },
    paidAtCentre: "At the centre · {method}",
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
      cancelledDesk:
        "Cancelled. It was paid at the centre: the amount is returned at the centre.",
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
      bodyDesk:
        "The card stops working: it can no longer be redeemed or sent again. The money does not go back by itself: it was paid at the centre and has to be returned there.",
      late: "More than {days} days have passed since the payment, so the withdrawal period is over. Cancel it only if there is another reason.",
      confirm: "Cancel the card",
      back: "Back",
      done: "Card cancelled. Return {amount} in the Redsys portal (order {order}).",
      doneDesk: "Card cancelled. Return {amount} at the centre.",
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
    recipient: {
      action: "Fix email",
      prompt: "Fix the delivery email of card {code}",
      label: "Correct delivery email",
      help: "If the card has not been sent yet, it will go to this address on its day. If it was already sent, press Send again afterwards.",
      confirm: "Save email",
      back: "Back",
      done: "Email corrected. If the card had already been sent, press Send again to send it to the new address.",
    },
    catalog: {
      title: "What can be given",
      intro:
        "Switch on the treatments sold as a gift card and choose the three shown on the home page.",
      groups: {
        facial: "Facials",
        body: "Body",
        experience: "Experiences",
        iv: "IV therapy",
      },
      ivHelp:
        "They always follow an individual assessment. The buyer is told before paying.",
      switchLabel: "{name} can be given",
      blocked: {
        session_off: "Its session type is switched off, so it cannot be given.",
        service_off:
          "Its service cannot be booked on the website, so it cannot be given.",
        incomplete: "It has no price or no length, so it cannot be given.",
      },
      toSettings: "Go to Settings",
      home: {
        title: "Featured on the home page",
        intro:
          "The three treatments of the gifts block, in this order. Change them whenever you want to promote others.",
        place: "Card {number}",
        automatic: "Automatic",
        automaticHelp: "The site shows one that can be given.",
        gone: "One of your featured treatments can no longer be given: another will be shown in its place.",
      },
      save: "Save",
      saving: "Saving…",
      saved: "Changes saved. They are on the site now.",
      timeout:
        "It is taking too long: it may have been saved. Reload the page to check.",
    },
    form: {
      title: "New gift card",
      intro:
        "For a card paid at the centre. Once created it is paid: the receipt goes to the person giving it and the card to the person receiving it.",
      sections: {
        treatment: "Treatment",
        sender: "Who gives it",
        recipient: "Who receives it",
        delivery: "Delivery",
        payment: "Payment",
      },
      treatment: "Treatment to give",
      treatmentPlaceholder: "Choose a treatment",
      treatmentMeta: "{minutes} min · {price}",
      noTreatments: "There is no treatment that can be given right now.",
      senderName: "Name",
      senderEmail: "Email",
      senderEmailHelp: "The purchase receipt goes here.",
      recipientName: "Name",
      recipientEmail: "Delivery email",
      message: "Message",
      messageCount: "{count} / {max}",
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
        chooseTreatment: "Choose a treatment.",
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
      not_giftable: "That treatment can no longer be given. Choose another.",
      price_changed:
        "The price of that treatment has just changed. Check the total and create the card again.",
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
