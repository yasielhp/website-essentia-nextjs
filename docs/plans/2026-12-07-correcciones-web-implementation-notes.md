# Correcciones web: notas de implementación

Fecha: 2026-12-07. Rama: `corr/integration` (desde `6f993032`). Plan: `2026-12-07-correcciones-web-plan.md`. Texto exacto del PDF y decisiones de la reunión: `2026-12-07-correcciones-web-source.md`.

**Estado en una frase.** Las fases 1, 2.1 a 2.3, 3 y 4A están construidas y montadas, **nada se ha visto en un navegador y nada ha tocado Redsys, Resend, WhatsApp ni la base de datos**. Después de la integración se ejecutaron la suite completa (11 834 tests, 0 fallos) y `next build`, que construye limpio. La revisión y el resumen de lo que falta están en `2026-12-07-correcciones-web-pendientes.md`. Los regalos se entregan **apagados** (`GIFTS_ON_SALE = false`) y su migración **no está aplicada**. Los textos legales (Términos y Privacidad) **no se han tocado**. Todo el inglés es una propuesta que Alex tiene que revisar.

No están hechas: fase 2.4 (mensaje automático de WhatsApp), 2.5 (enlace de pago), 4B (canje online), 5 (ventana con correo), 6 (Essentia Signature) y 1.7 (Kinéa Signature). El repaso de «salud» (1.3) solo se **listó**: no se cambió nada más allá de lo que el PDF pide.

---

## 1. Qué hay en la rama

Cinco pistas, fusionadas en este orden con fusiones no rápidas (`--no-ff`), más un commit de montaje:

| Orden | Rama       | Fusión     | Contenido                                                                |
| ----- | ---------- | ---------- | ------------------------------------------------------------------------ |
| 1     | `corr/t4a` | `6434ab8b` | Regalos: contrato, migración, checkout, webhook, correos, cron, panel    |
| 2     | `corr/t1`  | `286ddeb2` | Portada, Sobre nosotros, menú (Método Essentia), introducción de bonos   |
| 3     | `corr/t2`  | `552e397c` | Dos formas de reservar, botón de ayuda, texto del pago completo          |
| 4     | `corr/t3`  | `8bf5b8e4` | Bloque del método en la portada y ficha propia del Drenaje Linfático     |
| 5     | `corr/t4b` | `e9abc84c` | Regalos, parte pública: página, botón en fichas, sección de la portada   |
| 6     | (montaje)  | `e1b8c0cd` | Espacios de nombres, portada, menú «Regala Essentia», botón en el método |

Las cinco ramas existían; ninguna pista falló.

**Conflictos y cómo se resolvieron**

- `corr/t4a` y la base: T4a salió de `7cf06417`, no de `6f993032`. Único conflicto real: `messages/{es,en}/dashboard.json`, donde la base añadió `breadcrumbs.sections.whatsapp` y T4a `gifts` en el mismo sitio. Se quedaron las dos.
- `corr/t4b` traía **sus propios borradores** (`stubs`, commit `9696f9d2`) de los seis módulos del contrato de T4a: `app/constants/gifts.ts`, `app/lib/gifts/{switch,rules,catalog,schema,urls}.ts`. Los seis chocaron (add/add). Se quedaron **los de T4a** (los reales). `tsc` pasó limpio justo después, así que las firmas que T4b supuso coincidían con las de T4a.
- `app/(site)/[locale]/(page)/wellness/manual-therapies/[slug]/page.tsx`: T3 (vista del método) y T4b (botón de regalo) tocaron los `import`. Se quedaron los dos. El cuerpo se fusionó solo: un único `<View … gift={gift} />` elige entre `MethodTreatmentView` y `ServiceDetailView`.

**Dos arreglos que no eran de nadie y salieron al juntar**

1. `app/components/sections/gifts/form-model.ts` (T4b) leía del esquema de T4a solo `issue.code === "too_big"`. El esquema real expresa «demasiado largo» como el mensaje `tooLong` de una `refine` (código `custom`), así que una dedicatoria larga se pintaba como «texto no válido». Ahora lo lee de las dos formas (`isTooLong`).
2. `app/components/gifts/gift-tier.test.ts` (T4b) guardaba el módulo real con `await import(...)` a secas y lo «restauraba» con él mismo. En Bun el espacio de nombres del módulo es vivo, así que no restauraba nada y `switch.test.ts` (T4a) veía el interruptor falseado si corría después. Ahora guarda una **copia** (`{ ...(await import(...)) }`), como ya hacía el test de la ruta de T4a.

Un tercero, trivial: `app/constants/gifts.ts` citaba el nombre de la tabla en un comentario y `gifts-writes.test.ts` («nada del lado del navegador nombra la tabla») lo leía como una infracción, porque T4b ahora importa esa constante desde el navegador. Se reescribió el comentario.

---

## 2. Qué se construyó, por pista

### T1 · Textos y menú (fase 1)

- **1.1 Portada.** Titular «La belleza de cuidarte / desde dentro» en las dos líneas del hero; el subtítulo del PDF sigue siendo el `<h1>`. `hero.tsx` no se tocó.
- **1.2 Sobre nosotros.** Titular y texto nuevos en el bloque de la portada (`home.about`) y en la cabecera de `/sobre-nosotros` (`about.hero`). Un test fija que los dos dicen lo mismo y que «salud con presencia» ya no está.
- **1.4 Menú.** «Método Essentia» es un enlace simple (sin panel) a la ficha del Drenaje Linfático Integrativo. Su dirección sale de `SERVICE_ROUTES` + el id del tratamiento (`app/lib/treatments/method.ts`: `METHOD_HREF`, `METHOD_ROUTE`; un test fija ese id contra los datos y contra el sitemap). «Experiencias» sale del menú de arriba y **se queda en el pie** con sus páginas y el acceso de socios. Si las terapias manuales están fuera de la web, el enlace del método también desaparece (`menuWithoutRoutes` quita una sección cuyo propio `href` cuelga de una ruta oculta).
- **1.5 Bonos.** `bonus.offer.intro` pasa a «La continuidad es parte esencial del cuidado. Descubre las ventajas de nuestros bonos.» Los planes y precios siguen saliendo de la base.
- **Nombre del pie.** La renombrada de la mañana («Metodología») había cambiado también el encabezado del pie porque cabecera y pie comparten la clave `nav.community`. Se restauró «Experiencias» / "Experiences" en `nav.community` y `nav.cards.community.title`; la clave nueva es `nav.method`.
- Archivos: `app/constants/menu.tsx`, `app/components/header.tsx`, `app/lib/services/state.ts`, `app/lib/treatments/method.ts`, `messages/{es,en}/{nav,home,about,bonus}.json`, y tests (`site-menu.test.tsx`, `site-copy.test.tsx`, `method.test.ts`, `state.test.ts`).

### T2 · Reservar con ayuda (fases 2.1 a 2.3)

