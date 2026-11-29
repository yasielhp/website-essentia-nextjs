# Cupones de descuento y ventana promocional: diseño y plan

Fecha: 2026-11-28. Estado: propuesta, pendiente de confirmar las decisiones del apartado 2.

## 1. Qué se pide

1. Crear cupones desde el panel: código, descuento, a qué servicios o tratamientos se aplica, cuántas veces se puede usar y quién puede usarlo (clienta nueva, suscrita a la newsletter, o las personas que cumplan una condición).
2. Una ventana (modal) que aparece al entrar en la web, con texto editable y un cupón enlazado: un botón aplica el cupón directamente.
3. En la reserva, el cupón aparece ya aplicado. En el paso de pago se ve si hay cupón o no, y se puede quitar o escribir otro.

## 2. Decisiones a confirmar

Cada una lleva la opción que propongo. El plan está escrito con ellas.

| #   | Decisión                                            | Propuesta                                                                                                                     |
| --- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| 1   | Cupón y descuento por pago online (Ajustes › Pagos) | No se suman: se aplica el mayor de los dos. Hoy el descuento online es 0 %, así que no cambia nada.                           |
| 2   | Dónde vale un cupón en la primera versión           | Solo en reservas pagadas en la web. Mostrador y compra de bonos quedan para una fase posterior.                               |
| 3   | Cupones del 100 % (sesión gratis)                   | No en esta versión: el banco no cobra 0 €. Porcentaje de 1 a 99; un importe fijo solo vale si deja al menos 1 € por pagar.    |
| 4   | Cupones por reserva                                 | Uno.                                                                                                                          |
| 5   | Cuándo cuenta un uso                                | Cuenta mientras la reserva sigue viva. Si caduca sin pagar o se cancela (también con reembolso), el uso queda libre otra vez. |
| 6   | Ventana promocional                                 | Una sola a la vez, sin pedir el correo. Sale una vez por visitante y vuelve a salir cuando cambias su contenido.              |

Límite que conviene conocer: «clienta nueva» y «usos por clienta» se miden por el correo de la reserva. La reserva pública no comprueba que el correo sea de quien lo escribe, así que quien use otro correo cuenta como nueva. Es el mismo límite que tiene cualquier tienda sin registro obligatorio.

## 3. Cómo encaja con lo que ya hay

- **El precio lo decide el servidor.** `/api/checkout/booking-session` cobra el tipo de sesión de la reserva (`bookings.tier_id`), nunca lo que envía el navegador, y escribe `price_eur` con el precio final. El cupón sigue la misma regla: el cobro lee el cupón de la propia reserva (`bookings.coupon_id`), nunca un código del cuerpo de la petición.
- **El descuento online ya existe** (`fullPaymentCharge` en `app/lib/payments/amounts.ts`). El cupón se añade a esa misma función, que usan el paso de pago y el cobro, para que el número mostrado y el cobrado salgan del mismo cálculo.
- **Las condiciones ya existen.** Los segmentos de campañas (`campaign_segments`, `conditionsMatch` en `app/lib/campaigns/conditions.ts`) saben decidir «nunca ha reservado», «suscrita a la newsletter», servicios reservados, última reserva y listas hechas a mano. El cupón reutiliza ese motor: no se escribe otro.
- **El webhook de Redsys no cambia.** Ya da por pagada una reserva comparando lo cobrado con `price_eur`; el reembolso devuelve lo pagado; el libro de transacciones cuenta lo pagado.
- **La caducidad de impagadas no cambia.** Una reserva web sin pagar se cancela a los 30 minutos; como un uso solo cuenta en reservas no canceladas, el cupón queda libre sin tocar ese proceso ni los demás caminos de cancelación.

## 4. Modelo de datos

Una migración, aditiva: se aplica antes del despliegue y el código actual no la nota.

**`coupons`**

| Columna                           | Qué guarda                                                                                                                                                                                  |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `code`                            | Único, en mayúsculas, `^[A-Z0-9_-]{3,32}$`.                                                                                                                                                 |
| `name`                            | Nombre interno para el equipo.                                                                                                                                                              |
| `discount_type`, `discount_value` | `percent` (1–99) o `fixed` (euros, en céntimos enteros).                                                                                                                                    |
| `service_ids`, `tier_ids`         | A qué se aplica. Los dos vacíos: a todo. Si no, a los servicios enteros y a los tratamientos marcados.                                                                                      |
| `starts_at`, `ends_at`            | Vigencia, opcional.                                                                                                                                                                         |
| `max_redemptions`                 | Usos totales, vacío = sin límite.                                                                                                                                                           |
| `max_per_client`                  | Usos por correo, por defecto 1.                                                                                                                                                             |
| `eligibility` (jsonb)             | `{ kind: "everyone" }`, `{ kind: "conditions", conditions }` (la forma de un segmento: clienta nueva, suscrita…) o `{ kind: "segment", segmentId }` (un segmento guardado, filtro o lista). |
| `active`                          | Interruptor.                                                                                                                                                                                |

