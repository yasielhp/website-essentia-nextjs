# Revisión de lo implementado y plan de correcciones (2026-12-09)

**Alcance.** Todo el paquete de correcciones que está en producción: `main` = `963fd19d`, 63 commits desde `6f993032`, 323 archivos. Incluye regalos con «Anular» y «Reponer», la ventana con correo, la bienvenida de WhatsApp y los cambios de la bandeja, las correcciones de la web pública, ENERO10 y el enlace de pago.

**Cómo se revisó.**

- Cuatro revisiones independientes, una por zona, solo de lectura. Cada hallazgo se comprobó leyendo el código, con una prueba o con un trazado.
- Volví a comprobar a mano los más graves.
- Se suman los fallos que vi en la prueba de punta a punta del enlace de pago en la preview.

**Resultado.**

- La suite completa pasa (12 339 pruebas).
- No hay nada crítico.
- Hay fallos importantes en cuatro sitios:
  - el enlace de pago, ya en producción;
  - la baja en un clic de TODOS los correos de campaña, ya en producción;
  - la ventana con correo, que todavía no hay ninguna creada;
  - los regalos, que están apagados.

Prioridades:

- **P0**: ya en producción y afecta a clientas o a la ley. Arreglar ya.
- **P1**: antes de encender algo (regalos, ventana con correo, la bienvenida) o cuando pierde dinero.
- **P2**: menor.

---

## P0 — Arreglar ya

### 1. Enlace de pago: el enlace sigue valiendo si el equipo cambia la reserva

El checkout y la página de pago no vuelven a aplicar la regla del enlace (`payLinkProblem`). Solo miran que la reserva esté pendiente y sin dinero. Comprobado en `app/api/checkout/booking-session/route.ts:162-206` (solo lee `id, service_id, tier_id, status, payment_status, amount_paid_eur, stripe_session_id`).

Dos casos:

- **Cambio a habitación de hotel.** El equipo cambia el lugar a habitación de hotel, lo que reprecia la reserva al precio de suite. La clienta paga con el enlace viejo el precio web con el descuento en línea, y el checkout reescribe el precio a ese importe. Es justo lo que el dueño quería evitar al limitar el enlace al centro.
- **Sesión adelantada.** El equipo adelanta la sesión. El enlace se puede pagar después de la sesión, y el cron retiene la hora hasta la caducidad original, porque `payLinkDeadline` no mira el inicio de la sesión.

**Arreglo:**

- En la rama del token, el checkout lee también `created_by_role, location, date, time` y responde 409 `not_open` si `payLinkProblem` no es nulo.
- `loadPayPage` responde `closed` en el mismo caso.
- El plazo del cron se topa con el inicio de la sesión.
- Pruebas de los dos casos.

### 2. La baja en un clic de los correos no da de baja a nadie