- **2.1 `BookingWays`** (`app/components/sections/booking/booking-ways.tsx`, servidor): entre el titular de `/booking` y el formulario. «Reserva online» es una tarjeta sin botón (el formulario viene justo debajo); «Asesoramiento personalizado» lleva «Consultar por WhatsApp», que abre `https://wa.me/34711510031?text=…` en pestaña nueva con un primer mensaje en el idioma de la página. El formulario nunca se oculta.
- **2.2 `BookingHelpButton`** (`help-button.tsx`): enlace fijo «¿Necesitas ayuda?» abajo a la derecha, desde que se entra en la reserva y en todos sus pasos. El mensaje nombra el paso (`booking.steps.*`); solo el id del paso llega al enlace, ningún dato de la clienta. Se monta en las dos salidas de `BookingContentInner` y como `loading` del `dynamic` del paso a paso. Por z-index queda por debajo del aviso de cookies y de las superposiciones de pago, y no choca con el botón de la ventana de bienvenida (abajo en el centro, que no sale en `/booking`).
- **2.3 `PayInFullNote`** (`pay-in-full-note.tsx`): «Un tiempo exclusivamente para ti.» como titular y el resto como párrafo, en el paso de pago (`ConfirmStep`, dentro de la tarjeta «Pago», entre el título y la nota de cancelación, que se queda) y en la confirmación (normal y `alreadyPaid`). No sale en `requested` ni en `cancel`.
- **El número de WhatsApp** es UNA constante: `WHATSAPP_NUMBER = "34711510031"` en `app/constants/contact.tsx`, **fuera** del objeto `contact` (nada que recorra `contact` la publica). Todo enlace `wa.me` se construye con `whatsappLink(digits, message)` de `app/lib/whatsapp-link.ts` (pura; devuelve `null` si el número no sirve; en `app/lib/` plano y NO en `app/lib/whatsapp/`, que es código de servidor con sus propias guardas).
- **Guarda que puede romper a otras pistas:** `help-wiring.test.ts` recorre `app/` y `messages/` y falla si los dígitos del número (o «711 51 00 31») aparecen fuera de `app/constants/contact.tsx`, o `wa.me` fuera de `app/lib/whatsapp-link.ts`.

### T3 · Método Essentia (fase 3)

- **3.1 `MethodBlock`** (`app/components/sections/home/method-block.tsx`, cliente): fondo verde petróleo, centrado, con los textos de la página 2, «Método Essentia» en negrita y «Descubre nuestro método». No se dibuja si las terapias manuales están fuera de la web ni si la portada le pasa `hidden` (el tipo de sesión del drenaje apagado).
- **Hueco del vídeo** (`app/constants/method.ts`): `METHOD_VIDEO_VIMEO_ID: string | null = null`. Mientras sea `null` el bloque muestra una foto que ya existe (`public/images/wellness/treatments/cards/drenaje-linfatico-1200x675.webp`). Con un número de Vimeo (o `"número?h=hash"` para uno no listado) muestra esa foto como póster con un botón de reproducir, y el iframe de Vimeo se añade **solo al pulsar**: nada de Vimeo carga con la página. Un validador puro (`vimeo.ts`) convierte cualquier valor mal formado en «sin vídeo».
- **3.2 `MethodTreatmentView`** (`app/components/sections/method/method-treatment-view.tsx`): ficha propia solo para la entrada `drenaje-linfatico`, en el orden del plan: cabecera petróleo («NUESTRA METODOLOGÍA PROPIA», título, la línea de duración y precio que ya calcula la página, descripción, «Reservar una sesión» | «Bonos»), «Nuestra metodología», la cita en beige, los tres atributos, «El cuerpo como un todo», «El conocimiento del cuerpo…», la nota (no sustituye el diagnóstico ni el tratamiento médico) y los bonos con la introducción nueva. El resto de tratamientos sigue con la plantilla común. La página elige entre las dos vistas con **un solo** `<View>`, así que dirección de reserva, 404 de tratamiento oculto, interruptores de servicios, JSON-LD, metadatos y sitemap no cambian.
- **1.6 Promesas del método.** Se reescribieron la tarjeta del drenaje (descripción y `metaDescription`), su `serviceDetail`, sus puntos destacados (ahora los tres atributos de la fuente), el inglés de reserva en `services-data.ts`, la pregunta de bonos de las FAQ de terapias manuales y el texto de Essentia IV Signature, para que no prometan nada sobre inflamación, hinchazón, líquidos, cortisol, grasa ni toxinas ni se presenten como clínicamente validados. Cada cadena española de `messages/es/method.json` está fijada por un test como subcadena literal del documento fuente.
- `bonus-offer.tsx` ganó una propiedad opcional `intro` (la ficha del método pasa la suya; con 1.5 coincide con la común).

### T4a · Regalos, servidor (fase 4A)

- **Interruptor:** `GIFTS_ON_SALE` en `app/constants/gifts.ts` (`false`). Solo **comprar** depende de él: el checkout responde 404 `gifts_not_on_sale` antes de leer el cuerpo o la base. El webhook, el cron de entrega y el panel nunca lo miran (un regalo pagado antes de apagarlo se registra, se entrega y se canjea). Qué se **ve** mientras está apagado lo decide `giftsShown()` (`app/lib/gifts/switch.ts`): en producción solo con `GIFTS_ON_SALE`; en desarrollo y en previews de Vercel siempre.
- **Módulos** (`app/lib/gifts/`): `rules` (caducidad `GIFT_VALID_MONTHS = 12`, día canario), `code` (`ESS-XXXXXXXX`, alfabeto sin caracteres ambiguos), `orders` (número de pedido Redsys), `schema` (compra estricta; sin precio), `urls` (direcciones de retorno), `catalog` (`giftableTreatments`: tipos de sesión activos, del precio centro y si no el web), `delivery`, `admin`, `team-call`.
- **Migración** `insforge/migrations/20261207_gift_cards.sql` (APLICADA en el VPS el 2026-12-07 con el OK del dueño y verificada; su primera línea lo dice): una tabla `gift_cards`, RLS sin políticas, `REVOKE ALL` a `anon` y `authenticated`, `GRANT SELECT, INSERT, UPDATE` a `service_role` (sin DELETE), sin funciones. Probada en PGlite (`gift-cards-migration.test.ts`). Con el código desplegado antes que la tabla, todo lector responde «ninguno» y el checkout no puede crear un pedido (`order_failed`, sin pago).
- **Checkout** `POST /api/checkout/gift-session`: precio leído de `service_tiers` (nunca del navegador), instantánea del tratamiento, 429 `rate_limited`, formulario Redsys para el `PaymentOverlay`.
- **Webhook de Redsys** (`app/api/webhooks/redsys/route.ts`): el regalo es la **tercera** búsqueda, tras reserva y bono (`handleGiftPaid`, `app/services/gift-payments.service.ts`). El pago se registra primero y de un solo golpe (estado, importe, fecha, código único y caducidad); un repetido no hace nada ni envía nada; un importe distinto se registra y se marca (`payment_flag`).
- **Correos:** `gift-card.ts` al destinatario (la tarjeta del PDF, **sin precio**) y `gift-receipt.ts` al remitente. Cron horario `/api/cron/gift-delivery` (`5 * * * *` en `vercel.json`): sella antes de enviar, devuelve el sello solo si Resend rechaza explícitamente, reparte por `sendEmailBatch` (el envío suelto registra la dirección en un error de Resend).
- **Panel** `/dashboard/gifts` (admin y staff; entrada del menú lateral solo para administradores): lista (código, tratamiento, quién regala, para quién, estado, caducidad, pedido del banco, `payment_flag`, tarjetas reclamadas sin entregar, justificantes pendientes), «Canjear» (una actualización condicionada; una tarjeta caducada o ya canjeada se rechaza; un enlace a reserva pasa antes por `bookingAccess` y **no toca ningún campo de dinero** de la reserva) y «Reenviar» (10 cada 10 minutos por miembro).
- **Nada registra** nombre, dirección, dedicatoria ni código (un test lo fija leyendo todo lo que el proceso imprime).
- Guarda: `app/lib/gifts/gifts-writes.test.ts` (quién puede nombrar y escribir `gift_cards`).

### T4b · Regalos, parte pública (fase 4A)

