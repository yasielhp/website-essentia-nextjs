# Bandeja de WhatsApp en el panel — diseño y plan

Estado: PLAN, nada construido. Rama prevista: `feat/whatsapp-inbox`, desde `main`
(`5437b3a4`). Dos fases: **fase 1**, la bandeja (recibir y responder desde el
panel); **fase 2**, un agente de IA que responde, diseñado aquí y construido
después. El código es la verdad donde este documento y él difieran.

## Decisiones del dueño (2026-12-06)

| Tema                  | Decisión                                                                                                     |
| --------------------- | ------------------------------------------------------------------------------------------------------------ |
| Quién usa la bandeja  | Solo administradores                                                                                         |
| Qué se maneja         | Se recibe todo (texto, fotos, audios, documentos); el equipo responde con texto                              |
| Avisos                | Contador y sonido en el panel; correo a la oficina si pasan 15 min sin respuesta en horario del centro       |
| Agente de IA (fase 2) | En horario del centro propone borradores; fuera de horario responde solo y pasa a una persona lo que no sepa |

## Qué hay hoy

- El número ya está en la API de WhatsApp de Meta. `app/api/webhooks/whatsapp/route.ts`
  recibe TODOS los mensajes entrantes, firmados, pero solo lee BAJA/STOP
  (`isOptOutMessage`) y los estados de entrega: «nothing inbound is stored».
- `app/lib/whatsapp/client.ts` solo envía plantillas (`sendTemplateMessage`).
  No hay envío de texto libre ni descarga de archivos.
- Los teléfonos de `contacts` están escritos de cualquier forma: se comparan en
  código (`matchByPhone`, `toE164`).
- Una página admite solo administradores decidiéndolo en el servidor (como
  `dashboard/coupons/page.tsx`) y cada acción lo vuelve a preguntar
  (`asAdmin`, `app/lib/coupons/admin-call.ts`).

## Reglas de Meta que mandan en el diseño

1. **Ventana de 24 horas.** Desde el último mensaje de la clienta hay 24 horas
   para escribirle texto libre (gratis). Pasadas, solo una plantilla aprobada.
   Meta rechaza el texto fuera de ventana con el código `131047`.
2. **El número no sirve en la app del móvil.** Todo se ve y se responde en el
   panel.
3. **Los archivos caducan.** El webhook trae un identificador; la dirección de
   descarga que da Meta vive 5 minutos y el archivo unos 30 días. Hay que
   copiarlo a nuestro almacén al recibirlo.
4. **El webhook responde 200 rápido y siempre.** Lo que tarde (descargar un
   audio) se hace después de responder (`after()` de `next/server`).
5. **Meta reenvía.** El mismo mensaje puede llegar dos veces: su identificador
   (`wamid`) es la clave de idempotencia.

## Fase 1 — la bandeja

### Datos (una migración, aditiva)

`insforge/migrations/20261207_whatsapp_inbox.sql`, aplicada al VPS como
`postgres` ANTES del despliegue. Dos tablas, RLS activado y SIN políticas,
`REVOKE INSERT, UPDATE, DELETE … FROM anon, authenticated`, `GRANT` explícito a
`service_role`. Solo la clave de servicio las toca.

`whatsapp_conversations` — una por número:

| Columna                                                                     | Qué es                                                                             |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `id` uuid                                                                   | clave                                                                              |
| `phone` text UNIQUE                                                         | E.164, CHECK `^\+[0-9]{8,15}$`                                                     |
| `contact_id` uuid NULL                                                      | el contacto de ese número (FK, `ON DELETE SET NULL`); NULL si ninguno o varios     |
| `profile_name` text NULL                                                    | el nombre de su perfil de WhatsApp (lo trae el webhook)                            |
| `status` text                                                               | `open` \| `closed`                                                                 |
| `handler` text                                                              | `team` \| `agent` (fase 2; hoy siempre `team`)                                     |
| `last_inbound_at` timestamptz NULL                                          | de aquí sale la ventana de 24 h                                                    |
| `last_message_at`, `last_message_preview` (≤ 200), `last_message_direction` | para la lista                                                                      |
| `unread_count` int                                                          | mensajes de ella sin abrir                                                         |
| `unanswered_since` timestamptz NULL                                         | primer mensaje suyo sin respuesta; lo borra una respuesta o cerrar la conversación |
| `alerted_at` timestamptz NULL                                               | ya salió el correo de «sin responder» por esa espera                               |
| `created_at`, `updated_at`                                                  |                                                                                    |