Afecta a todas las campañas y al correo del código de bienvenida. Los correos anuncian `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (`app/lib/campaigns/dispatch.ts:521`, `app/lib/promo/welcome-code.ts:85`). La dirección a la que apunta es una PÁGINA, sin manejador POST (comprobado: solo existen `page.tsx` y `unsubscribe-content.tsx`).

Qué pasa: el botón «Cancelar suscripción» de Gmail o Yahoo hace un POST, recibe un 200 y le dice a la persona que está de baja. No cambia nada y le siguen llegando campañas. Es un problema de consentimiento (LSSI y RGPD) y de entregabilidad (Gmail y Yahoo exigen que funcione).

**Arreglo:**

- Una ruta POST que llame a `unsubscribeByToken` (idempotente, sin cookies, 200 siempre).
- Una prueba que haga el POST y vea la baja.
- Mientras no exista, quitar la cabecera `-Post`.

### 3. Menú «Método Essentia»: puede llevar a un 404

Si se apaga en Ajustes el tipo de sesión del Drenaje Linfático Integrativo, su página da 404. El bloque de portada se oculta, pero el enlace del menú sigue en todas las páginas (`useSiteMenu` no mira los tratamientos ocultos).

**Arreglo:** los dos layouts leen `isTreatmentHidden` del Método y pasan un indicador al proveedor; el menú quita la entrada. Con prueba.

---

## P1 — Antes de encender, o porque pierde dinero

### Enlace de pago

4. **Un pago abandonado reprecia la reserva del equipo para siempre.** Cada apertura del checkout escribe `price_eur` = precio web con descuento y `payment_mode = full`. Si la clienta no paga y luego paga en el centro, el panel propone cobrar el precio rebajado: con 100 € en el centro y 81 € en línea, se cobran 19 € de menos.
   - Arreglo: en las reservas del enlace no tocar el precio hasta que llegue el dinero. El importe va en la línea `payment/checkout` y lo fija el webhook. O bien restaurar el precio del centro al soltar el enlace.

### Ventana con correo (antes de crear la primera ventana de este tipo)

5. **El código del cupón se puede recuperar del `version` público.** El hash (cyrb53) es reversible. Con las respuestas en español y en inglés se confirma un código candidato sin conocer el id de la ventana (verificado con «BIENVENIDA10»).
   - Arreglo: sacar el código del cálculo de `version` en las ventanas `capture`, o usar HMAC-SHA256 con un secreto del servidor.
6. **El interruptor de la lista enciende una ventana `capture` sin cupón y la deja ilegible.** Queda como «No se puede leer», sin interruptor para apagarla, y guardarla pisa sus textos.
   - Arreglo: `setPromoWindowEnabledCore` comprueba la regla del cupón. Esa regla sale del esquema de lectura y queda solo en el guardado y en el encendido.
7. **Los frenos contra el «bombardeo» de correos se esquivan.** Por IP sin agrupar IPv6 en su /64, y por dirección literal: `ana+1@…`, `ana+2@…` y las variantes con puntos de Gmail cuentan como direcciones distintas. Se verificaron 60 correos a un mismo buzón sin ninguna negativa, y cada variante queda como un contacto suscrito más.
   - Arreglo: `callerKey(ip)` y la dirección en forma canónica (sin `+etiqueta`, y sin puntos en Gmail).
8. **Sin plazo máximo.** El tiempo de respuesta delata a quien se dio de baja.
   - Arreglo: responder `{ ok: true }` tras los frenos y hacer el resto después de la respuesta, con un plazo de 3 s.
   - Contar el freno de dirección solo cuando el envío sale.
9. **La dirección acaba en los registros** cuando Resend rechaza un envío (`app/emails/send.ts:126`, `app/lib/newsletter.ts:77`).
   - Arreglo: un modo silencioso en `sendEmail` y registrar solo el código de error.
10. **La clave de caché del snapshot es la misma de antes.** Un despliegue de vuelta a una versión anterior podría servir una ventana `capture` como de botón, con el código, durante 1 o 2 minutos.
    - Arreglo: cambiar la clave (`v2`).

### Regalos (antes de `GIFTS_ON_SALE = true`)

11. **Se puede programar la entrega para el día en que caduca, y el cron envía tarjetas ya caducadas.**
    - Arreglo: el último día de entrega, bastante antes de la caducidad.
    - Arreglo: `isCardDue` y la consulta del cron se saltan `expires_at < hoy` y avisan al equipo.
12. **La regla de 24 h de «Reponer» no tiene nada detrás.** Si la reserva canjeada se cancela con 30 h de antelación, la tarjeta sigue «canjeada» y nadie se entera, aunque los Términos 3.6 dicen que vuelve a estar disponible.
    - Arreglo: la lista muestra «reserva cancelada: revisar Reponer». Mejor aún: los caminos de cancelación lo apuntan, como hace `settleBonusOnCancel` con los bonos.
13. **Una tarjeta recién anulada todavía puede salir por correo.** Pasa si se anula mientras el cron la envía.
    - Arreglo: el sello del cron exige `status = paid`.
14. **«Reenviar» envía antes de tiempo una tarjeta programada y puede duplicar el envío del cron.**
    - Arreglo: solo tras la entrega, o preguntando antes; y respetar el sello.
15. **Si falla la lectura de `gift_cards`, el webhook pierde el pago.** Lo registra como «pedido desconocido» y responde OK, y Redsys no reintenta.
    - Arreglo: registrar «PAGO NO REGISTRADO» con el pedido y, si Redsys reintenta ante un error, no responder 200.
16. **El código vivo queda escrito en el historial de la reserva** al reponer (lo ve quien tenga acceso a la reserva, también la colaboradora).
    - Arreglo: escribir el id de la tarjeta.
17. **Los scripts de analítica (Clarity) se cargan en `/regalos`.** La vista previa muestra como texto el nombre de la persona que recibe y la dedicatoria.
    - Arreglo: excluir `gifts` y `regalos` en `NO_THIRD_PARTY`.
18. **Los Términos piden el «código» para desistir, pero quien compra nunca lo recibe.**
    - Arreglo: pedir el correo y la fecha de compra, o poner el número de pedido en el recibo.
19. **Faltan cosas en el panel.**
    - No se puede corregir un correo de destinataria mal escrito, aunque los Términos prometen reenviarlo.
    - La lista se corta en 500 y no tiene búsqueda por código.
20. **`CLAUDE.md:242` está desfasado.** Aún dice que faltan «Anular» y «Reponer», que ya existen. Corregirlo para no confundir la decisión de encender.

---

## P2 — Menores

### Enlace de pago

21. **Las reservas del enlace cuentan en el tope web de 3 reservas pendientes** (`pendingHolds`). Una reserva de enlace sin plazo, porque falló el registro del enlace, cuenta para siempre.
    - Arreglo: contar solo `created_by_role` `client` y `anonymous`.
22. **Carrera entre el cron y «Generar enlace nuevo».** Se puede dar un enlace para una reserva que el cron cancela justo después.
    - Arreglo: el emisor vuelve a leer el estado tras escribir.

### Bandeja y bienvenida

23. **«Abrir es atender» puede quedarse sin marcar o marcar un mensaje que no se ha dibujado.** Los tiempos de Meta tienen resolución de segundos y pueden llegar desordenados.
    - Arreglo: incluir el estado de espera en la clave del efecto y marcar con el id del último mensaje dibujado.
24. **La tarjeta de bienvenida dice «no se envía nada» ante un error pasajero de lectura**, y no da salida.
    - Arreglo: `failed` con «Reintentar» y, para un registro dañado, «Reemplazar».
25. **La bienvenida puede llegar a quien escribió «BAJA» en el mismo paquete de mensajes** si falló el registro de la baja.
    - Arreglo: descartar a la candidata si el paquete trae una baja.
26. **La política de privacidad no nombra los botones de WhatsApp de la página de pago.**

### Panel (vistos en la prueba de la preview; vienen de antes de las correcciones)

27. **«Date & Time» en inglés en la pantalla española** de nueva reserva y de edición (`bookings/new/datetime-step.tsx:63`, `bookings/[id]/edit/form-sections.tsx:400`).
28. **Restos de la época del hotel.** «En el centro» obliga a rellenar un «Número de reserva», y se sigue ofreciendo «Habitación del hotel». Ya no estáis en el hotel (memoria: Baobab dejado el 2026-10-01). **A decidir:** quitar esos campos en el centro y, quizá, la opción de habitación.
29. **Descripciones de los servicios en inglés en el selector del panel en español**, y precios con formato «€70».

### Web

30. **El logo del JSON-LD de los artículos del blog apunta a `/logo.webp`, que da 404 en producción.** También está en el plan del blog.
31. **Las herramientas MCP del blog devuelven el texto de error de la base de datos** y dejan cambiar el slug de un artículo publicado sin redirección. Se arregla en el plan del blog.

---

## Estado (2026-12-10)

- **Lote A** (1, 2, 3) y el precio del enlace (4): EN PRODUCCIÓN (`6fc4dfa0`).
- **Lotes B** (21, 22), **C** (5–10) y **E** (23–27, 29, 30 y el enlace de privacidad del pie): EN PRODUCCIÓN (`9aa43f9c`, 2026-12-09).
- **Lote D** (11–20): EN PRODUCCIÓN (`9843f730`, 2026-12-10, con el «adelante» del dueño). Decisiones del dueño:
  - entrega programable hasta 3 meses desde la compra;
  - si se cancela una reserva canjeada, el panel avisa y el equipo pulsa «Reponer»;
  - aceptadas las tres del agente: una tarjeta caducada no se reenvía, la corrección del correo de la destinataria queda solo en el registro del servidor (una auditoría real pide migración) y el historial de la reserva muestra el número de pedido del regalo.
- **Arreglos menores** (en la PREVIEW, pendientes del «adelante»):
  - Todos los enlaces a términos, privacidad y cookies van en el idioma de la página (`legalHref`, `app/lib/legal-href.ts`): datos de la reserva, bono, inscripciones de carrera y de formación, regalos, y el enlace a cookies dentro de la política de privacidad. `legal-href.test.ts` falla si vuelve un `href="/privacy"` literal.
  - El selector público de tipos de sesión escribe los precios como las tarjetas («70 €» en español, «€70» en inglés).
- Pendiente: el 28 (campos de hotel en «En el centro»), que necesita decisión.

## Orden propuesto

| Lote | Qué                                         | Días  | Cuándo                                         |
| ---- | ------------------------------------------- | ----- | ---------------------------------------------- |
| A    | P0: 1, 2 y 3                                | 1     | Ya. Preview, «adelante», `main`.               |
| B    | P1 del enlace (4) y P2 del enlace (21, 22)  | 0,5   | Con el lote A o justo después.                 |
| C    | P1 de la ventana con correo (5–10)          | 1     | Antes de crear la primera ventana `capture`.   |
| D    | P1 de regalos (11–20)                       | 1,5–2 | Antes de encender los regalos.                 |
| E    | P2 de la bandeja, el panel y la web (23–30) | 1     | Cuando haya hueco. El 28 necesita la decisión. |

Ninguno necesita migración, salvo que en el 12 se elija apuntar la regla de 24 h en un sitio nuevo (sigue el patrón de los bonos: entradas en `booking_events`, sin migración).

El plan del blog autónomo está aparte: `docs/plans/2026-12-09-blog-autonomo-chatgpt-plan.md`.
