import { content, type MessageDefaults } from "./_content";

export const bookingPaymentIncomplete: MessageDefaults = {
  es: content(
    "No se ha completado el pago de tu reserva",
    "Tu reserva de {{service}} del {{date}} no se ha completado.",
    "Pago no completado",
    "{{first_name}}, tu reserva no se ha completado",
    [
      "No hemos recibido el pago de tu sesión de {{service}} del {{date}} a las {{time}}, así que la reserva no se ha realizado y esa hora ha quedado libre. Si todavía quieres esa cita, puedes retomarla con los mismos datos y pagar en un momento:",
    ],
    [
      "El enlace es válido durante 72 horas. Si para entonces esa hora ya está ocupada, podrás elegir otra.",
    ],
  ),
  en: content(
    "The payment for your booking was not completed",
    "Your {{service}} booking on {{date}} was not completed.",
    "Payment not completed",
    "{{first_name}}, your booking was not completed",
    [
      "We did not receive the payment for your {{service}} session on {{date}} at {{time}}, so the booking was not made and that time is free again. If you still want that appointment, you can resume it with the same details and pay in a moment:",
    ],
    [
      "The link is valid for 72 hours. If that time has been taken by then, you will be able to choose another.",
    ],
  ),
};