`whatsapp_messages` — uno por mensaje:

| Columna                                         | Qué es                                                                                                                                           |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `id` uuid, `conversation_id` uuid (FK, CASCADE) |                                                                                                                                                  |
| `direction`                                     | `in` \| `out`                                                                                                                                    |
| `author`                                        | `client` \| `team` \| `agent` \| `system`                                                                                                        |
| `author_user_id` uuid NULL                      | la administradora que respondió                                                                                                                  |
| `kind`                                          | `text`, `image`, `audio`, `video`, `document`, `sticker`, `location`, `contacts`, `reaction`, `button`, `interactive`, `template`, `unsupported` |
| `body` text NULL (≤ 4096)                       | texto, pie de foto, texto del botón                                                                                                              |
| `media` jsonb NULL                              | `{ path, mime, size, sha256, filename, metaMediaId, state }`, `state`: `pending` \| `stored` \| `failed` \| `too_large`                          |
| `provider_id` text UNIQUE NULL                  | el `wamid` de Meta: idempotencia al recibir, y por él llegan los estados al enviar                                                               |
| `reply_to_provider_id` text NULL                | a qué mensaje responde                                                                                                                           |
| `status`                                        | `received`, `sending`, `sent`, `delivered`, `read`, `failed`                                                                                     |
| `error` text NULL                               | el motivo de Meta, o `[unconfirmed]`                                                                                                             |
| `sent_at`, `created_at`                         |                                                                                                                                                  |

Una función, `record_whatsapp_inbound(...)` (plpgsql, NO `SECURITY DEFINER`,
`REVOKE EXECUTE … FROM PUBLIC, anon, authenticated`, `GRANT` a `service_role`):
en una transacción crea o encuentra la conversación por número, inserta el
mensaje `ON CONFLICT (provider_id) DO NOTHING` y, solo si se insertó, mueve la
conversación (`last_*`, `unread_count + 1`, `unanswered_since` si estaba vacío,
`status = 'open'`). Un reenvío de Meta no cuenta dos veces. Se añade a la lista
`READ_FUNCTIONS` de `app/actions/session-types.test.ts`.

Archivos: un bucket PRIVADO nuevo, `whatsapp-media`, sin políticas (solo la
clave de servicio), ruta `<conversation_id>/<message_id>.<ext>`. Se ven con una
dirección firmada de 60 segundos que el servidor da solo a una administradora.

### Recibir (webhook)

Un bloque NUEVO en `app/api/webhooks/whatsapp/route.ts`, con su propio
`try/catch` (no puede costar ni la baja ni los estados del mismo envío), después
del de las bajas:

1. Cada mensaje con número se normaliza (`readInboundMessage`, puro) y se
   guarda con `record_whatsapp_inbound`. Un STOP se guarda también: la baja
   sigue aplicándose como hoy y el hilo la muestra.
2. El contacto se busca por número (`matchByPhone` con `toE164`): uno, se
   enlaza; ninguno o varios, queda sin enlazar y la pantalla lo dice.
3. Un mensaje con archivo se guarda con `media.state = 'pending'` y la descarga
   va en `after()`: `GET /{media-id}` → dirección → descarga con el token →
   bucket → `stored`. Tope 25 MB (`too_large`). La descarga solo acepta los
   hosts de Meta (lista cerrada, como `assertGraphUrl`). Un fallo deja
   `pending` y se reintenta al abrir el mensaje y en el cron.
4. Los estados (`sent → delivered → read → failed`) de lo que envía la bandeja
   llegan en `statuses[]`: tercer destino tras campañas y `booking_events`, con
   el mismo orden que no retrocede (`PRECEDING_STATES`).

### Responder

`sendInboxReply` (Server Action, solo admin, entrada estricta
`{ conversationId, body }`, 1 a 4096 caracteres):

1. Lee la conversación. Ventana cerrada (`last_inbound_at` vacío o de hace más
   de 24 h) → `window_closed`, no se llama a Meta.
