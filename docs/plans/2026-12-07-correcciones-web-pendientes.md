# Correcciones web: revisión y lo que falta

Fecha: 2026-12-07, tarde. Rama `corr/integration` (desde `6f993032`, sin fusionar ni subir).

Documentos relacionados:

- El plan: `2026-12-07-correcciones-web-plan.md`.
- El texto exacto del PDF: `2026-12-07-correcciones-web-source.md`.
- El detalle técnico de lo construido, por pista: `2026-12-07-correcciones-web-implementation-notes.md`.

Este documento es el resumen para decidir.

---

## En una frase

Las fases **1, 2.1 a 2.3, 3 y 4A** están construidas. Los regalos van **apagados**: nada se puede comprar ni se ve en producción. La rama pasa los tests, los tipos, el lint, el formato y `next build`. **Nadie la ha mirado en un navegador.** Faltan las fases 2.4, 2.5, 4B, 5 y 6, el texto legal de los regalos y varias decisiones vuestras.

---

## Revisión

**Comprobado sobre la rama:**

- Suite completa: 11 834 tests, 0 fallos.
- `tsc`, `eslint` y `prettier`: limpios.
- `next build`: correcto. Salen `/[locale]/gifts`, `/api/checkout/gift-session`, `/api/cron/gift-delivery` y `/dashboard/gifts`.

**Leído a mano (el camino del dinero):**

- **Webhook de Redsys:** el regalo es la tercera búsqueda, después de reserva y bono. Reservas y bonos no cambian. Con la tabla aún sin crear, un pedido desconocido sigue respondiendo «OK» a Redsys.
- **Checkout:**
  - Precio leído de `service_tiers` en el servidor, en céntimos, que es lo que espera Redsys (igual que reservas y bonos).
  - Esquema estricto.
  - Interruptor comprobado antes de leer nada.
  - Freno por visitante, nunca por dirección.
- **Cobro (`handleGiftPaid`):**
  - El pago se registra primero, en una sola escritura (estado, importe, código y caducidad).
  - Un aviso repetido no hace nada ni envía nada.
  - Un importe distinto se registra y queda marcado.
  - Nunca lanza un error hacia Redsys.

**Corregido en esta revisión (commit aparte):**

- La migración `20261207_gift_cards.sql` repetía el fallo de esta mañana con la tabla de la clave del agente. En la VPS, los privilegios por defecto dan a `service_role` DELETE y TRUNCATE en cada tabla nueva. El archivo solo hacía GRANT, así que la tabla habría quedado borrable por la clave de servicio, aunque el diseño dice «sin borrado».
- Ahora el archivo hace `REVOKE ALL … FROM PUBLIC, anon, authenticated, service_role` antes del GRANT.
- Su test reproduce los privilegios por defecto de la VPS. Comprobado: falla con el archivo anterior y pasa con el nuevo.

**Los dos revisores** (dinero y seguridad; textos contra el PDF) no encontraron nada grave. Lo menor que vieron está en «Trabajo pendiente».

---

## Qué está hecho, punto por punto

| Punto del plan                     | Estado                                                     | Qué falta                                                  |
| ---------------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------- |
| 1.1 Portada                        | Hecho: «La belleza de cuidarte / desde dentro» + subtítulo | **Vuestra confirmación** (decisión 1)                      |
| 1.2 Sobre nosotros                 | Hecho, en `/sobre-nosotros` y en la portada                | Inglés revisado                                            |
| 1.3 Repaso de «salud»              | Solo **listado** (sección 6 de las notas)                  | Que aprobéis la lista; luego aplicarla                     |
| 1.4 Menú                           | Hecho: Bienestar · Método Essentia · Medicina · Regala     | «Regala» solo aparece cuando los regalos se vean           |
| 1.5 Introducción de bonos          | Hecho                                                      | —                                                          |
| 1.6 Promesas del método            | Hecho en el drenaje y en el protocolo IV que lo combina    | Inglés revisado                                            |
| 1.7 Kinéa Signature                | No hecho                                                   | Que digáis qué cambia en su texto                          |
| 2.1 Dos formas de reservar         | Hecho en `/reserva`                                        | En las fichas de tratamiento; textos del documento de Yuli |
| 2.2 Botón «¿Necesitas ayuda?»      | Hecho en todos los pasos de la reserva                     | ¿También en «pago no abierto» y cancelar? (decisión 6)     |
| 2.3 Texto del pago completo        | Hecho (paso de pago y confirmación)                        | Confirmación de Yuli                                       |
| 2.4 Bienvenida automática WhatsApp | No hecho                                                   | —                                                          |
| 2.5 Enlace de pago por WhatsApp    | No hecho                                                   | Plazo de la hora sin pagar (decisión 9)                    |
| 3.1 Bloque del método en portada   | Hecho, con foto; hueco para Vimeo                          | El vídeo                                                   |
| 3.2 Ficha del Drenaje              | Hecho, con su composición propia                           | ¿Cierre con «¿Listo para comenzar?»? (decisión 7)          |
| 4A Regalos: compra y envío         | Hecho y **apagado**                                        | Legal, migración, decisiones, prueba (abajo)               |
| 4B Canje online                    | No hecho                                                   | —                                                          |
| 5 Ventana con captación de correo  | No hecho                                                   | —                                                          |
| 6 Essentia Signature               | No hecho                                                   | Validación interna; duración anunciada 120 / reservada 150 |

