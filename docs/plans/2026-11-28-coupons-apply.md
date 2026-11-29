# Cupones: qué hay hecho y cómo ponerlos en marcha (2026-11-28)

Para la dueña y para Xela. Está escrita con lo que hay en el código de la rama `feat/coupons` y con lo que se leyó en la base de datos viva el 2026-11-28 y el 2026-11-29 (lecturas; la única escritura fue aplicar la migración el 2026-11-28 con tu visto bueno; ninguna fila de prueba. Los cupones y la ventana de bienvenida que hay en la base desde el 2026-11-29 son los de la puesta en marcha, no pruebas de esta guía). Diseño: `docs/plans/2026-11-28-coupons-design.md`. Detalle técnico: apartado «Coupons» de `CLAUDE.md`.

**Lo esencial.**

1. El código está hecho y probado con tests. La migración de la base de datos (`insforge/migrations/20261128_coupons.sql`) **se aplicó el 2026-11-28, con tu visto bueno, y se verificó** (los pasos A, B, C y la prueba de D de abajo ya están hechos y dieron lo esperado). El código **no está publicado**: falta fusionar y desplegar.
2. Ya está aplicada (2026-11-28).
3. La dueña vio pantallas del panel el 2026-11-28 y pidió cambios, que están hechos. Lo que ha cambiado después no lo ha visto nadie (apartado 3), y quien programa no ha abierto ningún navegador.
4. Necesitan tu visto bueno, uno a uno: cualquier prueba que escriba filas en la base real y cada `push` (la migración ya está aplicada).

## 1. Qué está hecho

- **Panel (solo administradores).** Menú **Cupones**. Se crea un cupón con código, nombre interno, descuento (un porcentaje del 1 al 99 o un importe fijo en euros), a qué se aplica (todo, servicios enteros o tratamientos concretos), cuántos usos en total, cuántos por clienta (por correo), fechas de inicio y fin, y quién puede usarlo (todo el mundo, solo clientas nuevas, solo suscritas a la newsletter, o un segmento guardado de Campañas). Se enciende y se apaga con un interruptor. **No se pueden borrar**: un cupón usado es historia; se apaga.
- **Paso de pago de la reserva.** La clienta ve tres líneas: Precio, Cupón y Total. Puede escribir un código, quitarlo o cambiarlo. Un enlace `…/reserva?cupon=CODIGO` lo deja puesto.
- **Cobro.** El servidor decide el precio, nunca el navegador. Redsys cobra el precio con el cupón. Si en ese instante el cupón ya no vale (se agotó, se apagó), **no se cobra nada** y la clienta lo ve en el paso, junto al botón de pagar.
- **Volver del banco sin pagar.** Si cancela en el banco (o le rechazan la tarjeta) y vuelve a la web, esa reserva se cancela al momento: su hora y el uso del cupón quedan libres para empezar otra. En el historial de la reserva queda «Pago no completado: la reserva se libera para empezar de nuevo».
- **Ficha de una reserva (panel).** Una línea con el cupón, el precio de lista, el descuento y el total. En su edición, un aviso: si se cambia el tipo de sesión o el lugar, el precio pasa a ser el de la lista, sin el descuento. Una reserva con cupón no se puede pagar con un bono («quítalo antes de pagarla con un bono»).
- **Ventana de bienvenida** (Ajustes → «Ventana de bienvenida», `/dashboard/settings/welcome-window`). Una ventana al entrar en la web, con texto en español e inglés y, si quieres, un cupón enlazado. Se configura en **Ajustes**, no en Cupones: es un ajuste de la web que puede nombrar un cupón.
- **Textos legales.** Términos, apartado 3.5 «Cupones de descuento», y una línea en la Política de privacidad (ver la decisión 7 del apartado 6).

**Reglas, en llano.**

- Un cupón por reserva. No se suma al descuento por pago online: se cobra **el precio más bajo** de los dos (hoy el descuento online es 0 %, comprobado en la base el 2026-11-28, así que ahora no cambia nada).
- Un cupón nunca deja menos de 1 € por pagar: si lo dejara, no se aplica a ese tratamiento.
- No hay cupones del 100 %.
- «Clienta nueva» = ninguna reserva **confirmada o completada** con ese correo. Un borrador abandonado o una reserva cancelada la dejan «nueva». Límite conocido: quien escriba otro correo cuenta como nueva (la reserva pública no comprueba que el correo sea de quien lo escribe).
- Un uso cuenta mientras la reserva no esté cancelada. Se libera si la reserva se cancela, también si vuelve del banco sin pagar (al momento) o si cancela el sistema por no pagar (a los 30 minutos desde el último paso: la reserva hecha o el último intento de pago; el proceso pasa cada 15, así que hasta unos 45).
- Las fechas son inclusivas: un cupón que acaba el día 31 vale todo el 31 (hora de Canarias).
- Si se cancela con reembolso (24 horas o más antes), se devuelve lo pagado, es decir, el precio con descuento, y el uso queda libre.

## 2. Qué verá la dueña

| Dónde                                                                                         | Qué hay                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Menú del panel → **Cupones** (`/dashboard/coupons`)                                           | La lista: interruptor, código, descuento, a qué se aplica, quién (un segmento, por su nombre), usos («3 de 50», «Agotado»), vigencia («Caducado», «Aún no empieza»). Botón **Nuevo cupón**.                                                                                                                                                                   |
| `/dashboard/coupons/new` y `/dashboard/coupons/<id>`                                          | El formulario: cada elección es un desplegable; **Cancelar** y **Guardar** están arriba, en la cabecera (Intro no guarda). Un cupón encendido que hoy no puede funcionar lo dice en ámbar («Activo, caducado», «Activo, aún no empieza», «Activo, sin usos»). En la página de un cupón, debajo, sus usos (quién, la reserva, fecha, descuento) y los totales. |
| Menú del panel → **Ajustes** → tarjeta **Ventana de bienvenida**                              | Su estado de un vistazo (encendida o apagada, en qué idiomas tiene título y botón, el cupón y un aviso si no valdría) y el botón **Configurar**. Carga cuando la tarjeta se acerca a la pantalla.                                                                                                                                                             |
| `/dashboard/settings/welcome-window` (botón **Configurar**)                                   | La ventana de bienvenida: interruptor, cupón enlazado, textos ES/EN con la dirección del botón de cada idioma, segundos de espera, fechas, y una vista previa al lado. **Cancelar** y **Guardar** en la cabecera (Intro no guarda). Miga de pan: Ajustes › Ventana de bienvenida.                                                                             |
| Paso de pago en `/reserva` (y `/booking`)                                                     | Precio, Cupón, Total; «¿Tienes un cupón?», Aplicar, Quitar; avisos («Este cupón no es válido», «Ya tienes un descuento igual o mayor por pagar online, así que el cupón no se aplica»). Si la reserva ya está hecha y no se abrió el pago, «Esta reserva ya está hecha: para cambiarla, empieza una nueva.» y **Empezar de nuevo** en lugar de Atrás.         |
| Cualquier página pública (salvo la reserva, el contacto, la cuenta y las demás de un trámite) | La ventana, cuando esté encendida, tras la espera configurada. Su botón guarda el código y lleva a reservar o a la dirección elegida.                                                                                                                                                                                                                         |
| Ficha de una reserva con cupón                                                                | La línea del cupón junto al pago. En la edición de esa reserva, un aviso de que cambiar el tipo de sesión o el lugar quita el descuento, y al elegir «Estado del pago: Pagada», el «Importe cobrado (€)» ya viene con el precio de esa reserva.                                                                                                               |