**`coupon_redemptions`**: un uso. `coupon_id`, `booking_id` (único: un cupón por reserva; se borra con la reserva), correo normalizado, `contact_id`, y la foto del momento: código, precio de lista, descuento y precio final. No tiene columna de estado: un uso cuenta si su reserva no está cancelada.

**`bookings.coupon_id`**: nueva columna, el cupón que la clienta eligió para esa reserva.

**Función `reserve_coupon(...)`**: bloquea la fila del cupón, cuenta los usos vivos (totales y de ese correo) y escribe el uso en una sola transacción. Responde `ok`, `exhausted` o `client_limit`. Es lo que impide que dos personas se lleven a la vez el último uso. Sin `SECURITY DEFINER`; `REVOKE EXECUTE` a `PUBLIC`, `anon` y `authenticated`: solo la llama el servidor con la clave de servicio.

Las dos tablas llevan `ENABLE ROW LEVEL SECURITY` sin políticas y `REVOKE INSERT, UPDATE, DELETE` a los roles del navegador, como pide `CLAUDE.md`.

**Ventana promocional**: una fila más en `app_settings` (clave `promo_modal`), junto a la de pagos. No necesita tabla.

## 5. Reglas del cupón

Un módulo puro, `app/lib/coupons/rules.ts`, con sus tests:

- **Válido ahora**: activo y dentro de sus fechas.
- **Se aplica al tratamiento**: listas vacías, o el servicio o el tratamiento está marcado.
- **Quién**: `conditionsMatch` sobre los datos de ese correo (contacto y reservas). La reserva que se está pagando no cuenta: si contara, nadie sería «clienta nueva» al pagar. Un segmento borrado deja el cupón sin nadie (falla cerrado) y el panel lo avisa.
- **Importe**: en céntimos. Se calcula el precio con cupón y el precio con descuento online y se cobra el menor. Un cupón que dejaría menos de 1 € no se aplica a ese tratamiento.

El veredicto que sale al público dice poco a propósito: «no es válido» (no existe, caducado, agotado o apagado, sin distinguir), «no se aplica a este tratamiento» o «no está disponible para esta reserva» (condiciones personales, sin decir cuál). Así el formulario no revela cuál es la condición. No es una garantía total: un cupón solo para clientas nuevas contesta distinto según el correo tenga historial o no, y lo único que lo frena es el límite de intentos por visitante (nunca por correo, como el resto de rutas públicas).

## 6. Recorrido en la web

1. **Aplicar.** Por la ventana promocional, por un enlace `…/reserva?cupon=CODIGO` (útil en newsletters y WhatsApp) o escribiéndolo en el paso de pago. El código se guarda en el navegador (`localStorage`); no es un dato personal ni necesita consentimiento de cookies.
2. **Paso de pago.** El bloque de precio pasa a tener siempre tres líneas: Precio, Cupón y Total.
   - Con cupón: «Cupón BIENVENIDA10 · −7,00 € · Quitar».
   - Sin cupón: «¿Tienes un cupón?» abre un campo y el botón Aplicar.
   - El paso pregunta al servidor (`previewCoupon`: entrada estricta, límite de intentos por visitante) con el código, el tratamiento y el correo ya escrito. Si no vale, lo dice y el total vuelve al precio normal.
3. **Pagar.** El último paso envía el código dentro de `confirmPublicBooking` (su esquema estricto gana un campo). El servidor lo vuelve a juzgar y lo anota en la reserva. Si en ese instante ya no vale, no se abre ningún pago: la clienta se queda en el paso, ve el aviso y el precio normal, y decide si paga.
4. **Cobro.** `/api/checkout/booking-session` lee el cupón de la reserva, reserva el uso con `reserve_coupon`, calcula el importe, escribe `price_eur` y deja una línea en el historial: «Cupón BIENVENIDA10 · −7,00 €». Si el último uso se lo acaba de llevar otra persona, responde `coupon_unavailable`, quita el cupón de la reserva y el formulario lo explica igual que en el punto 3.
5. **Volver del banco sin pagar.** La reserva sigue pendiente con su cupón. En el paso se puede quitar o cambiar (`setBookingCoupon`: pide la reserva reclamada por ese navegador, pendiente y sin dinero); el siguiente intento de pago abre un pedido nuevo con el precio que toque.
6. **Después de pagar.** Nada nuevo: la confirmación y los correos ya muestran lo pagado. El código se borra del navegador.