- **Página `/gifts` (`/regalos`)** (`app/(site)/[locale]/(page)/gifts/page.tsx`): cabecera de la página 5, catálogo de tarjetas verdes (una por tratamiento regalable, con nombre, duración y precio como **texto hecho en el servidor** desde los céntimos del catálogo), filtros faciales / corporales / experiencias (un grupo vacío no tiene botón; con menos de dos grupos no hay barra), formulario (remitente, destinatario, dedicatoria, correo, envío ahora o en un día) con vista previa en vivo **sin precio**, y pago. Responde 404 mientras `giftsShown()` es falso; con regalos visibles pero no en venta es `noindex` y no sale en los sitemaps.
- **Retorno del banco:** `?gift=thanks` y `?gift=cancelled` muestran un aviso (el de «gracias» no promete la entrega). `?tier=<uuid>` preselecciona solo si es un uuid y está en la lista regalable.
- **`GiftButton`** (`app/components/gifts/gift-button.tsx`): «Regalar tratamiento» (o «Regalar experiencia»), en las tres páginas de tratamiento a través de `giftButtonProps()` (servidor). Se salta si el servicio no está ofrecido.
- **`GiftHomeSection`**: sección propia para la portada («Regala tiempo. Regala cuidado.»), asíncrona de servidor, no dibuja nada con `giftsShown()` falso.
- **Datos que cambian a mano:** `i18n/routing.ts` (`/gifts`: `es` `/regalos`), `app/lib/sitemap-data.ts` (`switchedRoutes()`, usa `giftsOnSale()` a secas: con `giftsOnSale()` verdadero `giftsShown()` lo es siempre) y los dos `sitemap-{en,es}.xml/route.ts`.
- **Casilla de Términos y Privacidad** del formulario: solo del lado del navegador, sin enviar (el esquema estricto no tiene campo de consentimiento); su texto es provisional.

### Montaje de esta integración (paso 3)

- `i18n/request.ts`: espacios de nombres `method` y `gifts`. **Sin esto** las páginas del método y de regalos fallan con claves ausentes.
- **Portada** (`app/(site)/[locale]/(page)/page.tsx`): `Hero · BrandStatement · MethodBlock · ServicesOverview · GiftHomeSection · Testimonials · AboutTeaser · CommunitySection`. Los dos bloques petróleo quedan separados por el catálogo (sand). A `MethodBlock` se le pasa `hidden={await isTreatmentHidden("manual-therapies", METHOD_TREATMENT_ID)}`. Test: `app/components/sections/home/home-composition.test.ts`.
- **Menú «Regala Essentia»** como cuarta entrada (Bienestar · Método Essentia · Medicina · Regala Essentia), `app/constants/menu.tsx` (`GIFTS_MENU_HREF = "/gifts"`, `topMenu`, `link`, sin panel). Como `giftsShown()` lee una variable de **servidor** (`VERCEL_ENV`), no se puede preguntar en el navegador: los dos `layout` que ya alimentan `ServiceStatesProvider` (`app/(site)/[locale]/layout.tsx` y `app/(account)/layout.tsx`) la leen en el servidor y la pasan como booleano (`giftsShown={giftsAreShown}`). `useSiteMenu()` quita la entrada cuando es falso, y también cuando no hay proveedor. El pie no la lista (las secciones que son un enlace no tienen columna). Claves: `nav.gifts` = «Regala Essentia» / "Give Essentia".
- **Botón de regalo en la ficha del método:** en el hueco que T3 dejó (tras «Bonos»), con `ghost-white` como en la vista común; `MethodViewProps` ganó `gift?`. El test que fijaba el comentario del hueco ahora fija el botón real, en los dos idiomas.
- **La ventana de bienvenida no sale en `/gifts`** (`EXCLUDED_ROUTES` de `app/components/promo-modal/decide.ts`; lo sugirió T4b): la página tiene un formulario de compra.
- **Tests que se ajustaron** porque estaban fijados a textos o menús viejos: `site-surfaces.test.ts` (la cadena del proveedor y un test nuevo de que ambos layouts preguntan por `giftsShown()` en el servidor), `method.test.tsx` (la introducción de bonos de 1.5 y el botón de regalo), `decide.test.ts` (la regex de las páginas que son un flujo).

---

## 3. Interruptores y constantes

| Qué                        | Dónde                       | Valor hoy     | Efecto                                                                                                                       |
| -------------------------- | --------------------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `GIFTS_ON_SALE`            | `app/constants/gifts.ts`    | `false`       | Se puede **comprar**. Apagado, el checkout responde 404. Webhook, cron y panel no lo miran.                                  |
| `giftsShown()`             | `app/lib/gifts/switch.ts`   | derivado      | Se **ve** la página, la entrada del menú y la sección. Producción: solo si hay venta.                                        |
| `GIFT_VALID_MONTHS`        | `app/lib/gifts/rules.ts`    | `12`          | Caducidad (propuesta, sin confirmar). Día canario, inclusivo.                                                                |
| `METHOD_VIDEO_VIMEO_ID`    | `app/constants/method.ts`   | `null`        | Vídeo del método. `null` = foto.                                                                                             |
| `WHATSAPP_NUMBER`          | `app/constants/contact.tsx` | `34711510031` | Único sitio del número; los enlaces `wa.me` salen de `whatsappLink()`.                                                       |
| Interruptores de servicios | Ajustes (ya existían)       | —             | Un servicio fuera de la web quita su enlace del menú, y con él el del método.                                                |
| Tipo de sesión del drenaje | Ajustes                     | —             | Apagado: la ficha del método da 404 y el bloque de la portada se oculta. **El enlace del menú no** (ver preguntas abiertas). |

---

### Desplegar apagado antes de aplicar la migración: qué está probado y qué no

El encabezado de la migración dice «aplicar primero, desplegar después», pero el código está hecho para poder desplegarse apagado **antes** que la tabla. Lo que sigue es lo que hay **probado con un error de base de datos simulado** (`42P01`, tabla inexistente) y lo que es solo lectura del código:

- **Checkout** (`gift-session`): con `GIFTS_ON_SALE` apagado responde 404 antes de leer nada (probado); si se activara sin tabla, el insert falla y responde `order_failed` sin abrir ningún pago (probado).
- **Webhook de Redsys:** un pedido de reserva o de bono nunca llega a la consulta de regalos (probado: «la tabla de regalos no se pregunta»). Un pedido que no es de ninguno, con la tabla ausente, se da por pedido desconocido: responde «OK» (para que Redsys no reintente), deja la traza «no booking, bonus or gift for order» y no escribe nada (**probado en la integración**: la consulta de `gift_cards` que devuelve error no lanza, PostgREST responde un error, y el código no lo mira).
- **Cron `gift-delivery`:** una lectura que falla responde **500 y no envía nada** (probado). Hasta que se aplique la migración, el cron horario dejará un 500 por hora en los registros de Vercel. No hace daño, pero es ruido que puede esconder un fallo real: si el despliegue va a ir por delante de la migración, conviene que sea un rato corto.
- **Panel `/dashboard/gifts`:** una base que falla responde «failed», nunca una lista vacía (probado), y la página lo dice. La entrada del menú lateral se ve igualmente para administradores.
- **Páginas públicas:** en producción `giftsShown()` es falso, así que la página responde 404, no hay entrada de menú ni sección de portada, y **no se lee ninguna tabla**.
- **No probado:** la forma real del error de un PostgREST/Supabase sin la tabla (`PGRST205` o `42P01`); el código trata cualquier error igual, sin distinguirlo.

## 4. Textos provisionales (placeholders)

Todo el **inglés** es una propuesta nuestra para que Alex la revise antes de publicar (T1: hero, Sobre nosotros, introducción de bonos, «Essentia Method»; T2: `ways.*`, `help.*`, `payInFull.*`; T3: `messages/en/method.json` y el inglés reescrito de `wellness.json` y `services-data.ts`; T4a: correos y panel; T4b: `messages/en/gifts.json`).

**T2 · `messages/{es,en}/booking.json`**

