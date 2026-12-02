import { emailBase, escapeHtml } from "./_base";

/**
 * The two emails that carry a six-digit code: the one that resets a password
 * and the one that confirms an address.
 *
 * Plain templates, NOT part of the editable-message catalogue (like the lock
 * emails): a client who cannot read this one cannot sign in to change it, and
 * the code is the whole message. They carry no link on purpose. The person
 * types the code into the page that asked for it, and the server checks it
 * with the Auth server, so there is nothing for a mail scanner to open and
 * nothing to build an allow-list of redirects for.
 *
 * Nothing here says how long the code lasts: that is the Auth server's
 * setting, and a figure written here would go on being said after it changed.
 */

type Kind = "reset" | "verify";

type Copy = {
  preheader: string;
  kicker: string;
  heading: (name: string) => string;
  lead: string;
  codeLabel: string;
  notYou: string;
};

const COPY: Record<Kind, Record<"en" | "es", Copy>> = {
  reset: {
    es: {
      preheader: "Tu código para elegir una contraseña nueva.",
      kicker: "Restablecer contraseña",
      heading: (name) => (name ? `Hola, ${name}.` : "Hola."),
      lead: "Escribe este código en la página donde pediste cambiar tu contraseña:",
      codeLabel: "Tu código",
      notYou:
        "Si no lo has pedido tú, ignora este correo: tu contraseña no cambia mientras no se use el código. No lo compartas con nadie, tampoco con nosotros.",
    },
    en: {
      preheader: "Your code to choose a new password.",
      kicker: "Reset your password",
      heading: (name) => (name ? `Hello, ${name}.` : "Hello."),
      lead: "Enter this code on the page where you asked to change your password:",
      codeLabel: "Your code",
      notYou:
        "If you did not ask for it, ignore this email: your password does not change unless the code is used. Do not share it with anybody, including us.",
    },
  },
  verify: {
    es: {
      preheader: "Tu código para confirmar tu correo.",
      kicker: "Confirma tu correo",
      heading: (name) => (name ? `Hola, ${name}.` : "Hola."),
      lead: "Escribe este código en la página donde creaste tu cuenta:",
      codeLabel: "Tu código",
      notYou:
        "Si no has creado una cuenta en Essentia, ignora este correo. No compartas el código con nadie.",
    },
    en: {
      preheader: "Your code to confirm your email.",
      kicker: "Confirm your email",
      heading: (name) => (name ? `Hello, ${name}.` : "Hello."),
      lead: "Enter this code on the page where you created your account:",
      codeLabel: "Your code",
      notYou:
        "If you did not create an account with Essentia, ignore this email. Do not share the code with anybody.",
    },
  },
};

function codeEmail(
  kind: Kind,
  {
    name,
    code,
    locale = "en",
  }: { name: string; code: string; locale?: "en" | "es" },
): string {
  const copy = COPY[kind][locale];
  return emailBase({
    locale,
    preheader: copy.preheader,
    body: `
      <p style="margin:0 0 8px;font-size:14px;color:#4a6767;text-transform:uppercase;letter-spacing:1px;">${copy.kicker}</p>
      <h1 style="margin:0 0 16px;font-size:24px;font-weight:600;color:#103838;line-height:1.3;">
        ${escapeHtml(copy.heading(name))}
      </h1>
      <p style="margin:0 0 16px;font-size:16px;color:#335554;line-height:1.6;">
        ${copy.lead}
      </p>
      <table width="100%" cellpadding="0" cellspacing="0" style="margin:24px 0;">
        <tr>
          <td align="center" style="background-color:#f5f2ed;border-radius:12px;padding:20px 12px;">
            <p style="margin:0 0 6px;font-size:12px;color:#4a6767;text-transform:uppercase;letter-spacing:1px;">${copy.codeLabel}</p>
            <p style="margin:0;font-size:34px;font-weight:600;color:#103838;letter-spacing:8px;font-family:'DM Sans',monospace;">${escapeHtml(code)}</p>
          </td>
        </tr>
      </table>
      <p style="margin:0;font-size:14px;color:#4a6767;line-height:1.6;">
        ${copy.notYou}
      </p>
    `,
  });
}

/** The code that lets a person choose a new password. */
export function passwordResetCodeEmail(input: {
  name: string;
  code: string;
  locale?: "en" | "es";
}): string {
  return codeEmail("reset", input);
}

/** The code that confirms an address. */
export function verificationCodeEmail(input: {
  name: string;
  code: string;
  locale?: "en" | "es";
}): string {
  return codeEmail("verify", input);
}

export const RESET_CODE_SUBJECT = {
  es: "Tu código para restablecer la contraseña de Essentia",
  en: "Your Essentia password reset code",
} as const;

export const VERIFY_CODE_SUBJECT = {
  es: "Tu código de verificación de Essentia",
  en: "Your Essentia verification code",
} as const;