El menú **Cupones** solo lo ven las administradoras. El personal y las socias (partners) siguen viendo solo Resumen y Reservas.

## 3. Qué no ha visto ninguna persona

**Quien programa no ha abierto el navegador**: todo se ha comprobado con tests, el compilador y el linter. La dueña vio pantallas del panel el 2026-11-28 y sus peticiones están hechas (commit `82041881`); lo cambiado después (commits `29d5340b`, `954c3ff0` y `0bc14732`) no lo ha visto nadie. Sin ver, como mínimo:

- las tres pantallas de Cupones (lista, nuevo/editar, detalle con usos) y la ventana de bienvenida en Ajustes (su tarjeta y su página, con vista previa), tal como quedaron: los desplegables, los botones de la cabecera, el cuadro de «¿Descartar los cambios?», los avisos en ámbar;
- el paso de pago con y sin cupón, en móvil y en escritorio, en español e inglés, con el aviso «Esta reserva ya está hecha» y **Empezar de nuevo**;
- la vuelta del banco sin pagar (la reserva se libera sola) y lo que ve la clienta al llegar;
- la ventana en la web pública (su aspecto, la espera, que no salga en la reserva ni en el contacto ni con el aviso de cookies sin responder, el foco y el cierre con Escape);
- la línea del cupón en la ficha de una reserva y la edición de esa reserva, con su aviso;
- los textos nuevos de Términos 3.5, de Privacidad y de la Política de cookies en la página (los tests leen el texto, no la página);
- ningún pago de verdad con cupón, ni siquiera en el entorno de pruebas de Redsys.

## 4. Plan de puesta en marcha

Todo desde la carpeta del repositorio. Las consultas de lectura son seguras y se pueden repetir. Las cifras esperadas son las de hoy.

### Quién hace qué

| Paso                                                                    | Quién                                           |
| ----------------------------------------------------------------------- | ----------------------------------------------- |
| Dar el visto bueno a aplicar, a cada prueba que escribe y a cada `push` | **La dueña**                                    |
| Ejecutar los comandos de este apartado                                  | **Xela** (o quien tenga acceso a la terminal)   |
| Cambiar los ficheros del apartado 4.E, probarlos y subirlos             | Quien programa (Claude Code o el desarrollador) |
| Revisar las pantallas del apartado 7                                    | **La dueña**                                    |

### A. Antes de empezar: nadie debe estar escribiendo

La migración toca la tabla de reservas (209 filas hoy; es instantánea una vez tiene sus bloqueos). Si hubiera una transacción larga abierta, la migración esperaría y todo lo demás detrás de ella. Elige un momento tranquilo y comprueba:

```bash
npx -y @insforge/cli@latest db query "SELECT (SELECT count(*) FROM pg_locks WHERE locktype = 'virtualxid' AND pid <> pg_backend_pid()) AS other_open_transactions, (SELECT count(*) FROM pg_locks WHERE relation = 'public.bookings'::regclass) AS locks_on_bookings, (SELECT count(*) FROM pg_locks WHERE NOT granted) AS waiting_locks, (SELECT count(*) FROM pg_prepared_xacts) AS prepared_xacts, current_setting('statement_timeout') AS statement_timeout;"
```

Esperado: `other_open_transactions` 0 y `locks_on_bookings` 0 (es lo que salió hoy; `waiting_locks` y `prepared_xacts` también 0 y `statement_timeout` 30s). Si no, espera a que acabe lo que haya y repite. (La consulta antigua con `pg_stat_activity` no sirve: la herramienta no puede ver las transacciones de otras sesiones y siempre contesta «No rows returned».) Si hubiera una transacción larga abierta, la migración esperaría hasta 30 segundos (el límite del servidor), las reservas de la web esperarían detrás, y al final falla entera sin aplicar nada: se repite en otro momento. Mira también que no haya una copia de seguridad en marcha: aparecería como bloqueos sobre `bookings`.

También comprueba que no está ya aplicada:

```bash
npx -y @insforge/cli@latest db query "SELECT c.relname, c.relrowsecurity FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relname IN ('coupons', 'coupon_redemptions');"
```

Esperado antes de aplicar: `No rows returned.`

### B. Aplicar la migración (necesitaba el visto bueno de la dueña: **hecho el 2026-11-28**)

```bash
git status                      # limpio, en la rama feat/coupons (o en la que vaya a salir)
npx -y @insforge/cli@latest db query "$(grep -v '^--' insforge/migrations/20261128_coupons.sql | grep -v -E '^(BEGIN|COMMIT);$')"
```

- El comando quita los comentarios y el `BEGIN`/`COMMIT` (la herramienta no los admite) y manda el resto como **un solo texto**, que se ejecuta como una sola transacción: o entra todo o no entra nada.
- Un texto que empezara por un comentario no aplicaría nada y **parecería** que todo ha ido bien. Por eso el filtro, y por eso el paso C es obligatorio.
- Se puede repetir sin romper nada (crea lo que falta y reemplaza las funciones).
- Si la herramienta da un error, no hay nada a medias: repite el paso A para comprobarlo.

### C. Comprobar que ha entrado todo (solo lecturas)

Cada consulta, con lo que debe salir:

```bash
# 1. RLS activada en las dos tablas
npx -y @insforge/cli@latest db query "SELECT c.relname, c.relrowsecurity FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relname IN ('coupons', 'coupon_redemptions') ORDER BY 1;"
# Esperado: dos filas, relrowsecurity = true en las dos

# 2. Sin políticas
npx -y @insforge/cli@latest db query "SELECT tablename, policyname FROM pg_policies WHERE schemaname = 'public' AND tablename IN ('coupons', 'coupon_redemptions');"
# Esperado: No rows returned.

# 3. Permisos de las tablas
npx -y @insforge/cli@latest db query "SELECT t.tbl, r.rolname, has_table_privilege(r.rolname, t.tbl, 'SELECT') AS can_select, has_table_privilege(r.rolname, t.tbl, 'INSERT') AS can_insert, has_table_privilege(r.rolname, t.tbl, 'UPDATE') AS can_update, has_table_privilege(r.rolname, t.tbl, 'DELETE') AS can_delete FROM (VALUES ('public.coupons'), ('public.coupon_redemptions')) AS t(tbl) CROSS JOIN (VALUES ('anon'), ('authenticated'), ('project_admin')) AS r(rolname) ORDER BY 1, 2;"
# Esperado: seis filas. anon y authenticated: can_select true (la RLS sin políticas no deja ver filas),
# can_insert, can_update y can_delete FALSE. project_admin: las cuatro true.

# 4. Quién puede ejecutar las funciones
npx -y @insforge/cli@latest db query "SELECT p.proname, r.rolname, has_function_privilege(r.rolname, p.oid, 'EXECUTE') AS can_execute FROM pg_proc p CROSS JOIN (VALUES ('anon'), ('authenticated'), ('project_admin')) AS r(rolname) WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('reserve_coupon', 'release_coupon_use') ORDER BY 1, 2;"
# Esperado: seis filas; para cada función: anon false, authenticated false, project_admin true

# 5. Cómo están declaradas
npx -y @insforge/cli@latest db query "SELECT proname, prosecdef, provolatile, proacl FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('reserve_coupon', 'release_coupon_use') ORDER BY 1;"
# Esperado: prosecdef f, provolatile v, proacl {project_admin=X/project_admin} en las dos

# 6. La columna nueva de reservas
npx -y @insforge/cli@latest db query "SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'bookings' AND column_name = 'coupon_id';"
# Esperado: coupon_id | uuid | YES

# 7. Que un cupón enlazado a una reserva no se pueda borrar (RESTRICT)
npx -y @insforge/cli@latest db query "SELECT conname, confdeltype FROM pg_constraint WHERE conrelid = 'public.bookings'::regclass AND conname = 'bookings_coupon_id_fkey';"
# Esperado: una fila, confdeltype = r

# 8. Los índices
npx -y @insforge/cli@latest db query "SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename IN ('coupons', 'coupon_redemptions', 'bookings') AND indexname LIKE '%coupon%' ORDER BY 1;"
# Esperado: seis: bookings_coupon_id_idx, coupon_redemptions_booking_id_key, coupon_redemptions_coupon_email_idx,
# coupon_redemptions_pkey, coupons_code_key, coupons_pkey
```