- Sin texto en la fuente, redacción neutra mía: `ways.advice.message` (primer mensaje de WhatsApp del botón de asesoramiento), `help.message` (mensaje del botón de ayuda, con `{step}`), `ways.advice.opensWhatsApp` y `help.opensWhatsApp` (avisos para lector de pantalla).
- Español provisional copiado de la grabación de la reunión, a falta del documento de reservas de Yuli: `ways.online.title`, `ways.online.body`, `ways.advice.title`, `ways.advice.body`, `ways.advice.cta`, `help.label` (sin punto final, como los da la fuente).
- Provisional, pendiente de confirmar por Yuli: `payInFull.heading` y `payInFull.body`.

**T3**

- `messages/{es,en}/method.json`: `block.playVideo` (aria-label del botón de reproducir) y `block.videoTitle` (título del iframe de Vimeo).
- `messages/{es,en}/wellness.json`: `treatments.manualTherapiesCards.drenaje-linfatico.metaDescription` (versión corta y neutra de la frase de cabecera, 148 y 143 caracteres); `treatments.serviceDetail.essentia-iv-signature.body` (segundo párrafo reescrito en neutro) y `.highlights.0.description`.
- `messages/{es,en}/serviceFaqs.json` `manual-therapies.3.answer` y su fuente inglesa en `app/data/service-faqs.ts` (misma posición): la respuesta de los bonos, construida sobre la frase «la continuidad es parte esencial del cuidado».

**T4a**

- `gift-card.ts` (correo al destinatario), líneas que el PDF no da: asunto («Una tarjeta regalo de {sender}»), preheader, línea de minutos («{n} minutos de cuidado.», en lugar de la descripción corta del tratamiento), cómo canjear, «Válida hasta el». «Un tiempo exclusivamente para ti.» (el PDF solo lo da como ejemplo de Signature) sale en **todas** las tarjetas. «TARJETA REGALO», «Para:», «De:», «Código:» y «essentiawellnessclub.com» son literales de la fuente.
- `gift-receipt.ts` (justificante al remitente): **todo** el bloque de texto (asunto «Tu tarjeta regalo Essentia», kicker, titular, introducción, rótulos, líneas de entrega, nota final).
- `app/(dashboard)/dashboard/gifts/_lib/copy.ts`: todas las etiquetas del panel (son de trabajo, para el equipo, y viven junto a la pantalla y no en `messages/*/dashboard.json`).
- `messages/{es,en}/dashboard.json`: `nav.gifts` y `breadcrumbs.sections.gifts` («Tarjetas regalo» / "Gift cards").
- Descripción del producto en Redsys: «Tarjeta regalo - {tratamiento}». Línea del historial al canjear: «Tarjeta regalo canjeada (ESS-XXXXXXXX)», solo en español, como las demás.

**T4b · `messages/{es,en}/gifts.json`**

- `notices.thanks.{title,body}` y `notices.cancelled.{title,body}`: sin texto fuente.
- `catalog.heading`, `catalog.filters.label`, `catalog.filters.all` («Todos»), `catalog.chosen`, `catalog.empty`.
- `form.heading`, `form.chooseFirst`, `form.fields.*`, `form.deliveryHint`, `form.previewLabel`, `form.total`, `form.pay`, `form.paying`.
- `form.errors.*` (`required`, `emailInvalid`, `tooLong`, `invalidText`, `dateInvalid`, `chooseTreatment`, `consent`), `form.consent.*`, `form.checkoutErrors.*` (`notOnSale`, `rateLimited`, `notGiftable`, `invalid`, `generic`).
- `form.dataNote` (la línea de los datos del destinatario) y `form.expiry` (la frase de caducidad, con el día calculado de `GIFT_VALID_MONTHS`): **pendientes de revisión legal** y de la decisión del equipo sobre la validez.
- `meta.title`: solo el sufijo « | Tarjeta regalo» / « | Gift Card» es mío; `meta.description` es el párrafo de la página 5.
- `card.copy`: solo `essentia-signature` tiene frase y descripción corta (de la fuente). **Ningún otro tratamiento tiene** frase ni descripción; su tarjeta y su vista previa no muestran ninguna. Añadir `gifts.card.copy.<id del tratamiento>.phrase` y `.description` cuando Yuli las dé: el código las recoge sin cambios.
- `home.eyebrow` reutiliza el nombre del menú; el resto de `home.*` son las palabras de la página 5.

---

## 5. Preguntas abiertas (reunidas de los informes)

**Para el equipo (decisiones de negocio)**

1. **Caducidad** de la tarjeta (se parte de 12 meses) y **si en recepción se puede cambiar por otro tratamiento**. Hoy el panel **rechaza canjear una tarjeta caducada** (una línea en `redeemGiftCardCore`).
2. **Precio de un regalo frente al de la reserva.** El contrato manda precio centro y, si no, el web; las fichas del tratamiento enseñan centro primero, pero `public-booking.ts` cobra `price_eur` (web) primero y cae al centro. Si un tipo de sesión tiene los dos precios y difieren, el regalo y la sesión reservada con él costarían distinto. Se siguió el contrato; hay que decidirlo.
3. **Contabilidad del canje:** cómo se registra una tarjeta canjeada (ingreso, forma de pago, IVA pagado en la venta, sin valor en dinero). El canje del panel **no marca la reserva como pagada por regalo** ni toca ningún campo de dinero.
4. **Grupo «experiencias»** (filtro y «Regalar experiencia»): es una suposición: un tipo de sesión cuya etiqueta contiene «signature» y no «kinea» (o sea Essentia Signature; Kinéa Signature sigue siendo un facial). Los protocolos IV **quedan fuera** de los regalos (el plan solo cita faciales, corporales y experiencias).
5. **Minutos de la tarjeta:** salen de `service_tiers.duration_minutes` en el momento de la compra y quedan fotografiados. Cuando la fase 6 añada la duración **anunciada** (120 mostrados, 150 reservados), una tarjeta de Signature diría 150 si el catálogo no lee la anunciada.
6. **¿Debe existir la casilla de Términos y Privacidad** en el formulario de regalo? Los flujos de reserva y bono la tienen; el esquema de regalo no. Hoy es solo del navegador y con texto provisional.
7. **Retención del dato del destinatario.** `gift_cards` guarda nombre y correo de alguien que no nos dio nada, no tiene DELETE y nada la purga. Hace falta decidir un plazo y una migración (borrado o anonimización) antes de vender.
8. **Frases y descripciones cortas** de cada tratamiento para las tarjetas (solo Signature las tiene).
9. **Documentos que faltan:** el de reservas de Yuli (sustituye a los textos provisionales de T2), el del blog, los tres vídeos horizontales de Yuli en Vimeo y el vídeo del método.

**De diseño o producto**