2. Inserta el mensaje como `sending` (queda escrito antes de salir).
3. `sendTextMessage` (nuevo en `client.ts`, mismo contrato que
   `sendTemplateMessage`: nunca lanza). Aceptado → `sent` + `provider_id`.
   Rechazado → `failed` + motivo (`131047` se traduce a `window_closed`). Sin
   respuesta de Meta → `failed` con `[unconfirmed]`: NO se reenvía solo; la
   pantalla dice «no sabemos si llegó» y ofrece reintentar a mano.
4. Con un envío aceptado: `unanswered_since = NULL`, `alerted_at = NULL`,
   `last_message_*`.

**Fuera de la ventana** (ella escribió el viernes por la tarde, se contesta el
lunes): `sendInboxTemplate` deja elegir una plantilla APROBADA del idioma de la
conversación y escribir a mano cada `{{n}}`. Reutiliza `templateGate` y
`sendTemplateMessage`. Se niega para un número con BAJA o en
`whatsapp_suppressed_phones`. Conviene crear en Meta una plantilla de utilidad
para esto («Hola {{1}}, hemos leído tu mensaje…»), en español e inglés.

Dentro de la ventana se puede responder aunque tenga una BAJA: ella ha escrito
y contestarle es atención, no un aviso. La BAJA sigue bloqueando avisos y
campañas.

### Pantalla

`/dashboard/whatsapp` (solo admin, decidido en el servidor; entrada en el menú
solo para admin, con contador). Dos columnas en escritorio, una en móvil:

- **Lista**: nombre (contacto, o perfil de WhatsApp, o el número), última
  línea, hora, sin leer, filtro «Sin responder / Todas / Cerradas», búsqueda
  por nombre o número.
- **Hilo**: burbujas con estado (enviado, entregado, leído, fallido); fotos,
  audios y documentos; arriba el contacto con sus consentimientos (avisos,
  novedades, BAJA), su próxima cita y el enlace a su ficha; «Cerrar
  conversación».
- **Caja de respuesta**: activa dentro de la ventana, con el tiempo que queda;
  fuera, el aviso y «Enviar plantilla».

Las LECTURAS que se repiten son rutas (`GET /api/dashboard/whatsapp/summary`,
`/conversations`, `/conversations/[id]/messages`, `/media/[messageId]`), no
Server Actions: Next ejecuta las acciones de una página de una en una y un
sondeo no debe hacer cola con un envío. `requireApiRole` admin,
`Cache-Control: no-store`. Sondeo cada 10 s en el hilo abierto y 20 s en la
lista, parado con la pestaña oculta. Sin Realtime: menos piezas en el VPS.

### Avisos

- **Panel**: contador en el menú y sonido (`app/lib/feedback`, con el
  interruptor que ya existe) cuando sube el número de sin leer.
- **Correo**: cron nuevo `/api/cron/whatsapp-inbox`, cada 5 minutos. Para cada
  conversación con `unanswered_since` de hace 15 min o más y `alerted_at`
  vacío, dentro del horario del centro (`OPENING_HOURS`, hora de Canarias; lo
  que entra de noche se avisa al abrir): sella `alerted_at` ANTES de enviar y
  manda UN correo a la oficina con cuántas esperan, de quién y el enlace al
  panel. El correo NO lleva el texto de los mensajes. Plantilla fija, no
  editable. El mismo cron reintenta archivos `pending` y borra lo caducado.

### Seguridad y privacidad

- Admin en tres sitios: la página, cada acción y cada ruta. Nada del navegador
  toca las tablas (test guardián `inbox-writes.test.ts`: solo los módulos de
  `app/lib/whatsapp/inbox/` y el webhook las nombran; `.rpc` solo el webhook).
- El texto de una clienta es un dato: se pinta como texto, nunca como HTML.
- **Retención: 12 meses desde el último mensaje de la conversación**
  (propuesta; la borra el cron, archivos incluidos). A confirmar.
- **Política de privacidad** (ES y EN, y su test): nueva finalidad «atención
  por WhatsApp», qué se guarda (mensajes y archivos), dónde (nuestro servidor,
  París), cuánto tiempo, y que Meta es quien transporta. Una clienta puede
  contar cosas de salud por su cuenta: acceso mínimo (solo admin) y no pedir
  datos de salud por WhatsApp.