```bash
# 9. Claves ajenas y restricciones
npx -y @insforge/cli@latest db query "SELECT conrelid::regclass AS tabla, conname, contype, confdeltype FROM pg_constraint WHERE conrelid IN ('public.coupons'::regclass, 'public.coupon_redemptions'::regclass) OR conname = 'bookings_coupon_id_fkey' ORDER BY 1, 2;"
# Esperado (claves ajenas, contype f): bookings_coupon_id_fkey r; coupons_created_by_fkey n;
# coupon_redemptions_booking_id_fkey c; coupon_redemptions_contact_id_fkey n; coupon_redemptions_coupon_id_fkey r. Además dos restricciones de comprobación
# en coupon_redemptions (_amounts_check, _email_check), diez en coupons (code, dates, discount, discount_type,
# eligibility, max_per_client, max_redemptions, name, service_ids, tier_ids), las dos _pkey, coupons_code_key y
# coupon_redemptions_booking_id_key.

# 10. Que las funciones fijan su ruta de búsqueda
npx -y @insforge/cli@latest db query "SELECT proname, proconfig FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('reserve_coupon', 'release_coupon_use') ORDER BY 1;"
# Esperado: {"search_path=public, pg_catalog"} en las dos
```

**Las funciones son las del fichero.** El código de las dos funciones no se puede leer en el repositorio de la base, solo en la base. Se compara por huella (la misma operación en los dos lados; se probó hoy con un texto de ejemplo y las dos huellas coinciden):

```bash
# En la base:
npx -y @insforge/cli@latest db query "SELECT proname, md5(btrim(regexp_replace(prosrc, '\s+', ' ', 'g'))) AS huella FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('reserve_coupon', 'release_coupon_use') ORDER BY 1;"

# En el fichero (hay que ejecutarlo con bun):
bun -e 'import { createHash } from "node:crypto"; import { readFileSync } from "node:fs"; const sql = readFileSync("insforge/migrations/20261128_coupons.sql", "utf8"); for (const m of sql.matchAll(/CREATE OR REPLACE FUNCTION (\w+)\([\s\S]*?AS \$\$([\s\S]*?)\$\$;/g)) console.log(m[1], createHash("md5").update(m[2].replace(/\s+/g, " ").trim()).digest("hex"));'
```

Esperado: las mismas dos huellas en los dos lados. Con el fichero de hoy son `release_coupon_use` → `9f8e47cb6aeae95363e46b0fa68a4ef7` y `reserve_coupon` → `783073258d08ff81eec4091025dd965d` (si el fichero se toca antes de aplicar, cambian: vale la comparación, no la cifra; `reserve_coupon` cambió el 2026-11-28 al añadirle la respuesta `changed`, que se da cuando la reserva ya no lleva el cupón que se reserva). Tras aplicar, el 2026-11-28, las huellas de la base fueron esas mismas, y otra vez el 2026-11-29. Si no coinciden, **no sigas**: es lo que `app/actions/session-types.test.ts` pide comprobar antes de que algo llame a las funciones.

### D. Si el servidor no las ve (caché del esquema)

Prueba por el mismo camino que usa la web (el SDK con la clave de servicio, que lee `.env.local`), no por el comando SQL: el SQL directo no pasa por la caché del servidor y daría bien aunque la web fallara. No imprime ninguna clave.

```bash
bun -e '
import { createClient } from "@insforge/sdk";
const db = createClient({ baseUrl: process.env.NEXT_PUBLIC_INSFORGE_URL, anonKey: process.env.INSFORGE_SERVICE_KEY, isServerMode: true }).database;
const a = await db.from("coupons").select("id").limit(1);
console.log("lectura de coupons ->", JSON.stringify({ data: a.data, error: a.error ? { code: a.error.code, message: a.error.message } : null }));
const b = await db.rpc("reserve_coupon", { p_coupon_id: "00000000-0000-0000-0000-000000000001", p_booking_id: "00000000-0000-0000-0000-000000000002", p_email: "humo@example.invalid", p_list_cents: 1000, p_discount_cents: 100, p_final_cents: 900 });
console.log("reserve_coupon ->", JSON.stringify({ data: b.data, error: b.error ? { code: b.error.code, message: b.error.message } : null }));
const c = await db.from("coupon_redemptions").select("coupon_id, bookings(status)").limit(1);
console.log("relación con reservas ->", JSON.stringify({ data: c.data, error: c.error ? { code: c.error.code, message: c.error.message } : null }));
'
```

- Las dos primeras llamadas se ejecutaron el 2026-11-28 antes de aplicar (contestaron `42P01` y `PGRST202`: la tabla y la función no existían); tras aplicar se repitió la prueba y contestó `{"data":[],"error":null}`, `{"data":"not_found","error":null}` y `{"data":[],"error":null}` para la relación con reservas.
- Después de aplicar deben contestar `{"data":[],"error":null}`, `{"data":"not_found","error":null}` y `{"data":[],"error":null}` otra vez para la relación con reservas (si contesta `PGRST200` o `PGRST201`, el servidor no encuentra o ve ambigua la relación y **todas** las lecturas de cupones fallarían: no se publica). La segunda no escribe nada: la función busca un cupón que no existe y responde antes de tocar ninguna reserva.
- Si tras salir bien los puntos 1 a 8 de C la llamada sigue contestando `PGRST202` («in the schema cache»), el servidor aún no ha visto la función nueva: recarga su caché y repite.

```bash
npx -y @insforge/cli@latest db query "NOTIFY pgrst, 'reload schema'"
```

Normalmente no hace falta: Insforge tiene un disparador que recarga el esquema solo, al terminar cada cambio de estructura (`insforge_sync_postgrest_schemas`). Un `PGRST202` justo después de aplicar suele ser solo el instante que tarda el servidor en recargar: espera unos segundos y repite. No se ha podido comprobar que Insforge acepte el comando de arriba por esta herramienta; si no lo acepta, esperar es suficiente. Hasta que el `rpc` conteste `not_found`, **no se publica el código**: sin la función visible, ningún cobro con cupón podría abrirse.