Garantía que se mantiene: nunca se cobra un importe distinto del que la clienta vio sin que ella vuelva a pulsar Pagar.

## 7. Panel

> **Nota del 2026-11-28 (decisión de la dueña):** la configuración de la ventana promocional vive en **Ajustes**, no en Cupones: una tarjeta «Ventana de bienvenida» en la página de Ajustes (su estado de un vistazo) y, a un paso de ella, la página `/dashboard/settings/welcome-window` (Ajustes › Ventana de bienvenida). La lista de cupones ya no lleva ese botón. Lo que sigue, que cita la dirección `/dashboard/coupons/popup`, se escribió antes y se deja como estaba.

Entrada nueva en el menú, solo administradores: **Cupones** (`/dashboard/coupons`).

- **Lista.** Estado (interruptor), código, descuento, a qué se aplica, quién, usos («12 de 50»), vigencia.
- **Crear y editar, en página propia** (`/new`, `/[id]`), no en ventana. Secciones:
  - Código y nombre.
  - Descuento: porcentaje o importe.
  - Se aplica a: todo, servicios enteros o tratamientos concretos (los tipos de sesión activos, agrupados por servicio).
  - Límites: usos totales, usos por clienta, desde y hasta.
  - Quién puede usarlo: todo el mundo, condiciones (clienta nueva, suscrita a la newsletter; se pueden combinar) o un segmento guardado de Campañas.
- **Detalle.** Los usos: quién, enlace a la reserva, fecha, descuento; y los totales (usos, descuento dado, ingresos de esas reservas).
- **Ventana promocional** (`/dashboard/coupons/popup`):
  - Interruptor de encendido.
  - Cupón enlazado.
  - Texto en español e inglés (antetítulo, título, texto y botón), con el mismo conmutador de idioma de campañas.
  - Segundos de espera antes de salir y fechas opcionales.
  - Vista previa al lado.
- **Ficha de una reserva.** Muestra el cupón y el descuento junto al pago.

Las escrituras son Server Actions solo para administradores (`app/actions/coupons.ts`, lógica en `app/lib/coupons/`), con esquemas estrictos.

## 8. Ventana promocional en la web

- **Lectura**: `GET /api/promo-modal`, con una caché de 60 segundos y etiqueta `promo-modal` que se invalida al guardar (la CDN de Vercel no depende de la etiqueta: un cambio puede tardar hasta un minuto en verse). Es una ruta y no una Server Action porque las acciones de una página se ejecutan en fila y no deben frenar la disponibilidad del calendario. Solo responde contenido si la ventana está encendida, en fechas, y su cupón sigue siendo válido y con usos: nunca se anuncia un cupón agotado.
- **Componente**: se carga aparte, cuando el navegador está libre y pasada la espera configurada, así que las páginas siguen siendo estáticas y no afecta al LCP ni al CLS.
- **Cuándo no sale**:
  - En `/booking` y su confirmación, en la cuenta y en el panel.
  - Mientras el aviso de cookies esté sin responder: nunca dos capas a la vez.
  - Si ya se cerró o se aplicó esa versión.
- **Botón «Aplicar cupón»**: guarda el código, cierra la ventana y deja un aviso breve, «Cupón aplicado: se descontará al reservar», con enlace a Reservar. Si el cupón tiene condiciones personales, se comprueban en el paso de pago, cuando ya hay correo; el texto de la ventana debe decir la condición.
- **Accesibilidad**: foco atrapado, Escape, `aria-modal`, respeta `prefers-reduced-motion`.

## 9. Fases

**Fase 1. Motor y panel.** Se pueden crear cupones; nada cambia aún para el público.

1. Migración (`coupons`, `coupon_redemptions`, `bookings.coupon_id`, `reserve_coupon`) y verificación en `pg_class`, `pg_policies` y `has_function_privilege`. Se aplica con tu aprobación.
2. `rules.ts` y sus tests: importes en céntimos, fechas, alcance, condiciones, la reserva propia excluida.
3. Datos de un correo para las condiciones (`facts.ts`) y el juez (`validate.ts`).
4. Acciones de administración y esquemas.
5. Pantallas: lista, crear y editar, detalle; entrada en el menú y migas; textos en español e inglés.

