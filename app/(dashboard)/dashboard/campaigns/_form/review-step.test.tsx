import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import es from "../../../../../messages/es/dashboard.json";
import en from "../../../../../messages/en/dashboard.json";
import {
  formReducer,
  formStateForStart,
  initialFormState,
  type FormState,
} from "./form-state";

process.env.NEXT_PUBLIC_INSFORGE_URL ??= "http://localhost:0";
process.env.NEXT_PUBLIC_INSFORGE_ANON_KEY ??= "test";
const { ReviewStep } = await import("./review-step");

const render = (state: FormState) =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale="es"
      timeZone="Atlantic/Canary"
      messages={{ dashboard: es }}
    >
      <ReviewStep
        audienceCount={{
          counting: false,
          failed: false,
          notReady: false,
          retry: () => {},
        }}
        state={state}
        onTest={async () => {}}
        onSendNow={async () => {}}
        onActivate={async () => {}}
      />
    </NextIntlClientProvider>,
  );

const written = (hello: string) => ({
  subject: `${hello}, asunto`,
  preheader: "",
  title: `${hello}, título`,
  doc: {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text: hello }] }],
  },
});
const both: FormState = {
  ...formReducer(
    { ...initialFormState, name: "Reapertura" },
    {
      type: "SET_CONTENT_BOTH",
      content: { es: written("Hola"), en: written("Hello") },
    },
  ),
  reach: { count: 174, en: 89, es: 85 },
};

describe("the ways out", () => {
  test("the test comes first and the send after it, with no time to set", () => {
    const html = render(both);
    expect(html.indexOf("Enviarme una prueba")).toBeGreaterThan(0);
    expect(html.indexOf("Enviarme una prueba")).toBeLessThan(
      html.indexOf("Enviar ahora"),
    );
    expect(html).not.toContain("datetime-local");
    expect(html).not.toContain("Programar");
  });

  test("an automated kind is switched on there instead", () => {
    const html = render({
      ...both,
      kind: "dateBased",
      trigger: { event: "birthday" },
    });
    expect(html.indexOf("Enviarme una prueba")).toBeLessThan(
      html.indexOf(">Activar<"),
    );
    expect(html).not.toContain("Enviar ahora");
  });
});

describe("what the steps above already say", () => {
  const whatsapp: FormState = {
    ...formStateForStart({ channel: "whatsapp", kind: "standard" }),
    reach: { count: 12, en: 5, es: 7 },
  };

  test("no language, drawn email or template here", () => {
    for (const html of [render(both), render(whatsapp)]) {
      expect(html).not.toContain('role="radiogroup"');
      expect(html).not.toContain(es.campaigns.content.previewLoading);
      expect(html).not.toContain("Hola, asunto");
    }
  });

  test("a WhatsApp campaign says where its test goes", () => {
    expect(render(whatsapp)).toContain(es.campaigns.review.whatsappTestHint);
    expect(render(both)).not.toContain(es.campaigns.review.whatsappTestHint);
  });
});

describe("a refusal about a template", () => {
  test("has a sentence that names the language", () => {
    expect(es.campaigns.errors.template_unavailable_in).toContain("{language}");
    expect(en.campaigns.errors.template_unavailable_in).toContain("{language}");
  });
});