### E. Cambios en el repositorio tras aplicar (quien programa; un solo commit)

**Hecho.** Los puntos 1 a 4 de abajo, el 2026-11-28 (commit `7c706874` y el siguiente de documentación); el 5, el 2026-11-29: los comentarios del código y de los tests que hablaban de la migración como pendiente dicen ya que está aplicada.

Para que el repositorio diga la verdad y los tests sigan en verde:

1. `insforge/migrations/20261128_coupons.sql`, **línea 1**. Hoy:
   `-- NOT APPLIED to the live database. Apply by hand after review (see CLAUDE.md), then change this line to say when it was.`
   Ponerla así (con la fecha real): `-- APPLIED to the live database on 2026-MM-DD, and verified (see "Verify afterwards" below). (Was: NOT APPLIED.)`
2. `app/lib/coupons/migration.test.ts`, el test «it says it is not applied» (líneas 58 a 65 aprox., con su comentario encima). Cambiar su nombre a «it says when it was applied» y sus dos comprobaciones por: `expect(raw.split("\n")[0]).toStartWith("-- APPLIED to the live database on 20")` y la igualdad con la línea exacta nueva. Es la única comprobación de la primera línea que hay en los tests de cupones.
3. `app/actions/session-types.test.ts`, lista `READ_FUNCTIONS`: las dos notas «NOT READ IN `pg_proc` YET» (las de `release_coupon_use` y `reserve_coupon`) pasan a decir «Read in `pg_proc` on 2026-MM-DD: the md5 of the whitespace-normalised `prosrc` equals the migration file's», con la fecha y las dos huellas del punto C.
4. `CLAUDE.md`: en «Coupons», «State, 2026-11-28» pasa a «Applied to the live database on 2026-MM-DD»; en «Database», el punto «Written and NOT applied (2026-11-28): `20261128_coupons`» pasa a la lista «Applied to the live database and verified».
5. Opcional: `grep -rn "not applied" app` encuentra comentarios que hablan de la migración como pendiente (por ejemplo en `app/api/promo-modal/route.ts`); se reescriben en el mismo commit. Ninguno es un test.

Después: `bunx prettier --write` de esos ficheros, `bun run lint`, `bun test` y `bun run build` (el diseño pide también el build en un worktree limpio).

### F. Publicar (necesita el visto bueno de la dueña)

Con la migración aplicada y verificada y el commit del paso E hecho: fusionar la rama y desplegar por el camino habitual. Si se publicara el código **antes** de aplicar la migración, los pagos seguirían funcionando como siempre (está pensado así y con test), pero el paso de pago mostraría «¿Tienes un cupón?» y todos los códigos contestarían «No hemos podido comprobarlo ahora», y las pantallas de **Cupones** darían error.

Después de publicar, sin escribir nada: abre `/dashboard/coupons` (debe mostrar los cupones que ya hay en la base: el 2026-11-29, `BIENVENIDA10`, `NEWSLETTER10` y `VUELVE10`, sin usos) y sigue el apartado 7. La ventana de bienvenida guardada el 2026-11-29 está **encendida**, anuncia `BIENVENIDA10` y sus fechas (las mismas que las del cupón) van del 2026-11-30 al 2027-01-31 (leído el 2026-11-29): con el código publicado, sale en la web desde el día 30.

### G. Pruebas que escriben filas en la base real (cada una necesita el visto bueno de la dueña)

Solo hay **una base de datos**: no existe una copia de pruebas. Cualquier fila de prueba está en la base buena y hay que borrarla.

**G1. Dos reservas a la vez por el último uso de un cupón** (lo que ningún test local puede enseñar). Sin tocar la web: se crean filas de prueba con un marcador obvio (`zz-test`), se prueba y se borran.

Antes, anota los números de partida:

```bash
npx -y @insforge/cli@latest db query "SELECT (SELECT count(*) FROM bookings) AS reservas, (SELECT count(*) FROM coupons) AS cupones, (SELECT count(*) FROM coupon_redemptions) AS usos;"
```

El 2026-11-29: 209 reservas, 3 cupones (los de la puesta en marcha: `BIENVENIDA10`, `NEWSLETTER10` y `VUELVE10`) y 0 usos.

Crear un cupón de **un solo uso** y dos reservas de prueba en estado `pending` con **correos distintos** (si no, el límite por clienta daría `client_limit` y no probaría el último uso). Las dos **llevan el cupón puesto** (`coupon_id`), como las deja el paso de pago: `reserve_coupon` contesta `changed` a una reserva que no lleva el cupón que se le pide reservar, así que sin esto no probaría nada. Sin profesional asignado, así que no pueden chocar con las horas de nadie:

```bash
npx -y @insforge/cli@latest db query "INSERT INTO coupons (code, name, discount_type, discount_value, max_redemptions, max_per_client, active, ends_at) VALUES ('ZZTEST-CARRERA', 'PRUEBA de concurrencia (borrar)', 'percent', 10, 1, 1, true, now() + interval '2 hours'); INSERT INTO bookings (id, service_id, service_title, duration, first_name, last_name, email, status, payment_status, payment_mode, price_eur, created_by_role, coupon_id) VALUES ('00000000-0000-4000-8000-0000000000a1', 'zz-test', 'PRUEBA', '60', 'Prueba', 'Uno', 'zz-test-1@example.invalid', 'pending', 'pending', 'full', 50, 'admin', (SELECT id FROM coupons WHERE code = 'ZZTEST-CARRERA')), ('00000000-0000-4000-8000-0000000000a2', 'zz-test', 'PRUEBA', '60', 'Prueba', 'Dos', 'zz-test-2@example.invalid', 'pending', 'pending', 'full', 50, 'admin', (SELECT id FROM coupons WHERE code = 'ZZTEST-CARRERA'));"
```

Esta consulta **no se ha ejecutado** (escribe). Se comprobó solo que las columnas existen, que no hay disparadores en `bookings` y que no hay más obligatorias de las que lleva. Las dos reservas llevan `created_by_role = 'admin'` a propósito: el proceso que cancela las impagadas solo toca las de clienta o anónimas, así que no las cancela ni escribe su historial.

La carrera, **con dos terminales a la vez**. Es una idea **sin probar**: el comando A coge el uso y **mantiene el bloqueo 8 segundos** (una sola consulta es una sola transacción, y el bloqueo dura hasta que acaba); el B arranca justo después y debe quedarse esperando.

Terminal A:

```bash
time npx -y @insforge/cli@latest db query "SELECT reserve_coupon((SELECT id FROM coupons WHERE code = 'ZZTEST-CARRERA'), '00000000-0000-4000-8000-0000000000a1'::uuid, 'zz-test-1@example.invalid', 5000, 500, 4500) AS respuesta, pg_sleep(8) AS espera;"
```

Terminal B (lanzarlo **en cuanto** A haya empezado, en menos de 3 segundos):

```bash
time npx -y @insforge/cli@latest db query "SELECT reserve_coupon((SELECT id FROM coupons WHERE code = 'ZZTEST-CARRERA'), '00000000-0000-4000-8000-0000000000a2'::uuid, 'zz-test-2@example.invalid', 5000, 500, 4500) AS respuesta;"
```