10. **Orden del menú.** El método es **segundo** (Bienestar · Método Essentia · Medicina · Regala Essentia), como piden la página 1 del PDF y el plan 1.4. El texto de la tarea de T1 decía «la tercera entrada»; si se quiere esa lectura literal, hay que intercambiar los objetos `Essentia Method` y `Medicine` de `maiMenu`. Los tests solo afirman el orden relativo.
11. ¿«Método Essentia» también en el **pie**? Hoy solo la lista de Terapias manuales lleva su tarjeta; el pie omite las secciones que son un enlace (y por eso «Regala Essentia» tampoco está).
12. El `<h1>` de la portada es el subtítulo, no la frase de marca (ya era así; la frase va en el `<p>` de encima). ¿Se queda?
13. El titular del hero se parte en dos líneas («cuidarte / desde dentro»). ¿Una sola línea?
14. ¿Termina la ficha del método con la llamada de cierre común («¿Listo para comenzar?» + «Ver todos los tratamientos») o con un enlace de vuelta? El plan no pide ninguno y T3 no puso ninguno (`backHref` se acepta y no se usa).
15. ¿Se muestra la duración del drenaje leída del propio tipo de sesión (cambio inmediato desde Ajustes) y no de `durations` de la tarjeta? Hoy, si el centro cambia la duración en Ajustes, el precio desaparece de la línea hasta actualizar `services-data.ts` (igual que cada tarjeta de lista).
16. **Botón de ayuda también en `/booking/requested` y `/booking/cancel`**, donde más falta hace. Y si el mensaje debe nombrar el tratamiento elegido (hoy solo sale el nombre del paso, a propósito).
17. ¿La tarjeta «Reserva online» debe hacer algo (un «Reservar» que baje al formulario) o se queda como descripción?
18. **Con el tipo de sesión del drenaje apagado en Ajustes** (`service_tiers.active = false`), el enlace «Método Essentia» del menú lleva a un 404: el menú solo conoce el estado de los servicios. Arreglarlo exige que los layouts pasen también los tratamientos ocultos al proveedor.
19. La página `/gifts` se pinta **por petición** porque lee `?tier=` y `?gift=`. Para ISR habría que pasar esas dos lecturas a un componente de cliente con `useSearchParams`.
20. El botón de regalo asocia la tarjeta al tipo de sesión **por nombre** (`sameTreatment`), porque `GiftTreatment` no lleva id de tratamiento ni etiqueta. Si no coincide, abre `/gifts` sin nada preseleccionado (nunca preselecciona uno equivocado); dos duraciones de un mismo tratamiento tampoco preseleccionan, a propósito.
21. `deliverOnBounds(now)` devuelve `{ min, max }` y `giftExpiry(paidAt)` un `YYYY-MM-DD` o una `Date` (T4b lee las dos formas): `tsc` pasó, así que coincide con T4a.

---

## 6. Repaso de «salud» (1.3): la lista de frases, sin cambiar

Esto es lo que T1 encontró y **no cambió** (pedido: «os paso la lista de frases y su cambio antes de tocarlas»). Formato: archivo · clave · texto actual · propuesta. El gemelo inglés es la misma clave en `messages/en/<archivo>.json`. `[EN data]` = el inglés también vive en `app/data/services-data.ts`, `app/data/service-faqs.ts` o `app/components/sections/{wellness,medicine}/data.ts` y `.../wellness/treatment/data.ts`, y hay que cambiar los dos. `T3` = el contenido del Drenaje de la fase 3 lo sustituye (ya hecho en esta rama). Los títulos miden 65 o menos y las descripciones 155 o menos, medido. **Qué se escaneó:** `messages/{es,en}/{home,about,nav,wellness,medicine,experiences,memberships,serviceFaqs,footer,header,reviews,blog,contact,common,bonus}.json`, sin distinguir mayúsculas, con los términos salud, longevidad, clínic, protocolo, inflamaci, regenerativ, causas raíz, desde dentro, celular, cortisol, toxin, grasa, diagnóst, enfermedad, patolog, curaci, sanaci, inmun, prevenci, metabol, hinchaz, retención de líquidos, médic y sus equivalentes en inglés; y el código de `app/` fuera de panel, acciones, API, correos e interiores de `lib`, más `app/data/*.ts`. **No se miró:** contenido de la base (artículos del blog, nombres de tipos de sesión, etiquetas de bonos, campañas, plantillas de mensajes), correos, panel, páginas legales ni texto de ejecución. **Excluido a propósito:** `messages/*/consent.json` («Estado de salud», un cuestionario obligatorio) y las páginas de privacidad y términos.

**Nivel A: lo que ve Google, en todo el sitio**

- `home.json` · `meta.title` · «Essentia | Centro de Longevidad y Club de Bienestar Social» (EN "Longevity Center & Social Wellness Club") → «Essentia | Bienestar integral en Santa Cruz de Tenerife» / "Essentia | Holistic wellbeing in Santa Cruz de Tenerife" (55 caracteres).
- `footer.json` · `copyright` · el mismo texto → «Essentia | Bienestar integral» / "Essentia | Holistic wellbeing".
- `app/constants/metadata.ts:5-6` · descripción por defecto del sitio · «… Centro de Longevidad y Club Social de Bienestar en Tenerife» → «Essentia Wellness Club — Bienestar integral en Santa Cruz de Tenerife» / «… Holistic wellbeing in Santa Cruz de Tenerife».
- `app/opengraph-image.tsx:5,90` y `app/(site)/[locale]/opengraph-image.tsx:9-15` · alt y subtítulo de la imagen social · «Longevity Center & Social Wellness Club» / «Centro de Longevidad y Club Social de Bienestar» → "Holistic wellbeing" / «Bienestar integral».
- `app/(site)/[locale]/layout.tsx:43` · título por defecto (EN) · «Essentia — Longevity Center & Social Wellness Club in Tenerife» → «Essentia — Holistic wellbeing in Santa Cruz de Tenerife» (55).
- `app/(site)/[locale]/layout.tsx:107` · `@type` de schema.org · `['LocalBusiness','HealthAndBeautyBusiness','MedicalClinic']` → quitar `MedicalClinic` (declara el centro como clínica ante Google); conservar o no `HealthAndBeautyBusiness` a criterio del dueño.
- `app/lib/llms.ts:141` · archivo para asistentes de IA · «Essentia is a longevity centre and social wellness club in Santa Cruz de Tenerife, Canary Islands, Spain.» → «Essentia is a space for holistic wellbeing and personalised care in Santa Cruz de Tenerife, Canary Islands, Spain.» (el subtítulo del documento).
- `about.json` · `meta.description` · «… nuestro compromiso con el bienestar holístico y la longevidad en Tenerife.» → «Conoce la filosofía de Essentia, nuestro equipo y una atención personalizada con visión a largo plazo en Tenerife.» (114) / EN «Learn about Essentia's philosophy, our team and personalised attention with a long-term view in Tenerife.» (105).
- `contact.json` · `meta.description` · «… conocer nuestro centro de longevidad, programas de bienestar y opciones de membresía.» (las membresías tampoco están a la venta) → «Ponte en contacto con el equipo de Essentia en Tenerife para conocer nuestro espacio de bienestar integral y cuidado personalizado.» (131) / EN «Get in touch with the Essentia team in Tenerife to find out about our space for holistic wellbeing and personalised care.» (121).
- `contact.json` · `form.interests.medicine` · «Protocolos médicos» → «Medicina» (el nombre del servicio).
- `blog.json` · `meta.title`, `meta.ogTitle` · «Blog | Essentia Longevidad y Bienestar» → «Blog | Essentia Bienestar» / "Blog | Essentia Wellbeing".
- `blog.json` · `meta.description`, `meta.ogDescription`, `hero.body` · «Protocolos, perspectivas y ciencia del equipo de Essentia — escrito para personas que se toman su salud en serio.» → «Artículos y novedades del equipo de Essentia sobre bienestar y cuidado personalizado.» (85) / EN «Articles and news from the Essentia team on wellbeing and personalised care.» (76).
- `blog.json` · `list.subtitle`; `categories.longevity` · «Artículos, guías y recursos sobre bienestar, salud y longevidad.»; categoría «Longevidad» → «Artículos, guías y recursos sobre bienestar.»; quitar la categoría, **pero** los artículos de la base pueden usarla: mirarlos antes.
- `app/(site)/[locale]/(page)/shop/page.tsx:22-23` y `50-51` · metadatos e introducción · «Productos de bienestar y longevidad seleccionados por el equipo experto de Essentia para potenciar tu salud.» → «Productos de bienestar seleccionados por el equipo de Essentia.» (63) / "Wellbeing products selected by the Essentia team."
- `common.json` · `newsletter.heading`, `newsletter.subheading` · «Conocimiento para quienes se toman su salud en serio.» / «Protocolos, estudios y novedades de la comunidad: te los enviamos cuando merece la pena.» → «Suscríbete a nuestras novedades.» (las palabras del propio documento) / «Te las enviamos cuando merece la pena.»
- `medicine.json` · `meta.title`, `meta.description` · «Medicina | Essentia Centro de Longevidad» / «Medicina preventiva avanzada y protocolos de longevidad… Tratamientos respaldados por la ciencia para extender los años de salud.» → «Medicina | Essentia Bienestar integral» (38) / «Terapia intravenosa personalizada con vitaminas, minerales y micronutrientes, siempre bajo valoración sanitaria.» (la frase de `booking.json`).
- `nav.json` · `cards.medicine.description` · «Protocolos clínicos que integran la ciencia regenerativa y la medicina integrativa para abordar las causas raíz del desequilibrio.» → la misma frase de `booking.json` de arriba.
- `nav.json` · `cards.facialTherapies.description`; `cards.intravenousTherapy.description` · «… para restaurar la salud de la piel y una radiancia duradera.»; «… para un impacto celular inmediato.» → «Protocolos faciales que combinan técnicas manuales y tecnología para una piel radiante.»; «Vitaminas, minerales y nutrientes por vía intravenosa, siempre bajo valoración sanitaria.»
- `nav.json` · `cards.community.description` · «… un compromiso compartido con la salud, el movimiento, el aprendizaje y la conexión auténtica.» (la tarjeta ya no es alcanzable desde la cabecera) → quitar «la salud».
- `app/components/sections/home/brand-statement.tsx:64` · alt de imagen · «Essentia longevity protocol» → «Essentia».
- `nav.json` · `cards.redLightTherapy.description`, `cards.regenerativeMedicine.*`, `cards.hyperbaricChambers.description`, `cards.educationAndPrograms.description`, `items.medicine.regenerativeMedicine` (páginas no lanzadas) · p. ej. «acelerar la reparación celular, reducir la inflamación…», «sanación profunda desde dentro», «sobre la salud» → quitar las afirmaciones, dejar el nombre y «Próximamente».