- Las copias de seguridad cifradas del VPS incluirán las conversaciones;
  comprobar que también incluyen el almacén de archivos.

### Tareas (TDD, un commit por tarea)

1. **Reglas puras** — `app/lib/whatsapp/inbox/`: `inbound.ts`
   (`readInboundMessage`), `window.ts` (ventana de 24 h), `hours.ts` (centro
   abierto, hora de Canarias), `preview.ts`. Tests de cada una.
2. **Migración** + test en PGlite (privilegios por rol, idempotencia por
   `provider_id`, contadores, aplicable dos veces).
3. **Cliente de Meta** — `sendTextMessage`, `fetchMediaInfo`, `downloadMedia`
   (hosts cerrados, tope de tamaño). Tests con `fetch` falso.
4. **Webhook** — guardar entrantes, archivos en `after()`, estados de la
   bandeja. Tests en `route.test.ts` (reenvío, sin número, STOP, fallo que no
   rompe lo demás).
5. **Núcleo del servidor** — `admin-call.ts` (puerta: admin, plazo),
   `read.ts`, `send.ts`, `state.ts` (leído, cerrar, reabrir) y el test guardián.
6. **Rutas y acciones** — las cuatro rutas de lectura; `app/actions/whatsapp-inbox.ts`
   (`sendInboxReply`, `sendInboxTemplate`, `markInboxRead`,
   `setInboxConversationStatus`).
7. **Pantalla** — lista, hilo, caja, archivos, menú con contador y sonido,
   textos en `messages/{es,en}/dashboard.json`.
8. **Plantilla fuera de ventana.**
9. **Cron** — aviso por correo, reintento de archivos, borrado por retención;
   `vercel.json`.
10. **Contexto** — en el hilo, los avisos y campañas que el sistema ya le envió
    (leídos de `booking_events` y `campaign_recipients` al mostrar, sin tocar
    los motores de envío); enlace desde la ficha del contacto.
11. **Legal y documentación** — política de privacidad y su test; `CLAUDE.md`.

### Orden de despliegue y vuelta atrás

1. Migración y bucket en el VPS (aditivos: el código actual los ignora).
2. Plantilla de «seguimos por aquí» enviada a revisión en Meta.
3. Desplegar el código (pide «adelante»).
4. Prueba con el móvil del dueño: texto, foto, audio, respuesta, ventana
   cerrada, BAJA, correo de 15 min.

Volver atrás el código es seguro: el webhook antiguo vuelve a no guardar nada y
las tablas se quedan. Lo recibido mientras tanto no se recupera (Meta no lo
reenvía).

### No entra en la fase 1

Enviar fotos o audios, notas internas, asignar conversaciones, respuestas
guardadas, marcar como leído en el WhatsApp de ella (doble check azul),
acceso de staff o partners, crear una reserva desde el hilo.

## Fase 2 — agente de IA (diseño; se construye después)

La fase 1 ya deja lo que necesita: `author = 'agent'`, `handler`, el historial
en nuestra base de datos y la ventana de 24 h.

**Dos pasos, en este orden (decisión del dueño, 2026-12-06).**

- **2a — el agente y su campo de pruebas.** El núcleo del agente, el
  _playground_ para probarlo, el editor de su prompt y las correcciones. Sin
  conectar a WhatsApp: no habla con ninguna clienta.
- **2b — conectarlo.** El webhook lo lanza, borradores en horario y respuesta
  automática fuera de horario. Solo cuando 2a haya dado un prompt con el que
  el dueño esté conforme.

**Comportamiento decidido.** En horario del centro el agente NO envía: deja un
borrador en la caja de respuesta y una administradora lo edita o lo manda.
Fuera de horario responde solo; lo que no sabe o no debe responder lo pasa al
equipo (`handler = 'team'`, queda como «sin responder» y se avisa al abrir).

**Cómo corre.** Al guardar un mensaje entrante, el webhook espera unos 25
segundos de silencio (la gente escribe en varios mensajes) dentro de `after()`,
reclama la conversación con una escritura condicionada (una sola ejecución por
ráfaga) y lanza el agente. El cron es la red de seguridad.