Esperado: A contesta `ok` (tarda unos 8 s); B tarda unos 5–8 s (esperó al bloqueo) y contesta `exhausted`. Si B contesta casi al instante, el bloqueo no se probó (A no había empezado): repite con B más pronto. Si B contesta `ok`, **el límite de usos falla: no se publica**.

Comprobar y probar la liberación (que **no** borra el uso de una reserva que lleva cupón, y sí el de una que ya no lo lleva):

```bash
npx -y @insforge/cli@latest db query "SELECT r.booking_id, r.final_cents FROM coupon_redemptions r JOIN coupons c ON c.id = r.coupon_id WHERE c.code = 'ZZTEST-CARRERA';"
# Esperado: una sola fila, la de ...0a1

npx -y @insforge/cli@latest db query "SELECT release_coupon_use('00000000-0000-4000-8000-0000000000a1'::uuid);"
# Esperado: «No rows returned» o una fila vacía (la función no devuelve nada)

npx -y @insforge/cli@latest db query "SELECT count(*) AS usos FROM coupon_redemptions r JOIN coupons c ON c.id = r.coupon_id WHERE c.code = 'ZZTEST-CARRERA';"
# Esperado: 1 (la reserva de prueba LLEVA el cupón, así que su uso está vivo y la liberación lo respeta).

npx -y @insforge/cli@latest db query "UPDATE bookings SET coupon_id = NULL WHERE id = '00000000-0000-4000-8000-0000000000a1';"
# Es lo que hace «Quitar» en el paso de pago: solo cambia la columna, el uso sigue ahí.

npx -y @insforge/cli@latest db query "SELECT release_coupon_use('00000000-0000-4000-8000-0000000000a1'::uuid);"

npx -y @insforge/cli@latest db query "SELECT count(*) AS usos FROM coupon_redemptions r JOIN coupons c ON c.id = r.coupon_id WHERE c.code = 'ZZTEST-CARRERA';"
# Esperado: 0 (ya no lleva cupón, así que su uso se libera).
# Invocaciones distintas a propósito: la herramienta no imprime nada cuando una sola cadena lleva varias sentencias.
```

Y la respuesta `changed`: una reserva que ya no lleva el cupón que se le pide reservar no escribe nada (es lo que impide que una pestaña vieja pise el uso que otra acaba de tomar):

```bash
npx -y @insforge/cli@latest db query "SELECT reserve_coupon((SELECT id FROM coupons WHERE code = 'ZZTEST-CARRERA'), '00000000-0000-4000-8000-0000000000a1'::uuid, 'zz-test-1@example.invalid', 5000, 500, 4500) AS respuesta;"
# Esperado: changed (la reserva ...0a1 ya no lleva cupón desde el paso anterior) y ninguna fila nueva en coupon_redemptions
```

**Limpieza, siempre** (primero las reservas, que se llevan sus usos; después el cupón, porque las dos claves hacia el cupón son RESTRICT):

```bash
npx -y @insforge/cli@latest db query "DELETE FROM bookings WHERE id IN ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a2'); DELETE FROM coupons WHERE code = 'ZZTEST-CARRERA';"
npx -y @insforge/cli@latest db query "SELECT (SELECT count(*) FROM bookings) AS reservas, (SELECT count(*) FROM coupons) AS cupones, (SELECT count(*) FROM coupon_redemptions) AS usos, (SELECT count(*) FROM bookings WHERE service_id = 'zz-test') AS restos;"
# Esperado: los números de partida y restos = 0
```

Estas reservas no pasan por la aplicación, así que no escriben historial (`booking_events`), correos ni calendarios.

**G2. Un pago de punta a punta con cupón, en el entorno de pruebas de Redsys.** El código tiene un modo de pruebas (`REDSYS_ENVIRONMENT=test`; en `env.example` está el comercio público de pruebas). **No se ha podido comprobar** con qué valor corre Vercel en producción ni en una vista previa: míralo antes. **Con el valor `live` esta prueba cobra dinero de verdad: no la hagas.** Con `test`:

1. La dueña crea un cupón de prueba (por ejemplo 10 %, un solo uso por clienta) desde el panel.
2. Con un correo tuyo, reserva un tratamiento en la web, escribe el cupón en el paso de pago y paga con la tarjeta de pruebas de Redsys (los datos están en su documentación pública; no se han comprobado aquí).
3. Comprueba: la web te lleva a la confirmación; el importe en el banco de pruebas es el rebajado; en el panel, la ficha de la reserva tiene la línea del cupón y la reserva sale pagada; la lista de cupones cuenta 1 uso; el historial de la reserva dice «cupón CODIGO −X €».
4. Cancela esa reserva (por el enlace del correo o desde el panel, con más de 24 horas de antelación): debe aparecer «Reembolso pendiente» por el importe **rebajado**, y el uso del cupón queda libre (la lista vuelve a 0 usos).
5. Limpieza: apaga el cupón; la reserva de prueba la marca el personal como cancelada y reembolsada («Marcar como reembolsado»); en Redsys de pruebas no hay dinero que devolver. Los correos de la prueba (cliente y copia oculta a administración) salen de verdad.

### H. Revisar pagos de más (solo lecturas)

Una clienta puede pagar una página del banco abierta antes de que un cupón, un descuento o un cambio de precio bajara el precio de la reserva. El sistema lo detecta solo: deja en el historial «Pago de 70,00 € sobre un precio de 63,00 €: sobran 7,00 €», pone «Reembolso pendiente: 7,00 € (pagó de más)» en la ficha y avisa por correo a administración. La reserva sigue pagada y confirmada; solo hay que devolver lo que sobra. Pero si ese registro falla (los casos están en `CLAUDE.md`, «Money after a coupon»: W1 y W1b), la reserva queda pagada de más **sin ningún aviso**. Esta revisión lo encuentra. Es solo lectura; hazla después de publicar (F) y de vez en cuando mientras haya cupones.

```bash
# 1. Todas las reservas pagadas por más de su precio (con_aviso = el sistema lo registró)
npx -y @insforge/cli@latest db query "SELECT b.id, b.date, b.status, b.payment_mode, b.price_eur, b.amount_paid_eur, (b.amount_paid_eur - b.price_eur) AS sobra, b.stripe_session_id, EXISTS (SELECT 1 FROM booking_events e WHERE e.booking_id = b.id AND e.channel = 'payment' AND e.event = 'overpaid') AS con_aviso FROM bookings b WHERE b.payment_status = 'paid' AND b.price_eur > 0 AND b.amount_paid_eur > b.price_eur ORDER BY b.date DESC;"
# Esperado ahora: No rows returned.

# 2. Las mismas, solo las que NO tienen la entrada «payment/overpaid»
npx -y @insforge/cli@latest db query "SELECT b.id, b.date, b.status, b.payment_mode, b.price_eur, b.amount_paid_eur, (b.amount_paid_eur - b.price_eur) AS sobra, b.stripe_session_id FROM bookings b WHERE b.payment_status = 'paid' AND b.price_eur > 0 AND b.amount_paid_eur > b.price_eur AND NOT EXISTS (SELECT 1 FROM booking_events e WHERE e.booking_id = b.id AND e.channel = 'payment' AND e.event = 'overpaid') ORDER BY b.date DESC;"
# Esperado ahora: No rows returned.
```