---

## Antes de publicar la rama (aunque los regalos sigan apagados)

1. **El titular de la portada vuelve atrás un cambio vuestro.** Esta mañana pusisteis «Abrimos un nuevo espacio en Santa Cruz de Tenerife». La rama pone «La belleza de cuidarte desde dentro», que el PDF pide y nadie ha confirmado. Otra sesión pidió además «abrimos nuevo espacio en santa cruz de tenerife», en minúsculas. **Hay que elegir antes de publicar.**
2. **HECHO el 2026-12-07: migración de regalos aplicada en el VPS y verificada.** Aplicar la migración de regalos antes del despliegue. Es aditiva y la tabla queda cerrada al navegador. Si no se aplica antes:
   - los administradores verán «Tarjetas regalo» en el menú del panel y la página dará error;
   - el cron `gift-delivery` dejará un 500 cada hora en los registros de Vercel.
   - Alternativa: quitar el cron de `vercel.json` y la entrada del menú hasta aplicarla.
3. **Mirarla en una preview**, en móvil y escritorio:
   - la cabecera con cuatro entradas entre 768 y 900 px (puede no caber);
   - el menú móvil;
   - el botón de ayuda frente al aviso de cookies;
   - la ficha del método bajo la cabecera fija;
   - el bloque del método en la portada.
4. **Inglés:** todo el inglés nuevo es una propuesta y lo tiene que revisar Alex.
5. **Privacidad:** la reserva enlaza ahora a WhatsApp (`wa.me`). No se envía nada hasta que la clienta pulsa, y el mensaje solo lleva el nombre del paso. Conviene nombrarlo en la política. Vimeo habrá que nombrarlo cuando haya vídeo.

---

## Antes de vender regalos (`GIFTS_ON_SALE = true`)

1. **Texto legal.** Ni Términos ni Privacidad están escritos.
   - **Términos:** caducidad, canje, sin devolución en dinero, precio fijado al comprar, solo digital, sin promociones, regla de las 24 horas.
   - **Privacidad:** el nombre y el correo del destinatario, que los da otra persona, y el plazo para guardarlos.
   - Detalle en la sección 9 de las notas.
2. **Conservación de los datos:** nada borra ni anonimiza `gift_cards`, que guarda el nombre y el correo de un tercero. Hace falta decidir un plazo (decisión 5) y un trabajo que lo cumpla.
3. **Contabilidad del canje:** «Canjear» marca la tarjeta como usada pero **no** deja la reserva pagada por regalo ni toca su dinero. Hay que decir cómo se apunta (decisión 4). El IVA de la tarjeta se paga al venderla.
4. **HECHO:** precio que vio la clienta. El checkout recibe `expectedPriceCents` (obligatorio) y, si el precio de Ajustes ya es otro, responde 409 `price_changed` antes de escribir nada; la página pide recargar y, como se lee en vivo en cada visita, el reintento cobra el precio nuevo que ella ya ha visto.
5. **HECHO:** el botón «Regalar» ya no sale en las fichas de IV (solo en los servicios de `GIFT_SERVICE_IDS`). Si se decide que los sueros se regalan (decisión 3), hay que meter `intravenous-therapy` en esa lista y en el catálogo.
6. **Probarlo de verdad.** En una preview la página se ve, pero el checkout responde 404 porque el interruptor está apagado, así que no se puede comprar. Las notas proponen probar en una preview, y ese paso no funciona tal como está escrito. Además, las previews usan el Redsys de producción, así que cualquier prueba es un cobro real.
   - **Opción A:** una compra real pequeña con vuestros datos, ya en producción, nada más encender.
   - **Opción B:** un interruptor solo para previews (variable de entorno) y la misma compra real en la preview.
   - Sin ninguna de las dos, la compra se estrena con una clienta.