**Nivel B: las palabras prohibidas del documento, en páginas vivas**

- `home.json` · `brandStatement.body` · «…donde la terapia manual se une a tecnologías y protocolos avanzados para cuidar el cuerpo desde dentro.» → «Un nuevo concepto de bienestar en Tenerife, donde la terapia manual se une al cuidado personalizado.»
- `home.json` · `servicesOverview.services.wellness.description` · «Un enfoque avanzado de cuidado corporal, basado en protocolos personalizados, para acompañar al cuerpo en procesos de inflamación, recuperación, ligereza y equilibrio.» (el gemelo inglés también dice «inflammation») → «Un enfoque de cuidado corporal personalizado, para acompañar al cuerpo hacia la ligereza y el equilibrio.»
- `home.json` · `community.experiences.headline`; `community.educationPrograms.description` · «Donde la longevidad se encuentra con las experiencias.»; «…con investigadores, clínicos y especialistas líderes…» → «Las experiencias de Essentia.»; «…con investigadores y especialistas…»
- `about.json` · `story.p2` («…protocolos de tratamiento»), `story.p4` («…bienestar, salud preventiva y longevidad»), `story.p5` («…la personalización, la prevención y…»), `team.members.1.area` («bienestar preventivo y nuevas tendencias en longevidad»), `team.members.2.area` («hacia la salud, la prevención y el bienestar avanzado»), `cta.body2` («Terapias manuales, salud preventiva y experiencias personalizadas…») → p2 «tratamientos»; p4 «…nuevas tendencias en bienestar.»; p5 «…desde la personalización y una forma más consciente de vivir el bienestar.»; team.1 «Marca, experiencia y bienestar.»; team.2 «Nuevas incorporaciones profesionales para ampliar la visión de Essentia.»; cta.body2 «Terapias manuales y experiencias personalizadas…». `principles.items.2` («sin protocolos genéricos») dice lo que NO se hace y puede quedarse.
- `wellness.json` · `hero.body` («…calibrando tu sistema desde dentro»), `approach.body` («cada protocolo se elige por su efecto medible en tu biología»), `approach.principles.II.description` → quitar «desde dentro» y «por su efecto medible en tu biología» (una promesa de efecto medible); `hero.ctaProtocols` y `protocols.heading` «Los protocolos»: la palabra, a criterio del dueño.
- `wellness.json` + `app/data/services-data.ts:54` [EN data] + `app/components/sections/wellness/data.ts:27` [EN data] + `booking.json` `services.facial-therapies` · `protocols.items.facial-therapies.description` · «…para restaurar la salud de la piel.» → «…para una piel radiante.»
- `wellness.json` · `treatments.manualTherapiesCards.drenaje-linfatico.*`, `treatments.serviceDetail.drenaje-linfatico.*`, `services-data.ts:455-469` [EN data], `serviceFaqs.json` `manual-therapies.3.answer`, `service-faqs.ts:122` · **T3: ya sustituido** por los textos del PDF (sin cortisol, inflamación, grasa ni toxinas; fotobiomodulación solo como complemento).
- `wellness.json` · `treatments.manualTherapiesCards.nurtura.description`; `treatments.serviceDetail.nurtura.description` y `highlights.1.title` «Menos pesadez e hinchazón»; `services-data.ts:511-520` [EN data] «swelling» · «aliviar tensión, hinchazón» → «aliviar la tensión y acompañar el cuerpo durante el embarazo» (sin hinchazón / swelling).
- `wellness.json` · `treatments.manual-therapies.sessionDetails.I.description` · «Observamos tensión, inflamación, sensibilidad, descanso…» → quitar «inflamación». (También en `app/components/sections/wellness/treatment/data.ts` ~281.)
- `wellness.json` + `services-data.ts:318,328` [EN data] + `serviceFaqs.json` / `service-faqs.ts` `facial-therapies.0` (+ `answerWithout`) · `treatments.facialCards.aurum.description`, `serviceDetail.aurum.description` y `highlights.1.title` («Nutrición y regeneración» / "Nourishment and regeneration"); «Regenerating facial ritual» → «cuidado» / «nourish» sin «regeneration». El documento además pide quitar Aurum de Signature (fase 6).
- `medicine.json` + `app/components/sections/medicine/data.ts:41,53` [EN data] · `hero.headlineLine2` «de longevidad.», `hero.body` «Protocolos clínicos respaldados por la ciencia, calibrados a tu biología…», `treatments.subheading` «Tres protocolos clínicos. Un sistema de longevidad.», `approach.principles.I.description` «investigación de longevidad revisada por pares y evidencia clínica», `approach.principles.II.title` «Prevención primero», `cta.heading` «¿Listo para invertir en tu longevidad?» → quitar las afirmaciones clínicas y de longevidad; el dueño decide qué dice la página sobre la terapia IV que sí ofrece.
- IV (vivo) · `medicine.json` `iv.protocols.*` y `wellness.json` `treatments.serviceDetail.*` · nad-plus «rendimiento celular, claridad mental» + «Con la edad, sus niveles descienden»; beauty-hair-glow «el cuidado de piel y cabello desde dentro… a nivel celular», «la salud de la piel»; body-drip «metabolismo de las grasas y la función hepática»; vitamin-c «protección de las células frente al daño oxidativo»; immunity-drip «sistema inmunitario» → las líneas de inmunidad y vitaminas ya usan la redacción de declaraciones autorizadas de la UE («contribuye al funcionamiento normal»): conservar solo esa redacción o quitar. **Decisión legal o del dueño; no se reescribió.**
- `serviceFaqs.json` `intravenous-therapy.1/.3/.4` + `app/data/service-faqs.ts:234-249` [EN data] · «objetivos de salud y resultados de laboratorio», «recuperación de enfermedades… objetivos terapéuticos» → quitar «de salud», «recuperación de enfermedades» y «terapéuticos».
- Nombres · «Faciales terapéuticos» / "Therapeutic Facials" (`nav.json` `items.wellness.facialTherapies` y `cards.facialTherapies.title`, `booking.json` `services.facial-therapies.title`, `app/constants/menu.tsx`) y «fotobiomodulación terapéutica»: «terapéutico» es un nombre de servicio usado por todas partes; si cuenta como afirmación clínica lo decide el dueño.