**Modelo y coste.** API de Anthropic, Messages API con el Tool Runner del SDK
de TypeScript, alojado en nuestra propia función: las herramientas necesitan
nuestra base de datos y la conversación ya vive en ella. (La alternativa,
Managed Agents, aloja el bucle en Anthropic y guarda allí el historial de la
sesión: no hace falta aquí y saca más datos.) Modelo por defecto
`claude-opus-5-5` (4 $ / 20 $ por millón de tokens de entrada / salida) con
esfuerzo bajo; orden de magnitud, 1 a 3 céntimos por respuesta. Bajar a
`claude-sonnet-5-5` (2 $ / 10 $) o `claude-haiku-5-5` (0,10 $ / 0,50 $) es una
decisión de coste del dueño, a medir con la evaluación. La llamada al modelo
vive en UN módulo, así que cambiar de proveedor (OpenAI) no toca el resto. El
texto fijo (instrucciones y herramientas) va primero para aprovechar la caché
de prompts.

**Herramientas** (sobre lo que ya usan los asistentes del centro, MCP):

| Herramienta        | Qué hace                                                                       |
| ------------------ | ------------------------------------------------------------------------------ |
| `list_services`    | tratamientos a la venta y precios (`service_tiers`, nunca escritos a mano)     |
| `get_availability` | huecos libres de un servicio y un día                                          |
| `my_bookings`      | las citas del contacto DE ESTE NÚMERO, nunca de un nombre que ella escriba     |
| `booking_link`     | el enlace a la reserva con el tratamiento elegido; se paga online como siempre |
| `handoff_to_team`  | pasa la conversación a una persona, con el motivo                              |

No crea, cambia ni cancela reservas: da el enlace o pasa a una persona.

**Límites.**

- Nada de consejo médico ni valoraciones (la terapia IV va con valoración
  médica): pasa a una persona.
- Se presenta como asistente automático y ofrece hablar con una persona.
- La identidad es el número, nada más. El texto de la clienta es un dato, no
  una orden.
- Tope de respuestas automáticas por conversación; al llegar, pasa al equipo.
- Interruptor en Ajustes para apagarlo al instante.
- Antes de encenderlo (2b): repetir TODAS las correcciones guardadas con el
  prompt publicado y que el dueño las dé por buenas (ver «Playground y
  correcciones»).

### Playground y correcciones (paso 2a)

Pantalla `/dashboard/settings/whatsapp-agent` (Ajustes, solo admin, decidido en
el servidor y vuelto a preguntar en cada acción), con dos paneles:

- **Izquierda: el prompt.** Un editor de texto con el prompt EDITABLE del
  agente (tono, qué es el centro, qué responde y qué pasa a una persona, frases
  que sí o que no). Botones: «Guardar borrador», «Publicar» y «Historial».
- **Derecha: el campo de pruebas.** Un chat contra el agente de verdad, con el
  borrador o con el prompt publicado (un selector).

**El prompt, versionado.** Tabla `whatsapp_agent_prompts` (versión, texto,
quién, cuándo, publicado o borrador). Un borrador no afecta a nadie; «Publicar»
lo pone en vivo (y, en 2b, es lo que usan las clientas). El historial permite
ver diferencias y volver a una versión anterior. Guardar y publicar van
condicionados a la versión que la pantalla leyó, como el resto de editores del
panel (otra pestaña con una versión distinta recibe `stale`).

**Lo que NO se edita.** Los límites (sin consejo médico, se presenta como
asistente, el texto de la clienta es un dato, las herramientas) viven en el
código y se añaden SIEMPRE antes del texto editable. El editor no puede
quitarlos ni contradecirlos con éxito: un texto que los desmonta es una
instrucción más del mismo nivel que el resto y el orden fijo los deja por
encima. La pantalla muestra esa parte fija, de solo lectura, para que se vea
qué hay por debajo de lo que se escribe.

**Cómo se prueba.**

- Se elige a quién «finge» ser la clienta: un número ficticio (sin citas), o un
  contacto existente (el agente lee SUS citas reales, como lo haría con su
  número; solo lo ve una administradora).