**Fase 2. Cupón en el pago.**

6. `previewCoupon` (pública, con límite de intentos) y sus tests.
7. `couponCode` en `confirmPublicBooking`, `setBookingCoupon` y sus rechazos.
8. Cobro: reserva del uso, importe, historial, `coupon_unavailable`; tests de la ruta.
9. Paso de pago: las tres líneas, aplicar, quitar y los avisos.
10. Ficha de la reserva en el panel con su cupón.
11. Tests guardianes al día: quién escribe `bookings`, la lista de funciones `.rpc`, ningún módulo del navegador llama a `.rpc`.

**Fase 3. Ventana promocional.**

12. Ajuste `promo_modal`, su acción y la pantalla con vista previa.
13. Ruta pública con caché y sus tests.
14. Componente de la ventana, almacén del cupón aplicado y enlace `?cupon=`.
15. Textos legales: una línea en Términos (un cupón por reserva, no acumulable, sin valor en efectivo; el reembolso devuelve lo pagado) y `CLAUDE.md`.

**Después, si interesa.** Cupón en el mostrador, cupón en la compra de bonos, varias ventanas a la vez, y códigos personales de un solo uso enviados por campaña (variable `{{coupon}}`).

Cada fase se puede desplegar sola. Estimación: una jornada la fase 1, entre una y una y media la 2, una la 3.

## 10. Cómo se comprueba

- `bun run test` para las reglas, la ruta de cobro, la confirmación pública y los guardianes; `bun run format && bun run lint`; build de producción en un worktree limpio.
- La función `reserve_coupon` se prueba contra la base con un cupón de un solo uso y dos reservas de prueba, que se borran después.
- Las pantallas (panel, paso de pago, ventana) las revisas tú en el navegador.
- Un pago real de prueba con un cupón, de punta a punta, antes de anunciarlo.

## 11. Reglas añadidas tras la revisión

Estas reglas son parte del plan; las tareas las repiten.

1. **`reserve_coupon` es idempotente por reserva.** `booking_id` es único y la clienta puede volver del banco y pagar otra vez. Una segunda llamada para la misma reserva conserva o reemplaza SU uso y lo excluye de los recuentos; nunca se bloquea a sí misma. Otra reserva distinta con un cupón de un solo uso recibe `exhausted`. El correo se normaliza en un único sitio.
2. **`previewCoupon` no frena el calendario.** Las Server Actions de una página se ejecutan en fila. Lleva un plazo interno de unos 3 s (como `saveBookingConsents`): si no llega a tiempo contesta «no se pudo comprobar» y la clienta paga el precio normal. Límite de intentos por visitante, nunca por correo.
3. **«Clienta nueva»** = ninguna reserva confirmada ni completada con ese correo, sin contar la reserva que se está pagando. No se usa el estado de cliente del contacto (se promociona al pasar a `pending`, antes de pagar) ni el recuento de `audience.ts`, que cuenta también borradores y pendientes. Un borrador abandonado y una reserva cancelada siguen siendo «nueva»; una confirmada, no.
4. **Descuento online y cupón.** Se cobra el menor de los dos precios. El bloque Precio/Cupón/Total muestra el cupón solo si es el que gana; si gana el descuento online, muestra la línea del descuento online como hoy y avisa «Tu cupón no suma: ya tienes un descuento mayor» con la opción de quitarlo. El descuento online está hoy a 0 % (comprobado el 2026-11-28).
5. **Texto de la ventana promocional**: solo texto plano, con longitudes máximas en el esquema estricto; el botón solo aplica el código. `?cupon=` se valida con la expresión del código antes de guardarlo. Todo acceso a `localStorage` va en try/catch.
6. **Los tests guardianes se actualizan en la misma tarea que el código**: `bookings-writes.test.ts` (el escritor de `bookings.coupon_id` va por reclamo, no por `bookingAccess`), la lista de `.rpc` de `session-types.test.ts` y `public-definer-functions.test.ts`.
7. **Migración**: primera línea `-- NOT APPLIED …`; RLS sin políticas y `REVOKE INSERT, UPDATE, DELETE` a `anon` y `authenticated` en las dos tablas; `REVOKE EXECUTE` a `PUBLIC`, `anon` y `authenticated` en la función.

## 12. Puertas que requieren tu aprobación

Nada de esto se hace sin que lo digas: aplicar la migración a la base real, cualquier prueba que escriba filas en ella (la de concurrencia de `reserve_coupon` crea un cupón y dos reservas de prueba que se borran), y cada `push`.