**Nivel C: páginas no lanzadas (una línea por página)**

- **Contraste:** `wellness.json` `treatments.contrast-therapy.benefits.0` («Reduce la inflamación», "inflammatory markers"), `serviceFaqs` `contrast-therapy.0/.3`, `service-faqs.ts:20-35`, `booking.json` `services.contrast-therapy` → quitar el bloque de beneficios y las afirmaciones hasta que se lance.
- **Respiración:** `wellness.json` `treatments.breathing-sessions.benefits.0` «Reduce el cortisol… reduciendo el cortisol de forma medible en minutos» (palabra prohibida: cortisol), `service-faqs.ts:53-68` [EN data] → quitar.
- **Luz roja:** `wellness.json` `treatments.red-light-therapy.{intro,benefitsSubtitle,benefits.0.description,benefits.2 «Reduce la inflamación sistémica»,benefits.3 «Apoya la salud tiroidea y hormonal… reducir la dependencia de medicación»}`, `pages.red-light-therapy.metaDescription`, `serviceFaqs` `red-light-therapy.0/.3/.4`, `treatment/data.ts:185-208` [EN data], `service-faqs.ts:76-96`, `booking.json` `services.red-light-therapy`, `services-data.ts:64` → quitar; la fotobiomodulación es solo un complemento, como en el documento.
- **Hiperbárica:** `medicine.json` `treatments.items.hyperbaric-chambers.description`, `treatmentDetails.hyperbaric-chambers.{intro,benefitsSubtitle,benefits.0-3}`, `pages.hyperbaric-chambers.metaDescription`, `serviceFaqs` `hyperbaric-chambers.0/.3/.4`, `service-faqs.ts:201-221`, `booking.json` `services.hyperbaric-chambers` → quitar hasta el lanzamiento.
- **Medicina regenerativa:** `medicine.json` `treatments.items.regenerative-medicine.*`, `treatmentDetails.regenerative-medicine.*` (péptidos, senolíticos, hormonas), `pages.regenerative-medicine.*`, `serviceFaqs` `regenerative-medicine.0-4`, `service-faqs.ts:253-278`, `nav.json` items y `cards.regenerativeMedicine`, `booking.json` `services.regenerative-medicine` → quitar hasta el lanzamiento.
- **Membresías** (no a la venta, noindex): `memberships.json` `hero.body`, `tiers.premium.{description,features.2,features.3}`, `tiers.founder.{description,features.1,features.3}`, `comparison.rows.{personalizedProtocol,medicalConsultations,healthAdvisor}`, `faq.items.4/.5.answer`; `home.json` `membershipTeaser.tiers.premium/founder` (consultas médicas, asesor de salud dedicado, protocolos personalizados) → quitar «consultas médicas», «asesor de salud» y «panel de longevidad» cuando se rehagan.
- **Experiencias** (páginas públicas «Muy pronto», en el pie): `experiences.json` `meta.description` («programas de educación sobre longevidad»), `hero.headline` «La salud es mejor en compañía.», `hero.title` «Donde la longevidad», `hero.body` («personas que se toman su salud en serio»), `programs.education.description`, `values.items.connection/growth.description`, `education.{body,meta.description,hero.body,next.subheading,format.items.experts/practical,ctaBlock.heading «El conocimiento es el protocolo más duradero.»}`, `events.subheading` «Conexión más allá de los protocolos.» → `meta.description` «Experiencias Essentia en Santa Cruz de Tenerife: un club de running y programas de formación. Muy pronto.» (105) / «Essentia experiences in Santa Cruz de Tenerife: a running club and education programmes. Coming soon.» (101); quitar «salud», «longevidad» y «protocolo» del resto.
- `booking.json` `services.contrast-therapy` («reducir la inflamación»), `red-light-therapy` («reparación y regeneración celular»), `hyperbaric-chambers` («reducir la inflamación»), `regenerative-medicine` («mecanismos de reparación propios del cuerpo») → quitar; los cuatro servicios no son reservables.

**Aparte del repaso:** el correo de compra de bonos (`app/emails/templates/bonus-purchase.ts`) tiene su propio `t.intro`, que se dejó como estaba (no es un texto de página). La plantilla de campaña «Cuidados tras tu drenaje» (`app/lib/campaigns/templates.ts`) sigue con sus instrucciones en `[PENDIENTE]`. Quedan fuera de este repaso y por revisar aparte «procesos de inflamación» de `home.json` (pilar Bienestar, también en inglés) y el genérico «reducir pesadez» de la FAQ 4 de terapias manuales.

---

## 7. Lo que NO está hecho

- **Fases enteras:** 2.4 (mensaje automático de bienvenida en WhatsApp), 2.5 (enlace de pago por WhatsApp), 4B (canje online en la reserva), 5 (ventana de bienvenida con captación de correo), 6 (Essentia Signature: texto, duración anunciada 120/150, bloque beige de regalo), 1.7 (Kinéa Signature).
- **2.1 en las fichas de tratamiento** («en la página de reservas y en las fichas»): solo está en la página de reservas. `BookingWays` es reutilizable, pero sus ids de sección son fijos (`booking-way-online`, `booking-way-advice`): una sola vez por página.
- **El botón de ayuda** no está en `/booking/requested`, `/booking/cancel` ni `/booking/confirmation`.
- **El bloque beige de regalo de Signature** («Regalar esta experiencia», página 6): pertenece a la ficha de Signature (fase 6). `GiftButton` ya acepta `experience` y `label`.
- **Entrada del panel de regalos para el staff:** solo los administradores la ven en el menú lateral; el staff llega por la dirección `/dashboard/gifts`. Cambiarlo exige tocar el filtro de roles de `app/(dashboard)/dashboard-shell.tsx` y la regex que fija `nav.test.tsx`, a la vez.
- **Sin retención ni borrado** de `gift_cards` (ver pregunta 7).
- **El cron de entrega no tiene regla de parada** tras N rechazos (una dirección que Resend rechaza siempre se reintenta cada hora), y un envío de resultado desconocido **no se reintenta solo**: sale como «reclamada, no entregada» y el equipo usa «Reenviar».
- **El canje no puede saltarse la caducidad** (recepción no puede canjear una tarjeta caducada).
- **No se tocaron los textos legales** (Términos, Privacidad, Cookies) ni sus marcas `REVIEWED`.
- **Sin prueba interactiva del pago:** `GiftStudio.pay()` solo tiene pruebas de marcado y de sus módulos puros (`form-model`, `checkout`); el cableado del componente no tiene una prueba interactiva.
- **El inglés** no lo ha revisado nadie.

## 8. Lo que NO se ha visto

