/**
 * What a refused Redsys payment means, in words the team can act on.
 *
 * The webhook keeps Redsys's own code on the booking's history
 * (`error = "Ds_Response 9915"`, see `app/api/webhooks/redsys/route.ts`),
 * because it is the only thing that tells a declined card from a client who
 * pressed «Cancelar» on the bank's page. This module turns that code into a
 * KIND, and the dashboard's messages say each kind in Spanish and English with
 * what to do about it. Pure and browser-safe.
 *
 * The codes and their meanings were read on 2026-12-15 from two secondary
 * lists that agree with each other (MONEI's "Redsys errors" page and a public
 * copy of the SIS table); Redsys's own PDF manual was not readable. 9078 is
 * worded differently by the two (no valid payment method for that card / that
 * operation not allowed for that card): both are "this card is not accepted".
 * A code that is not here is `unknown`, and the screen shows it as it came.
 */

export type RedsysReasonKind =
  | "user_cancelled"
  | "insufficient_funds"
  | "expired_card"
  | "wrong_cvv"
  | "authentication_failed"
  | "fraud_suspected"
  | "card_not_accepted"
  | "issuer_declined"
  | "issuer_unavailable"
  | "left_halfway"
  | "merchant_setup"
  | "system_error"
  | "unknown";

/** Every kind, in the order the messages list them (the tests walk it). */
export const REDSYS_REASON_KINDS: readonly RedsysReasonKind[] = [
  "user_cancelled",
  "insufficient_funds",
  "expired_card",
  "wrong_cvv",
  "authentication_failed",
  "fraud_suspected",
  "card_not_accepted",
  "issuer_declined",
  "issuer_unavailable",
  "left_halfway",
  "merchant_setup",
  "system_error",
  "unknown",
];

const KIND_OF_CODE: Readonly<Record<string, RedsysReasonKind>> = {
  // A petición del usuario se ha cancelado el pago.
  "9915": "user_cancelled",
  // Disponible insuficiente.
  "0116": "insufficient_funds",
  // Tarjeta caducada; fecha de caducidad errónea.
  "0101": "expired_card",
  "0191": "expired_card",
  // Código de seguridad (CVV2/CVC2) incorrecto.
  "0129": "wrong_cvv",
  // Error en la autenticación del titular; requiere autenticación SCA;
  // comercio con «titular seguro» y titular sin clave de compra segura.
  "0184": "authentication_failed",
  "0195": "authentication_failed",
  "9104": "authentication_failed",
  // Tarjeta en excepción transitoria o bajo sospecha de fraude (con retirada
  // de tarjeta); intentos de PIN excedidos.
  "0102": "fraud_suspected",
  "0202": "fraud_suspected",
  "0106": "fraud_suspected",
  // Operación no permitida para esa tarjeta o terminal; tarjeta no
  // registrada; tarjeta no efectiva; tarjeta ajena al servicio; número de
  // posiciones incorrecto; tipo de operación no permitida / sin método de pago
  // válido; tarjeta no existente; no cumple el check-digit; no permite
  // preautorizaciones.
  "0104": "card_not_accepted",
  "0118": "card_not_accepted",
  "0125": "card_not_accepted",
  "0180": "card_not_accepted",
  "9064": "card_not_accepted",
  "9078": "card_not_accepted",
  "9093": "card_not_accepted",
  "9253": "card_not_accepted",
  "9257": "card_not_accepted",
  // Denegación del emisor sin especificar motivo; denegada, no repetir (sin
  // actualizar datos, antes de 72 horas); rechazo servidores internacionales.
  "0190": "issuer_declined",
  "0172": "issuer_declined",
  "0173": "issuer_declined",
  "0174": "issuer_declined",
  "9094": "issuer_declined",
  // Emisor no disponible.
  "0912": "issuer_unavailable",
  "9912": "issuer_unavailable",
  // Otra transacción en curso con la misma tarjeta; en proceso de solicitud
  // de datos de tarjeta; redirigida al emisor a autenticar.
  "9997": "left_halfway",
  "9998": "left_halfway",
  "9999": "left_halfway",
  // Comercio no registrado en FUC; el comercio no permite operaciones
  // seguras por entrada; no puede preautorizar; restricciones en la entrada.
  "0904": "merchant_setup",
  "9218": "merchant_setup",
  "9256": "merchant_setup",
  "9261": "merchant_setup",
  // Error de sistema; pedido repetido; sesión incorrecta; errores de la
  // confirmación entre el comercio y el TPV.
  "0909": "system_error",
  "0913": "system_error",
  "0944": "system_error",
  "9913": "system_error",
  "9914": "system_error",
};

/**
 * Redsys's code as four digits («912» and «0912» are the same code), or null
 * for anything that is not one to four digits.
 */
export function normalizeRedsysCode(
  raw: string | null | undefined,
): string | null {
  const code = (raw ?? "").trim();
  if (!/^\d{1,4}$/.test(code)) return null;
  return code.padStart(4, "0");
}

/** The code inside a history entry's `error` (`"Ds_Response 9915"`). */
export function redsysCodeOfError(
  error: string | null | undefined,
): string | null {
  const match = /^Ds_Response\s+(\d{1,4})$/.exec((error ?? "").trim());
  return match ? normalizeRedsysCode(match[1]) : null;
}

/** The kind of a refusal; `unknown` for a code not listed or none at all. */
export function redsysReasonKind(
  code: string | null | undefined,
): RedsysReasonKind {
  const normalized = normalizeRedsysCode(code);
  if (!normalized) return "unknown";
  return KIND_OF_CODE[normalized] ?? "unknown";
}