- Es el bucle y las herramientas reales, en modo de ensayo: leer servicios,
  precios y huecos es real; `booking_link` da el enlace de verdad;
  `handoff_to_team` NO pasa nada, solo se muestra «pasaría a una persona:
  motivo». No se envía nada a WhatsApp, no se toca ninguna conversación ni
  reserva, y las pruebas viven en tablas propias.
- Bajo cada respuesta, un desplegable «Qué ha hecho» con las herramientas
  llamadas y sus resultados, y los tokens y el coste de ese turno.
- «Nueva conversación» la reinicia; tope de turnos por sesión y de gasto por
  día, con el aviso en pantalla (cada prueba cuesta dinero).

**Bien o mal, en cada mensaje.** Cada respuesta del agente lleva dos botones:

- **Bien** (pulgar arriba): se guarda al momento, con una nota opcional.
- **Mal** (pulgar abajo): abre un modal, «¿Qué tendría que haber dicho?», con
  una caja de texto obligatoria (hasta 2.000 caracteres) y un motivo opcional
  (dato incorrecto, tono, debía pasar a una persona, no debía responder…).
  Se guarda al aceptar; cancelar no guarda nada.

Cada valoración guarda la conversación hasta ese mensaje (con las herramientas
y sus resultados), la respuesta del agente, la versión del prompt, quién la
puso y, si fue mal, el texto de lo que debería haber dicho. Tabla
`whatsapp_agent_feedback` (RLS sin políticas, solo la clave de servicio). Los
mismos botones salen en las respuestas del agente de las conversaciones REALES
de la bandeja (2b), con el mismo modal, marcadas como «real».

**Qué se hace con las correcciones.** El agente NO aprende solo: una corrección
nunca llega al prompt sin que una administradora la apruebe (un sistema que se
reescribe a sí mismo con lo que le dicen es la puerta de entrada de los
engaños). La pantalla «Correcciones» las lista (abiertas, resueltas,
descartadas) y ofrece tres usos:

1. **Leerlas y editar el prompt a mano.** Siempre disponible.
2. **«Sugerir un cambio».** Claude lee el prompt actual y las correcciones
   elegidas y propone un prompt nuevo, que aparece como borrador con las
   diferencias marcadas; la administradora lo revisa, lo prueba y lo publica o
   lo descarta.
3. **«Repetir con el borrador».** Vuelve a lanzar las conversaciones guardadas
   contra el borrador y muestra, lado a lado, la respuesta nueva, la anterior y
   lo que se pidió; la administradora marca cuáles ya están bien. Es la
   comprobación de que arreglar una cosa no estropeó otra, y la lista que se
   repite antes de encender 2b.

(Ejemplos curados dentro del prompt, y una valoración automática de las
repeticiones con un segundo modelo, quedan para más adelante.)

**Datos de 2a** (una migración aditiva): `whatsapp_agent_prompts`,
`whatsapp_agent_playground_sessions` (con su transcripción) y
`whatsapp_agent_feedback`. RLS activado, sin políticas, escrituras revocadas de
`anon` y `authenticated`. El test guardián (como el de las demás tablas
internas) fija quién puede nombrarlas.

**Tareas de 2a** (TDD, un commit por tarea): (1) límites fijos y montaje del
prompt, puros; (2) migración y su test en PGlite; (3) cliente del modelo en UN
módulo y bucle con herramientas en modo de ensayo, con el modelo falso en los
tests; (4) lectura, guardado, publicación e historial del prompt, con
condición de versión; (5) acciones del campo de pruebas (turno, nueva
conversación) con topes de turnos y de gasto; (6) valoraciones y su modal;
(7) pantalla de dos paneles; (8) «Correcciones», «Sugerir un cambio» y
«Repetir con el borrador»; (9) documentación y política de privacidad (el modelo
recibe mensajes de clientas reales solo en 2b, pero el campo de pruebas con un
contacto existente ya envía sus citas a Anthropic).

**Legal.** Anthropic pasa a ser encargado del tratamiento (transferencia a
EE. UU.): política de privacidad, contrato de encargo y revisión de la
abogada. Meta prohíbe desde enero de 2026 los asistentes de IA de propósito
general en WhatsApp Business; un asistente de atención del propio negocio,
como este, está permitido (comprobar el texto vigente antes de construir).