- **Ningún navegador.** Sin comprobar: maquetación de escritorio y móvil, separación bajo la cabecera fija de la ficha del método (`pt-36 / md:pt-56`), las animaciones `gsap`, el clic que carga Vimeo, la fila de cuatro entradas del menú en el punto de corte `md`, el menú móvil, el paso del cursor desde Bienestar hasta «Método Essentia» con el panel abierto (se cierra con su temporizador de 400 ms), el botón de ayuda frente al aviso de cookies en un móvil real, el enfoque, el desplazamiento y `history.replaceState` del formulario de regalo, el selector de fecha, y el paso de la ventana de pago de Redsys.
- **`bun run build`** no lo ejecutaron las pistas; se ejecutó después sobre la rama integrada y construye limpio (los componentes de servidor con `useTranslations` construyen). Sigue sin verse si el `loading` del `dynamic` (el botón de ayuda) está en el HTML del servidor.
- **Nada contra Redsys, Resend, Meta/WhatsApp ni la base de datos.** La migración de regalos solo se ha probado en PGlite. Ninguna prueba muestra **dos notificaciones reales de Redsys compitiendo** por una misma tarjeta (lo deciden la actualización condicionada y las restricciones únicas; solo se prueba el repetido en secuencia), ni la forma real de los errores de Resend más allá de la simulada.
- **Metadatos y sitemaps con la página de regalos visible:** se probaron como código (los sitemaps no la listan mientras no hay venta; `noindex` mientras se ve pero no se vende), no en un despliegue.
- **No se midió** el comportamiento con los interruptores de servicios en cada combinación en producción.
- **La ventana de bienvenida** (su ficha del código ya dice «10 %», hecho hoy) no se tocó: la fase 5 queda entera.

---

## 9. Legal: lo que el regalo necesita

**ESCRITO el 2026-12-08** (por el asistente a petición del dueño, NO es el dictamen de un abogado): Términos 3.6 y los párrafos de regalos de Privacidad, en español e inglés, fijados por `payment-policy.test.tsx`; el correo de la tarjeta dice de dónde salen los datos de quien la recibe y enlaza la política (art. 14 RGPD). Lo que sigue es la lista de lo que se pedía; quedan dos cosas abiertas: la retención del destinatario (no hay purga, el texto lo dice) y que el dueño confirme las tres propuestas (12 meses desde el pago, cambio solo si el centro lo acepta, regla de 24 h). Los botones «Anular» y «Reponer» del panel se construyeron el 2026-12-09 (en `corr/integration`, sin producción): ver «Gifts» de CLAUDE.md.

**Términos** (`payment-policy.test.tsx` fija esas páginas; se hace en un paso aparte con el dueño):

- **Caducidad:** cuántos meses (hoy 12 en código) y desde cuándo (desde el pago); qué pasa al caducar.
- **Canje:** cómo se canjea (código `ESS-XXXXXXXX`, por reserva o por escrito/llamada), por quién (la persona que la recibe), una sola vez y para un solo tratamiento.
- **Sin devolución en dinero** y sin valor en efectivo; si se puede cambiar por otro tratamiento (pregunta 1).
- **El precio queda fijado al comprarla**: aunque el centro cambie la tarifa después.
- **Solo formato digital:** sin tarjeta física, recogida, caja ni envío postal.
- **Sin promociones:** compatibilidad con cupones, bonos y descuento por pago online (confirmar que los regalos no reciben promociones incompatibles).
- **Cancelación y no presentación** de la sesión canjeada: la regla de 24 horas del resto de reservas.

**Privacidad** (`privacy/content-{es,en}.tsx`):

- **Datos del destinatario que da otra persona:** su nombre y su correo, entregados por quien regala; finalidad (entregar el regalo), base jurídica, quién los ve, a quién se comunican (Resend como encargado), plazo de conservación (no hay: pregunta 7) y que no se usan para nada más (el destinatario **no** queda suscrito a nada).
- **Datos del remitente** y de la compra (justificante, número de pedido del banco).
- **WhatsApp:** el sitio enlaza ahora a `wa.me` desde la reserva (T2); no se envía nada hasta que la clienta pulsa, y el texto precargado es solo el nombre del paso.
- **Vimeo:** la política de cookies no nombra Vimeo; importa cuando se ponga `METHOD_VIDEO_VIMEO_ID` (la portada ya carga uno).

**Para el gestor:** el IVA de la tarjeta de un tratamiento concreto se paga **al venderla**, no al canjearla (contabilidad del canje, pregunta 3).

---

## 10. Pasos para activar los regalos

Orden: decisiones y texto legal primero, interruptor al final. Nada de esto se hace sin el «adelante» del dueño.

1. **Decidir** las preguntas 1, 2, 3, 4, 7 y 8 de la sección 5, y pasar a Yuli la lista de frases por tratamiento. Si cambia la caducidad, `GIFT_VALID_MONTHS` en `app/lib/gifts/rules.ts`.
2. **Texto legal** (sección 9): Términos y Privacidad en español e inglés, con su revisión; actualizar las marcas y `payment-policy.test.tsx`. Revisar `gifts.form.dataNote` y `gifts.form.expiry` para que digan lo mismo que ellos.
3. **HECHO el 2026-12-07** (con el OK del dueño, verificado con las consultas del encabezado; la primera línea del archivo y su test ya lo dicen). **Aplicar la migración**, con el OK del dueño, **antes** del despliegue que vende. Como `postgres`, por el túnel SSH a la VPS, en una transacción:
   `psql "$TARGET_DATABASE_URL" -v ON_ERROR_STOP=1 -f insforge/migrations/20261207_gift_cards.sql`
   Verificar con las tres consultas del encabezado del archivo (RLS activo, ninguna política, `anon` y `authenticated` sin ningún privilegio, `service_role` con SELECT, INSERT y UPDATE y sin DELETE). Después, cambiar la primera línea del archivo para que diga cuándo se aplicó y la línea que fija su test (`gift-cards-migration.test.ts`: hoy pide `-- NOT APPLIED YET`).
4. **Probar la compra.** OJO: en una preview la página se ve pero el checkout responde 404 mientras `GIFTS_ON_SALE` sea `false`, así que una preview NO permite comprar tal como está el código; y las previews usan el Redsys de producción (un cobro real). Las dos salidas están en `2026-12-07-correcciones-web-pendientes.md` («Antes de vender regalos», punto 6): una compra real pequeña con contactos propios nada más encender, o un interruptor solo para previews. Lo que hay que mirar en esa compra: el pago, el código `ESS-XXXXXXXX`, el correo al destinatario (sin precio), el justificante, el envío programado con el cron y un canje desde el panel.
5. **Girar `GIFTS_ON_SALE` a `true`** en `app/constants/gifts.ts` y desplegar. A partir de ahí: el checkout compra, la entrada «Regala Essentia» aparece en el menú, la página es indexable y entra en los sitemaps.
6. **Revisar a las 24 horas** el panel `/dashboard/gifts` (columnas «reclamada, no entregada» y «justificante pendiente», `payment_flag`) y los registros del cron `gift-delivery`.

**Para apagar:** `GIFTS_ON_SALE = false` y desplegar. Deja de poder comprarse; el webhook, la entrega y el canje siguen funcionando para lo ya vendido.

---

## 11. Cosas a vigilar en la integración

- **`mock.module` es global al proceso.** Un test que guarde el módulo real como espacio de nombres vivo no lo restaura: guardar una copia (`{ ...(await import(...)) }`).
- **`help-wiring.test.ts`** falla si otra pista escribe el número de WhatsApp o un `wa.me` a mano.
- **Si `GiftTreatment` pierde el nombre** como clave de unión, el botón de las fichas abre `/gifts` sin nada elegido.
- **El `<View>` único** de la ficha de terapias manuales: cualquier propiedad nueva hay que declararla en `MethodViewProps` **y** aceptarla en `ServiceDetailView`.
- **La constante `GIFTS_MENU_HREF` y la ruta `/gifts`** de `i18n/routing.ts` están fijadas por test (`site-menu.test.tsx`); cambiar una exige cambiar la otra.
- **Cada página bajo el layout del sitio** ya dependía de la etiqueta `service-states` (ISR de 300 s). El layout ahora también llama a `giftsShown()`, que lee `VERCEL_ENV`. Se asume que es la misma en la construcción y en la ejecución en Vercel, así que no cambia la caducidad de la caché; no se ha visto.