7. **Pendientes técnicos menores del regalo:**
   - el cron de entrega no deja de reintentar una dirección que Resend rechaza siempre;
   - un envío de resultado desconocido no se reintenta solo (el equipo usa «Reenviar»);
   - el staff no ve la entrada del panel, solo llega por la dirección;
   - recepción no puede canjear una tarjeta caducada.

---

## Decisiones que necesitamos de vosotros

1. **Titular de portada:** «La belleza de cuidarte desde dentro», el anuncio de apertura, o las dos cosas (una arriba y otra de subtítulo).
2. **Caducidad del regalo:** hoy 12 meses, en una constante. ¿Se puede cambiar por otro tratamiento en recepción?
3. **Qué se regala:** hoy faciales, corporales y la experiencia Signature, sin los sueros IV. ¿Correcto?
4. **Contabilidad del canje:** cómo queda la reserva pagada con un regalo.
5. **Plazo de conservación** de los datos del regalo, sobre todo los del destinatario.
6. **Ayuda en la reserva:**
   - ¿El botón también en «no se pudo abrir el pago» y en cancelar?
   - ¿La tarjeta «Reserva online» lleva botón?
   - ¿Las dos formas de reservar van también en cada ficha?
7. **Ficha del método:** ¿termina con el cierre común («¿Listo para comenzar?» y «Ver todos los tratamientos»)?
8. **Menú:**
   - ¿«Método Essentia» y «Regala Essentia» también en el pie?
   - Si se apaga solo el tipo de sesión del drenaje, el enlace del menú lleva a una página que no existe (404). ¿Lo ocultamos también en ese caso?
9. **Enlace de pago por WhatsApp (2.5):** cuánto tiempo se guarda la hora sin pagar. Propuesta: 24 horas.
10. **BIENVENIDA10** (fase 5): ¿solo para clientas nuevas? Caduca el 31 de diciembre y la ventana de enero lo usa.
11. **Precio del regalo:** si un tipo de sesión tiene precio de centro y precio web distintos, el regalo usa el de centro y la reserva online cobra el web. ¿Cuál vale?
12. **Lista de «salud» (1.3):**
    - aprobar o corregir la lista de frases;
    - quitar `MedicalClinic` del tipo de negocio que ve Google;
    - cambiar el título «Centro de Longevidad» de la portada en Google.

---

## Material que falta

- El documento de reservas de Yuli. Sustituye los textos provisionales de las dos formas de reservar y del pago completo.
- Las frases y descripciones cortas de cada tratamiento para las tarjetas regalo. Hoy solo tiene Signature.
- El vídeo de metodología (Vimeo) y los tres vídeos horizontales de Yuli.
- Fotos propias para el bloque del método y para regalos.
- El documento del blog que mencionó Alex.
- La revisión del inglés por Alex.

---

## Trabajo técnico pendiente, por orden propuesto

1. **Remates de esta rama**, cuando contestéis:
   - titular;
   - lista de «salud»;
   - 2.1 en las fichas;
   - botón de ayuda en más páginas;
   - enlace del menú con el drenaje apagado;
   - botón «Regalar» en IV;
   - precio esperado en el checkout del regalo;
   - texto legal.
2. **Fase 5**, ventana con captación de correo: dos tipos de ventana, el envío del código por correo y una línea de privacidad. 2 a 3 días.
3. **Fase 2.4**, bienvenida automática en WhatsApp: un texto editable en Ajustes y una regla fija, no el agente. 1 día.
4. **Fase 6**, Essentia Signature: texto de la página 4, columna de duración anunciada (120 visible, 150 reservada) con su campo en Ajustes, y el bloque beige «Regalar esta experiencia». Se reactiva cuando la validéis. 2 días.
5. **Fase 2.5**, enlace de pago por WhatsApp: reserva del panel «pendiente de pago», enlace firmado y liberación de la hora. 3 días.
6. **Fase 4B**, canje online del código en el paso de pago. 2 días.
7. **1.7**, Kinéa Signature, cuando digáis qué cambia.

---

## Fuera de este plan, pendiente del mismo día

- **Bandeja de WhatsApp:** dos commits en `feat/supabase` sin subir, `92429712` (ficha de datos, filtro, título) y `6f993032` (el clip con foto, PDF, audio, enlace y plantilla). Se suben con vuestro «adelante».
- **La línea de contexto del hilo** («Enviado por correo · …»): dejarla, quitarla o limitarla a 48 horas.
- **Plantilla `seguimiento_conversacion`:** pendiente de aprobación de Meta.
- **Clave de Anthropic:** Alex la guarda en la pantalla del agente, con una cuenta del propio centro.
- **Sentry:** enviar un evento de prueba y comprobar que no lleva datos de clientas.