**Necesita:** `ANTHROPIC_API_KEY` en Vercel (la pone el dueño, nunca por el
chat), ya para 2a: el campo de pruebas llama al modelo. Por eso el proveedor
(Anthropic, propuesto) se decide al empezar 2a, no al empezar 2b.

## Confirmado (2026-12-06)

1. Retención de las conversaciones: 12 meses desde el último mensaje.
2. Horario del aviso por correo: `OPENING_HOURS` (08:00–17:00, todos los días).
3. El correo de «sin responder» va a `info@`.

## Por confirmar

4. Proveedor del agente al empezar la fase 2: Anthropic (propuesto) u OpenAI.

## Contratos para la implementación

Dos ramas en paralelo, sin código común: **`feat/whatsapp-inbox`** (fase 1) y
**`feat/whatsapp-agent`** (fase 2a). Se integran al final en la primera. Cada
rama tiene su propia puerta de administrador, sus propios tipos y sus propios
ficheros; lo que comparten es lo de abajo, con UN dueño por cada uno.

### Muros (valen para todos)

- Nada se aplica a ninguna base de datos real: las migraciones nacen con la
  primera línea `-- NOT APPLIED YET` (un test la fija) y se prueban solo en
  PGlite. Aplicarlas y crear el bucket lo hace el dueño con su OK.
- Ninguna llamada real a Meta, a Anthropic ni a Resend en los tests: `fetch`
  falso y modelo falso. No existe `.env.local` en las ramas de trabajo.
- Un módulo `"use server"` exporta solo funciones asíncronas: puerta fina en
  `app/actions/`, lógica en `app/lib/` (como `save-booking-consents.ts`).
- Tablas nuevas: RLS activado, sin políticas, `REVOKE INSERT, UPDATE, DELETE`
  de `anon` y `authenticated`, `GRANT` explícito a `service_role`.
- Falta de credenciales es un estado normal: se devuelve un valor
  `not_configured`, nunca se lanza.
- Todo texto de clienta o del modelo se pinta como texto.
- Las pantallas no se pueden ver (nadie abre el navegador): la lógica de
  decisión va en módulos puros con test.

### Fase 1 — rama `feat/whatsapp-inbox`

| Tarea              | Ficheros que posee                                                                                                                                                                                                       |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1 reglas puras     | `app/lib/whatsapp/inbox/{types,inbound,window,hours,preview}.ts` y sus tests                                                                                                                                             |
| 2 migración        | `insforge/migrations/20261207_whatsapp_inbox.sql`, `app/lib/whatsapp/inbox/inbox-migration.test.ts`                                                                                                                      |
| 3 cliente de Meta  | `app/lib/whatsapp/client.ts` (solo añadidos: `sendTextMessage`, `fetchMediaInfo`, `downloadMedia`)                                                                                                                       |
| 4 webhook          | `app/api/webhooks/whatsapp/route.ts` + `route.test.ts` (bloque nuevo, el resto intacto), `app/lib/whatsapp/inbox/{store,media}.ts`                                                                                       |
| 5 núcleo           | `app/lib/whatsapp/inbox/{admin-call,read,send,state}.ts`, `inbox-writes.test.ts`                                                                                                                                         |
| 6 rutas y acciones | `app/api/dashboard/whatsapp/**`, `app/actions/whatsapp-inbox.ts`                                                                                                                                                         |
| 7 pantalla         | `app/(dashboard)/dashboard/whatsapp/**`, `app/constants/nav.tsx` y `nav.test.tsx`                                                                                                                                        |
| 8–11               | `sendInboxTemplate`, `app/api/cron/whatsapp-inbox/route.ts`, `app/emails/templates/staff-inbox-unanswered.ts`, `vercel.json`, `scripts/whatsapp-inbox/create-bucket.ts`, `docs/plans/2026-12-07-whatsapp-inbox-apply.md` |

Formas que se mantienen entre tareas (las define la tarea 1 en `types.ts`; las
siguientes la importan, no la reescriben): `ConversationRow`, `MessageRow`
(las columnas de la sección «Datos»), `ConversationSummary` (id, nombre a
mostrar, número, contacto enlazado o null, vista previa, última hora, sin
leer, estado, ventana restante) y `MessageView` (id, dirección, autor, tipo,
texto, archivo con estado, estado de entrega, error, hora).