**Comprobado el 2026-11-28, antes de aplicar la migración** (solo `SELECT`, con la herramienta; sin cupones todavía no puede haber pagos de más por esta vía): las dos consultas dieron `Query executed successfully. No rows returned.` Para que ese «ninguna» no sea un vacío: `SELECT count(*) AS pagadas, count(*) FILTER (WHERE amount_paid_eur = price_eur) AS exactas, count(*) FILTER (WHERE amount_paid_eur < price_eur) AS menos, count(*) FILTER (WHERE amount_paid_eur > price_eur) AS mas FROM bookings WHERE payment_status = 'paid' AND price_eur > 0;` dio una fila: `pagadas 4 · exactas 3 · menos 1 · mas 0`. Repetido el 2026-11-29, ya aplicada: lo mismo.

**Qué hacer con cada fila** (`sobra` es lo que hay que devolver, y `stripe_session_id` el pedido de Redsys; **nunca se devuelve el pago entero**, la reserva sigue siendo suya):

- **`con_aviso = true`** (sale en la consulta 1, no en la 2): ya está en la ficha como «Reembolso pendiente … (pagó de más)». Devuelve `sobra` en el portal de Redsys, con ese pedido (devolución parcial), y pulsa «Marcar como reembolsado» en la ficha (solo administración). El importe de la reserva baja al precio y la fila deja de salir.
- **`con_aviso = false`** (sale también en la consulta 2): el sistema no llegó a registrarlo. La ficha solo enseña el aviso amarillo de «figura pagada … no consta el cobro de Redsys» y «Marcar como reembolsado» no está disponible. Mira el pedido en el portal de Redsys: si se cobró más que el precio, devuelve la diferencia (parcial, con ese pedido) y baja el importe pagado al precio en la pantalla de edición de la reserva; la fila deja de salir. Si el cobro coincide con el precio, el dato de la reserva es el equivocado: corrígelo en la misma pantalla.
- **Una reserva de mostrador, de un bono o antigua** (no pagada por la web: `stripe_session_id` vacío o `payment_mode` distinto de `full`): `sobra` puede ser legítimo (redondeo, propina). Se decide con la dueña y, si no procede, se corrige en la pantalla de edición. No es un reembolso de Redsys.
- Un correo de administración «Reembolso pendiente (pagó de más)» cuya ficha **no** muestra ese reembolso es el caso W1 de `CLAUDE.md` (aparece en la consulta 2): el botón del correo no sirve, se hace como en `con_aviso = false`. Una ficha con el reembolso pendiente de la que administración **no** recibió correo es el caso W2: se trata como `con_aviso = true`.

## 5. Orden y marcha atrás

**Orden:** A (comprobar) → B (aplicar) → C (verificar) → D (si hace falta) → E (commit con los cambios) → F (publicar) → G (pruebas con filas, con el visto bueno) → anunciar. H (revisar pagos de más) es solo lectura: se repite de vez en cuando.

**Marcha atrás.**

- **Quitar el código publicado** (volver al despliegue anterior): el código viejo no conoce las tablas nuevas y la columna `bookings.coupon_id` admite nulos, así que volver atrás es seguro mientras no se haya usado ningún cupón. Después, el cobro antiguo cobra el precio completo a una reserva pendiente que lleva un cupón (un uso ya reservado sigue contando hasta que esa reserva se cancele), y una deuda por pago de más (`refund_owed`, motivo `overpaid`) en una reserva que sigue pagada deja de verse en la ficha y de poder marcarse como devuelta: tras volver atrás, haz el paso H. Los cupones y sus usos se quedan en la base.
- **Deshacer la migración**: solo **después** de retirar el código nuevo (con el código puesto, el cobro y el formulario darían error). Antes, exporta si importan, con `--json` (la tabla que imprime la herramienta no es una copia): `SELECT * FROM coupon_redemptions;`, `SELECT * FROM coupons;` y `SELECT id, coupon_id FROM bookings WHERE coupon_id IS NOT NULL;`. El bloque de marcha atrás está al final de `20261128_coupons.sql` (son comentarios: el filtro de la puesta en marcha no lo ejecuta; para lanzarlo, copia las seis sentencias en una sola cadena y envíala con el mismo comando de `db query`) (se borran, por este orden, la función `release_coupon_use`, la función `reserve_coupon`, el índice, la columna `bookings.coupon_id`, la tabla `coupon_redemptions` y la tabla `coupons`). Quitar la columna olvida qué cupón tenía cada reserva; los precios ya cobrados (`price_eur`) se quedan como están.
- **Si la aplicación falla**: es una sola transacción; no queda nada a medias. Repite A para comprobarlo.
- Los pagos ya hechos con cupón no se tocan: el precio cobrado está en la reserva.

## 6. Decisiones para la dueña

Salen de la revisión del código. Ninguna impide publicar; cada una dice qué pasa si no se decide.

1. **Quien abandona en el banco y vuelve a reservar enseguida.** Resuelto en parte el 2026-11-29: si vuelve del banco por su enlace de «cancelar» (`?payment=cancel&bookingId=`, también cuando le rechazan la tarjeta), la web cancela al momento esa reserva sin pagar, y su hora y el uso del cupón quedan libres; lo mismo hace **Empezar de nuevo** en el paso de pago. Queda un caso: quien cierra la pestaña del banco sin volver a la web deja la reserva pendiente hasta que caduca (30 minutos desde el último paso, y el proceso pasa cada 15, así que hasta unos 45), y si en ese tiempo empieza una reserva **nueva** con el mismo correo, un cupón de «un uso por clienta» le sale «No está disponible para esta reserva». Opciones: (a) al empezar una reserva nueva con el mismo correo, cancelar la anterior sin pagar; (b) aceptarlo: se arregla solo en menos de una hora. Si no se decide, queda (b). El código ya lo deja escrito como decisión de producto.
2. **Tablas abiertas a la clave pública.** Se comprobaron el 2026-11-28 con consultas de lectura en la base viva (`pg_class.relrowsecurity` y `has_table_privilege`):
   - `app_settings` **no está abierta**: tiene la seguridad por filas activada y ninguna política, así que la clave pública no lee ni escribe nada (aquí se guardarán la ventana promocional y el descuento online). Le faltan solo los permisos de escritura retirados (`INSERT/UPDATE/DELETE` a `anon` y `authenticated`), que es una segunda cerradura.
   - Cinco tablas antiguas **sí están abiertas**: sin seguridad por filas y con lectura **y escritura** para la clave pública, que va en el navegador de cada visitante: `account_locks` (0 filas; guarda el `unlock_token` que desbloquea cuentas), `auth_events` (81 filas con correos, IP y navegador de los intentos de entrada), `booking_calendar_mirrors` (61 filas), `membership_plans` (3 filas) y `memberships` (0 filas).
   - Las tres primeras solo las usa el servidor (según el análisis del 2026-11-17 en `docs/plans/2026-11-17-whatsapp-findings.md`, apartado v, que sigue siendo cierto): se pueden cerrar sin romper nada. `memberships` y `membership_plans` **sí las usa el navegador** (las páginas Suscripciones y Transacciones del panel, y la ventana de planes de Ajustes); cerrarlas exige antes pasar esas páginas al servidor.
   - Propongo **una migración aparte, no escrita ni aplicada**: en las tres de solo servidor, `ENABLE ROW LEVEL SECURITY` y `REVOKE INSERT, UPDATE, DELETE … FROM anon, authenticated`; en `app_settings`, solo el `REVOKE`; las otras dos, después de mover sus páginas. Verificar cada una con las mismas consultas del apartado C antes y después. Es independiente de los cupones.