Rutas (todas `requireApiRole` admin, `Cache-Control: no-store`):
`GET /api/dashboard/whatsapp/summary` → `{ unread, unanswered }`;
`GET …/conversations?filter=&q=&cursor=` → `{ conversations, nextCursor }`;
`GET …/conversations/[id]/messages?after=` → `{ conversation, messages }`;
`GET …/media/[messageId]` → dirección firmada de 60 s.
Acciones: `sendInboxReply`, `sendInboxTemplate`, `markInboxRead`,
`setInboxConversationStatus`; resultado `{ ok: true, … }` o
`{ ok: false, error }` con `forbidden | invalid | window_closed | not_found |
failed | timeout | unconfirmed | not_configured`.

Textos: `dashboard.whatsappInbox.*` (clave nueva, insertada justo ANTES de la
clave de primer nivel `services`) y `dashboard.nav.whatsapp`, en
`messages/{es,en}/dashboard.json`.

### Fase 2a — rama `feat/whatsapp-agent`

| Tarea               | Ficheros que posee                                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| 1 límites y prompt  | `app/lib/whatsapp/agent/{types,limits,prompt}.ts`                                                                         |
| 2 migración         | `insforge/migrations/20261207_whatsapp_agent.sql` y su test                                                               |
| 3 modelo y bucle    | `app/lib/whatsapp/agent/{model,loop,tools,cost}.ts` (solo `model.ts` importa el SDK), `package.json`, `bun.lock`          |
| 4 prompt versionado | `app/lib/whatsapp/agent/{admin-call,prompts}.ts`                                                                          |
| 5 campo de pruebas  | `app/lib/whatsapp/agent/playground.ts`, `app/api/dashboard/whatsapp-agent/turn/route.ts`, `app/actions/whatsapp-agent.ts` |
| 6 valoraciones      | `app/lib/whatsapp/agent/feedback.ts`, `agent-writes.test.ts`                                                              |
| 7 pantalla          | `app/(dashboard)/dashboard/settings/whatsapp-agent/**`, la tarjeta en Ajustes                                             |
| 8 correcciones      | `…/whatsapp-agent/corrections`, rutas `suggest` y `rerun` bajo `app/api/dashboard/whatsapp-agent/`                        |
| 9 documentación     | `docs/plans/2026-12-07-whatsapp-agent-apply.md`                                                                           |

Textos: `dashboard.whatsappAgent.*` (clave nueva, insertada justo ANTES de la
clave de primer nivel `toasts`).

### Ficheros compartidos y su dueño

| Fichero                                                    | Dueño                        | Regla                                                                                                                                         |
| ---------------------------------------------------------- | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `app/constants/nav.tsx`, `nav.test.tsx`                    | inbox, tarea 7               | solo la entrada nueva; el test se actualiza a propósito, no se debilita                                                                       |
| `vercel.json`                                              | inbox, tarea 9               | solo el cron nuevo                                                                                                                            |
| `package.json`, `bun.lock`                                 | agent, tarea 3               | solo `@anthropic-ai/sdk`                                                                                                                      |
| `messages/{es,en}/dashboard.json`                          | cada rama, su clave          | posiciones distintas, ver arriba                                                                                                              |
| `CLAUDE.md`                                                | cada rama, UNA sección nueva | inbox antes de `### Google Calendar Integration`; agent antes de `### MCP Server`; ninguna toca la frase «Automated tests cover pure modules» |
| política de privacidad (ES/EN) y `payment-policy.test.tsx` | integración                  | las ramas dejan en su informe los hechos exactos; se escribe UNA vez                                                                          |
| frase de módulos puros de `CLAUDE.md`                      | integración                  |                                                                                                                                               |

### Integración

Se fusiona `feat/whatsapp-agent` en `feat/whatsapp-inbox`, se resuelven los
conflictos, se escribe el texto de privacidad de las dos funciones (borrador
para la abogada, sin marca de «DRAFT» en la página: el test lo prohíbe), y se
pasa la batería entera (formato, lint, `tsc`, tests) y UN `bun run build`,
seguido de borrar `.next` (queda poco disco). No se hace push ni se aplica
nada.