3. **La edición de una reserva cuyo tratamiento se ha apagado.** La pantalla de edición solo carga los tratamientos **activos** (`use-booking-edit-data.ts`). Si el tratamiento de la reserva se apagó después en Ajustes, la pantalla no lo encuentra y no lo deja seleccionado. Se ha leído en el código; no se ha abierto la pantalla ni se ha seguido qué pasa al guardar (la revisión dijo que borra tratamiento y precio: sin verificar). No lo causan los cupones, pero se encontró al tocar esa pantalla. Decisión: arreglarlo (cargar siempre el tratamiento propio de la reserva) o dejarlo.
4. **Reservas de personal que no caducan.** La caducidad de impagadas solo cancela las reservas hechas por una clienta o anónimas, y el formulario público solo escribe esas dos (aunque quien reserve sea una administradora con sesión, queda como «clienta»); las del mostrador nacen confirmadas y no pasan por el pago. **No he encontrado ningún camino** por el que un cupón quede en una reserva que no caduque. Lo dejo anotado por si aparece uno; no hace falta decidir nada.
5. **Si se edita una reserva con cupón a otro tratamiento.** La edición del panel no toca el cupón ni su uso (lo fija un test): la reserva sigue con el cupón y el uso sigue contando, aunque el cupón no valiera para el tratamiento nuevo; la línea del cupón muestra la foto del momento del pago. Decisión: dejarlo (decide el personal en el mostrador) o avisar/quitar el cupón al cambiar de tratamiento.
6. **La regla de las 24 horas y los cupones.** Hoy: con cancelación de 24 horas o más se devuelve lo pagado (con descuento) y el uso del cupón queda libre; **cancelada dentro de las 24 horas (sin reembolso) también queda libre el uso**, así que la clienta podría volver a usar el cupón. En un bono de sesiones, en cambio, la sesión se **pierde**. Una sesión a la que no se asiste mantiene el uso salvo que el personal cancele la reserva. Decisión: ¿una cancelación tardía debe conservar el uso del cupón, como el bono? Si no se decide, queda como está, y los Términos 3.5 ya lo dicen así (cualquier cancelación libera el uso; con reembolso, se devuelve lo pagado).
7. **Textos legales: revisión de una abogada.** El apartado 3.5 de los Términos y la línea de la Política de privacidad (en «Cómo utilizamos sus datos») están escritos con la regla tal como la hace el código. La línea de privacidad lleva una marca «DRAFT, pending legal review», como la de WhatsApp, y no añade base jurídica nueva: se apoya en la de «ejecución de un contrato» del apartado 3. Que la confirme quien revise la política.
8. **Otras tres cosas que conviene saber** (no son decisiones nuevas, pero cambian lo que se explica a la clienta):
   - La ventana promocional **difiere del diseño**: su botón guarda el código y lleva directamente a reservar, con `?cupon=CODIGO` en la dirección, o a la dirección que se haya puesto para ese idioma (con el código guardado igualmente); no deja un aviso breve con un enlace, como decía el diseño.
   - La ventana no comprueba **a quién** va dirigido el cupón: lo anuncia aunque sea «solo clientas nuevas»; se comprueba en el paso de pago. El texto de la ventana debe decir la condición.
   - Hoy el cupón y el descuento online no se suman: se cobra el más bajo. Si algún día el descuento online sube, un cupón de igual o menor valor deja de tener efecto y la clienta ve «Ya tienes un descuento igual o mayor por pagar online, así que el cupón no se aplica».
9. **Pago de más.** El cobro con cupón escribe en la reserva el precio final. Si llega el pago de un pedido abierto **antes** de aplicar el cupón (un precio más alto que el de la reserva ahora, por ejemplo desde otra pestaña), el webhook ya lo detecta (comprobado en pruebas, no con un pago real): la reserva sigue pagada y confirmada, **solo se anota como pendiente de devolver lo que sobra** («Reembolso pendiente: 7,00 € (pagó de más)»), la oficina recibe un correo con el número de pedido, y un administrador lo marca como devuelto desde la ficha de la reserva tras devolverlo en el portal de Redsys. Decisiones tuyas: si se avisa también a la clienta del exceso (hoy solo a la oficina) y si alguna vez debe absorberse un exceso pequeño en lugar de devolverlo (hoy nunca).

10. **Casos raros del pago de más** (el webhook ya anota el exceso; estos tres no se han tocado y son decisiones tuyas):

- **Un precio que sube.** Ella abre la página del banco con cupón (63 €), quita el cupón, otro intento reescribe el precio a 70 € y paga la página vieja: queda pagada con 7 € de menos sin aviso (o, si el pago se lee tras reescribir el precio, queda «pendiente 7,00 €» y el correo de confirmación enseña un saldo de un precio que no vio). Opción: respetar lo que la página mostró (no cobrar la diferencia) o cobrar la diferencia a mano.
- **Una hora perdida y reservada de nuevo.** Si el pago llega a una hora que otra persona ya tenía (se debe devolver todo) y luego ella reserva otra vez, el aviso de «reembolso pendiente» se retira, y un exceso sobre el precio que hubiera quedado se queda sin avisar.
- **Otros:** la clienta no recibe aviso del exceso (solo la oficina); no hay forma de «descartar» un exceso (dejarlo como saldo a favor): la única salida es registrar el reembolso; un precio puesto a 0 a mano con una página de banco abierta no marca el pago; una reserva cancelada y reactivada vuelve a contar su cupón y puede dejarlo una unidad por encima de su límite.

11. **Pequeños asuntos del cobro que se han dejado como están** (los vio la segunda revisión; ninguno cobra de más a nadie):

- **El aviso del freno.** Quien pulsa «Pagar» con cupón más de 30 veces en diez minutos desde la misma conexión recibe «inténtalo de nuevo en unos segundos»: el mensaje es el de un fallo pasajero y el freno dura diez minutos. Quitar el cupón permite pagar el precio normal. Si te importa, se le da un código propio con su texto.
- **El pago que llega justo mientras se actualiza el precio.** El webhook decide si la reserva queda «pagada» con el precio que leyó al empezar: si el precio se reescribe en esos milisegundos, la reserva puede quedar pagada con el importe de un precio algo distinto. Es el mismo margen que ya existía con el descuento online; arreglarlo es condicionar esa escritura al precio leído y se hace aparte, porque toca todos los pagos.
- **Usos «fantasma».** Si falla la liberación de un uso (se hace después de responder al cliente), o el servidor se cae entre dos pasos, una reserva ya pagada puede seguir contando un uso del cupón para siempre. Se ve en la lista de usos de la ficha del cupón (reserva pagada sin descuento) y se resuelve a mano.
- **Antes de aplicar la migración**, dejar escrita la respuesta «columna ausente» del servidor por el camino de la web. (Ya no aplica: la migración está aplicada.)

## 7. Qué mirar primero en el navegador

Con el código publicado (o en local con `bun run dev` apuntando a la base buena: ojo, es la misma base, y lo que se guarda ahí es de verdad). En este orden:

1. **`/dashboard/coupons`** (como administradora). La lista con los cupones que ya hay (el 2026-11-29, `BIENVENIDA10`, `NEWSLETTER10` y `VUELVE10`) y el botón **Nuevo cupón**. En cada fila, el interruptor, «Quién puede usarlo» (un segmento, por su nombre) y, cuando toca, «Aún no empieza», «Caducado» o «Agotado». Entra también como personal o partner: no debe salir **Cupones** en el menú, y escribir la dirección debe devolverte al panel.
2. **`/dashboard/coupons/new`.** **Cancelar** y **Guardar** están arriba, en la cabecera; cada elección del formulario es un desplegable. Crea un cupón de prueba con un código fácil de reconocer (por ejemplo `PRUEBA10`), 10 %, **usos por clienta: 5** y usos totales: 5 (no 1: ver el punto 5), que acabe hoy, y **encendido**. Prueba antes un fallo a propósito (código con espacios, un porcentaje de 100): el campo se marca en rojo con su mensaje y bajo la cabecera sale «Hay datos por corregir: revisa los campos marcados en rojo.». Pulsar Intro en un campo de texto **no** guarda. Pulsa **Cancelar** con cambios: sale el cuadro «¿Descartar los cambios?» (**Seguir editando** o **Descartar**). Guarda y mira la lista.
3. **`/dashboard/coupons/<id>`.** Cambia el nombre y guarda. Apaga el interruptor de la lista: antes pregunta («¿Desactivar el cupón PRUEBA10?», **Desactivar** o **Mantenerlo activo**). Vuelve a encenderlo y déjalo **encendido**. Un cupón encendido que hoy no puede funcionar lo dice en ámbar en su página («Activo, aún no empieza», «Activo, caducado», «Activo, sin usos»).
4. **`/reserva`** (y `/booking` en inglés). Haz una reserva hasta el último paso: «¿Tienes un cupón?», Aplicar, las tres líneas Precio/Cupón/Total, Quitar, y un código que no existe («Este cupón no es válido.»). Prueba también `/es/reserva?cupon=PRUEBA10`. Hasta ver las tres líneas no se reserva ningún uso. **Al pulsar Pagar se abre el pedido en el banco y se reserva un uso del cupón**; por eso el cupón de prueba tiene usos de sobra.
5. **Con la página del banco abierta**, en otra pestaña, `/dashboard/coupons/<id>`: el uso sale en la lista de usos (correo, reserva, descuento) y la lista de cupones cuenta «1 de 5». El **código ya no se puede editar** (hay un uso, y aunque su reserva se cancele sigue sin poder cambiarse).
6. **Vuelve del banco con «Cancelar»** (no hace falta pagar). Debes volver al formulario de reserva para empezar otra, sin `?payment=cancel` en la dirección, con el cupón aún guardado para el paso de pago. Esa reserva se cancela al momento: su historial en el panel dice «Pago no completado: la reserva se libera para empezar de nuevo», el uso sale atenuado con «No cuenta como uso» y la lista vuelve a «0 de 5». Puedes empezar otra con el mismo correo y el mismo cupón.
7. **«Empezar de nuevo»** (cuesta provocarlo). Sale en el paso de pago cuando la reserva ya está hecha y el pago no se abrió: por ejemplo, si apagas el cupón de prueba en el panel justo antes de pulsar Pagar (el aviso sale junto a Pagar y dice que no se ha cobrado nada). En lugar de Atrás debe salir «Esta reserva ya está hecha: para cambiarla, empieza una nueva.» y **Empezar de nuevo**, que cancela esa reserva y vacía el formulario. Vuelve a encender el cupón.
8. **Ajustes → «Ventana de bienvenida» → Configurar** (`/dashboard/settings/welcome-window`). **Ya hay una ventana guardada** (la de la puesta en marcha: encendida, con `BIENVENIDA10`, del 2026-11-30 al 2027-01-31): si la cambias para probar, apunta antes lo que dice y déjala como estaba. Mira primero la tarjeta en Ajustes: «Encendida», «Apagada» o, en ámbar, «Encendida, pero no sale»; en qué idiomas tiene título y botón, el cupón y su aviso (apagado, sin empezar, caducado o agotado). Entra con **Configurar**: **Cancelar** y **Guardar** en la cabecera, Intro no guarda, la vista previa al lado (un descuento fijo sin céntimos se lee «10 €», como en la ventana real). Prueba el campo **«Dirección del botón (opcional)»** de cada idioma: vacío, el botón lleva a reservar; con `/es/reserva` (una dirección de esta web, que empieza por una sola `/`) o con la dirección completa de una página de esta misma web (`https://` y su dominio), lleva ahí en la misma pestaña; con la de otra web (`https://…`), en una pestaña nueva; una `http://`, una que empiece por `//`, una con espacios o un `javascript:` debe dar el error «No es una dirección válida…» bajo el campo y llevarte a la pestaña del idioma que lo tiene. La vista previa dice debajo del botón adónde lleva y, si hay cupón, «Guarda el cupón … para el paso de pago». **Cancelar** con cambios abre «¿Descartar los cambios?» (**Seguir editando** o **Descartar**); sin cambios vuelve a Ajustes. Lo guardado puede tardar un minuto en verse en la web.
9. **La web pública** (`/` y `/es`), desde el 2026-11-30 (las fechas de la ventana guardada). Espera el tiempo configurado (6 segundos en la guardada): debe salir **una vez**, no salir en `/reserva` ni en `/contacto` ni mientras el aviso de cookies esté sin responder, y cerrarse con Escape. Prueba el botón: debe llevar a reservar con el código ya puesto, o a la dirección elegida con el código guardado para el paso de pago.
10. **`/terms` y `/es/terms`, apartado 3.5**; **`/privacy` y `/es/privacy`, «Cómo utilizamos sus datos»** (la línea nueva); **`/cookies` y `/es/cookies`**, las cinco entradas que la web guarda en el navegador.
11. **Una reserva con cupón** (la del punto 4 o la de la prueba G2): su ficha en `/dashboard/bookings/<id>` con la línea del cupón (atenuada si la reserva está cancelada), y su pantalla de edición (`/edit`): el aviso «Esta reserva usó el cupón …: si cambias el tipo de sesión o el lugar, el precio pasa a ser el de la lista, sin el descuento.» y, en «Pago», al elegir «Estado del pago: Pagada», el «Importe cobrado (€)» debe traer el precio de la reserva, no el de lista.

Al terminar, **apaga el cupón de prueba** (no se puede borrar) y deja la ventana como estaba.

## 8. Lo que no se ha podido comprobar

- Lo que nadie ha mirado en pantalla, ni ningún texto en página (apartado 3).
- Los comandos de G1 y G2 no se han ejecutado. A, B, C y la prueba de D se ejecutaron el 2026-11-28.
- Que la herramienta acepte `NOTIFY pgrst, 'reload schema'` (la prueba de D contestó bien tras aplicar).
- La carrera real por el último uso (G1) y los pasos de Redsys (G2), incluida la tarjeta de pruebas y con qué valor corre Vercel.
- El resultado de guardar la edición de una reserva con el tratamiento apagado (decisión 3).
- Los textos legales: los tests comprueban lo que dicen, no que sean jurídicamente suficientes.
