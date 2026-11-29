# Varias ventanas de bienvenida: cómo ponerlas en marcha (2026-11-29)

Para la dueña y para Xela. Está escrita con lo que hay en el código de la rama `feat/promo-windows`, que sale de `feat/coupons`. Para escribirla no se ha leído ni escrito nada en la base de datos viva. Decisiones: `docs/plans/2026-11-29-promo-windows-list-design.md`. Plan: `docs/plans/2026-11-29-promo-windows-plan.md`. Detalle técnico: `CLAUDE.md`, apartado «Coupons», punto «The promotional windows».

**Estado a 2026-11-29 (tarde).** Con el visto bueno de la dueña se han hecho los pasos B, C, D y E, antes de lo previsto, porque quería crear las ventanas ya:

- La migración está **aplicada y verificada** (RLS activada, sin políticas, la clave pública no puede escribir, las dos restricciones, la copia y una lectura por el SDK).
- Se acortó la copia «Bienvenida · apertura» (del 30 de noviembre al 15 de diciembre) y se crearon **«Navidad»** (16 a 31 de diciembre, `NEWSLETTER10`) y **«Año nuevo»** (1 a 31 de enero, `BIENVENIDA10`), las tres encendidas. Leídas con el cargador y la decisión de la web, salen justo en sus días y no el 29 de noviembre ni desde el 1 de febrero.
- El paso G ya está hecho en el repositorio.
- **Falta A y F**: `feat/coupons` fusionada y desplegada, y después esta rama. **Mientras tanto, la ventana no se edita en el panel de la rama `feat/coupons`**: guarda en `app_settings`, que el código nuevo no lee, y ese cambio se perdería. Edítalas solo en el panel nuevo.
- Los cupones siguen con inicio el 29 de noviembre (decisión pendiente de la dueña); las ventanas empiezan el 30.

**Lo esencial.**

1. El código está hecho y probado con tests. La migración se ha probado en una base Postgres en memoria (PGlite), no en la base viva. La migración (`insforge/migrations/20261129_promo_windows.sql`) está **escrita y NO aplicada**. El código **no está publicado**.
2. **Antes de nada**, `feat/coupons` tiene que estar fusionada y desplegada, y funcionando. Esta rama sale de ella.
3. La migración se aplica **justo antes** de desplegar esta rama, en el mismo rato.
4. **Entre aplicar y desplegar, nadie toca la ventana de bienvenida en el panel.** El panel que sigue publicado entonces guarda la ventana en el sitio antiguo (`app_settings`), y la migración ya la ha copiado a la tabla nueva. Lo que se guarde en ese rato se pierde al publicar.
5. Necesitan tu visto bueno, una a una: aplicar la migración, fusionar y desplegar, y cada `push`.
6. **Nadie ha abierto un navegador**: lo que hay que mirar en pantalla está en el apartado 5.

## 1. Qué cambia

- **Antes**: una sola ventana, guardada como un valor en `app_settings` (la clave `promo_modal`).
- **Ahora**: varias ventanas. Cada una es una fila de la tabla nueva `promo_windows`, con su nombre interno (no lo ve nadie de fuera), su interruptor, sus fechas, su cupón, su espera y sus textos en español e inglés. Así se puede dejar preparada la de diciembre y la de enero.
- **La regla**: dos ventanas **encendidas** no pueden coincidir en ningún momento. Al guardar o encender una que choca con otra encendida, el panel lo rechaza y dice con cuál choca. Una ventana sin fechas cubre todo el tiempo: mientras está encendida, no se puede encender ninguna otra. Las apagadas sí pueden solaparse. Además de la comprobación del panel, la propia base lo impide (una restricción `promo_windows_no_overlap`), por si dos personas guardan a la vez.
- **Ajustes → tarjeta «Ventana de bienvenida»**: ahora es una **tabla** con Nombre, Estado, Fechas, Cupón y un interruptor por fila que guarda al momento. Arriba está el botón **Crear nueva** (donde antes estaba **Configurar**). Debajo de la tabla, «Ahora en la web» enseña la vista previa de la ventana que sale ahora, o «Ahora no sale ninguna ventana.».
- **Estado de cada fila**: «Sale ahora» (verde), «Programada» (encendida, aún no empieza), «Terminada» (encendida, ya acabó), «Encendida, pero no sale» (ámbar: no tiene título y botón en ningún idioma, o su cupón no vale), «Apagada» y «No se puede leer».
- **Cada ventana tiene su página**: `/dashboard/settings/welcome-window/new` para crear una y `/dashboard/settings/welcome-window/<id>` para una que ya existe. Es el formulario de siempre, con la vista previa, y arriba un campo obligatorio, «Nombre de la ventana». En la cabecera hay **Eliminar** (pregunta antes). La dirección antigua `/dashboard/settings/welcome-window` lleva ahora a la tarjeta.
- **En la web**: sale la ventana encendida que esté dentro de sus fechas en ese momento. Por la regla, solo puede haber una.
- **La ventana de hoy se copia sola**: la migración la pone como primera fila, con el nombre **«Bienvenida · apertura»** y todo lo demás igual (encendida o apagada, cupón, fechas, espera, textos, y quién la guardó y cuándo). El valor de `app_settings` **se queda en la base, sin usar**, para poder volver atrás (apartado 4).
- **Efecto visible**: quien ya cerró la ventana de apertura (o pulsó su botón) **la verá una vez más** después de publicar. Para su navegador es una ventana nueva, porque ahora cada ventana lleva su propio identificador. Después funciona como siempre: solo vuelve a salir si cambia lo que dice.
- **Cupones**: un cupón que nombra **cualquier** ventana, encendida o no, no puede cambiar de código. El aviso dice: «Este cupón está en una ventana de bienvenida (Ajustes › Ventana de bienvenida). Cambia o quita el cupón de esa ventana antes de cambiar su código.».
- **Asistentes (MCP)**: `list_welcome_windows` (todas las ventanas, con su estado) y `get_welcome_window` (una por su id o, sin id, la que sale ahora). Solo leen y solo los usan administradoras.

## 2. Plan de puesta en marcha

Todo se hace desde la carpeta del repositorio. Las consultas de lectura son seguras y se pueden repetir.

| Paso                                                                  | Quién                                           |
| --------------------------------------------------------------------- | ----------------------------------------------- |
| Dar el visto bueno a aplicar, a fusionar y desplegar, y a cada `push` | **La dueña**                                    |
| Ejecutar los comandos de A a E                                        | **Xela** (o quien tenga acceso a la terminal)   |
| Cambiar los ficheros del paso G, probarlos y subirlos                 | Quien programa (Claude Code o el desarrollador) |
| Mirar las pantallas del apartado 5                                    | **La dueña**                                    |

**Orden:** A → B → C → D → E → F, todo en el mismo rato y sin tocar la ventana entre D y F. Después, G y el apartado 5.

### A. Requisito previo

`feat/coupons` fusionada y desplegada, y la web funcionando con ella (los cupones y la ventana de hoy en marcha). Esta rama no se despliega sin eso.

### B. Lo que hay hoy (solo lecturas)

```bash
# La ventana de hoy, la que se va a copiar. Apunta lo que dice.
npx -y @insforge/cli@latest db query "SELECT key, value, updated_at, updated_by FROM app_settings WHERE key = 'promo_modal';"
# Esperado: una fila con la ventana de la puesta en marcha

# Que la tabla nueva aún no existe
npx -y @insforge/cli@latest db query "SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname = 'promo_windows';"
# Esperado: No rows returned.
```

Si la ventana de hoy tuviera algo que la tabla nueva no admite (una espera de más de 60 segundos, una fecha final anterior a la de inicio o un código que no es un código), la migración entera falla y no aplica **nada**. Desde el panel no se puede guardar algo así: solo pasaría si alguien hubiera tocado la fila a mano. En ese caso, se corrige el valor y se repite.

### C. Antes de aplicar: nadie debe estar escribiendo

La migración crea una tabla nueva y lee una sola fila de `app_settings`: no bloquea nada que esté en uso. Aun así, comprueba que no hay ninguna transacción abierta. La consulta con `pg_stat_activity` no sirve, porque esta herramienta no ve las sesiones de otros.

```bash
npx -y @insforge/cli@latest db query "SELECT (SELECT count(*) FROM pg_locks WHERE locktype = 'virtualxid' AND pid <> pg_backend_pid()) AS other_open_transactions, (SELECT count(*) FROM pg_locks WHERE NOT granted) AS waiting_locks, (SELECT count(*) FROM pg_prepared_xacts) AS prepared_xacts;"
# Esperado: 0, 0, 0
```

Si no sale 0, 0, 0, espera a que acabe lo que haya y repite.

### D. Aplicar la migración (necesita el visto bueno de la dueña)

```bash
git status                      # limpio, en la rama feat/promo-windows (o en la que vaya a salir)
npx -y @insforge/cli@latest db query "$(grep -v '^--' insforge/migrations/20261129_promo_windows.sql | grep -v -E '^(BEGIN|COMMIT);$')"
```

- El comando quita los comentarios y el `BEGIN`/`COMMIT` (la herramienta no los admite) y manda el resto como **un solo texto**. Ese texto se ejecuta como una sola transacción: o entra todo o no entra nada.
- Un texto que empezara por un comentario no aplicaría nada y **parecería** que todo ha ido bien. Por eso se usa el filtro, y por eso el paso E es obligatorio.
- Se puede repetir sin romper nada: la tabla solo se crea si no existe, y la copia solo entra en una tabla vacía. Así nunca habrá dos copias.
- Si la herramienta da un error, no queda nada a medias. Repite la segunda consulta de B: la tabla no debe existir.

**Desde este momento, nadie guarda ni enciende ni apaga la ventana en el panel hasta que el paso F haya terminado.**

### E. Comprobar que ha entrado todo (solo lecturas)

```bash
# 1. RLS activada
npx -y @insforge/cli@latest db query "SELECT relname, relrowsecurity FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname = 'promo_windows';"
# Esperado: una fila, relrowsecurity = true

# 2. Sin políticas
npx -y @insforge/cli@latest db query "SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'promo_windows';"
# Esperado: No rows returned.

# 3. Permisos: la clave pública no puede escribir
npx -y @insforge/cli@latest db query "SELECT r.rolname, has_table_privilege(r.rolname, 'public.promo_windows', 'SELECT') AS can_select, has_table_privilege(r.rolname, 'public.promo_windows', 'INSERT') AS can_insert, has_table_privilege(r.rolname, 'public.promo_windows', 'UPDATE') AS can_update, has_table_privilege(r.rolname, 'public.promo_windows', 'DELETE') AS can_delete FROM (VALUES ('anon'), ('authenticated'), ('project_admin')) AS r(rolname) ORDER BY 1;"
# Esperado: anon y authenticated: true, false, false, false (la RLS sin políticas no deja ver filas);
# project_admin: las cuatro true

# 4. La restricción de fechas y la que impide que dos encendidas coincidan
npx -y @insforge/cli@latest db query "SELECT conname, contype FROM pg_constraint WHERE conrelid = 'public.promo_windows'::regclass AND contype IN ('c', 'x') ORDER BY 1;"
# Esperado, entre las de cada columna: promo_windows_dates (c) y promo_windows_no_overlap (x)

# 5. La copia de la ventana de hoy
npx -y @insforge/cli@latest db query "SELECT w.name, w.enabled, w.coupon_code, w.delay_seconds, w.starts_at, w.ends_at, w.content = s.value -> 'content' AS same_content, w.updated_at = date_trunc('milliseconds', s.updated_at) AS same_version FROM promo_windows w, app_settings s WHERE s.key = 'promo_modal';"
# Esperado: una fila, «Bienvenida · apertura», con el interruptor, el código, la espera y las fechas
# que apuntaste en B, y same_content y same_version a true
```

**Que la web la vea.** Las consultas SQL no pasan por la caché del servidor de la base, así que pueden salir bien aunque la web no vea todavía la tabla. Esta prueba lee por el mismo camino que la web (el SDK con la clave de servicio, que se lee de `.env.local`). Solo lee y no imprime ninguna clave:

```bash
bun -e '
import { createClient } from "@insforge/sdk";
const db = createClient({ baseUrl: process.env.NEXT_PUBLIC_INSFORGE_URL, anonKey: process.env.INSFORGE_SERVICE_KEY, isServerMode: true }).database;
const a = await db.from("promo_windows").select("id, name, enabled").limit(5);
console.log("lectura de promo_windows ->", JSON.stringify({ data: a.data, error: a.error ? { code: a.error.code, message: a.error.message } : null }));
'
```

Esperado: `error: null` y una fila, «Bienvenida · apertura». Si contesta que la tabla no está en la caché del esquema, espera unos segundos y repite. Insforge recarga el esquema solo después de cada cambio de estructura. Si sigue sin verla:

```bash
npx -y @insforge/cli@latest db query "NOTIFY pgrst, 'reload schema'"
```

**No se publica** hasta que esta lectura conteste bien. Sin la tabla visible, la web no enseña ninguna ventana, la tarjeta de Ajustes dice que no se pudo cargar y los asistentes contestan «Could not read».

### F. Publicar (necesita el visto bueno de la dueña)

Fusionar la rama y desplegar por el camino habitual, **enseguida** después de E. Hasta que termine, nadie toca la ventana.

Si por error se publicara el código **antes** de aplicar la migración, no se rompe nada más: la web no enseñaría ninguna ventana (contesta «no hay ventana»), la tarjeta de Ajustes diría que no se pudo cargar (con **Reintentar**), y cambiar el código de un cupón no se bloquearía. Al aplicar la migración, todo vuelve a funcionar sin otro despliegue.

### G. Cambios en el repositorio tras aplicar (quien programa; un solo commit)

1. `insforge/migrations/20261129_promo_windows.sql`, **línea 1**. Hoy dice `-- NOT APPLIED. Apply right before the deploy that uses it (see "ORDER"), with the owner's approval.`. Se cambia por `-- APPLIED to the live database on 2026-MM-DD, and verified (see "Verify afterwards" below). (Was: NOT APPLIED.)`, con la fecha real.
2. `app/lib/promo/promo-windows-migration.test.ts`, el test «says on its first line that it is not applied». Se cambia su nombre a «says when it was applied» y se comprueba la línea nueva, como hace `app/lib/coupons/migration.test.ts`.
3. Los comentarios que hablan de la migración como pendiente. Hoy son la cabecera de `app/lib/promo/windows-save.test.ts` y la de `app/api/[transport]/tools/coupons.test.ts`. Para encontrarlos: `grep -rn "not applied" app`.
4. `CLAUDE.md`: en «Database», el punto «`20261129_promo_windows` is WRITTEN AND NOT APPLIED» pasa a decir cuándo se aplicó. En «Coupons», en «The promotional windows» y en «Deploy order and rollback», lo mismo.

Después: `bun run format`, `bun run lint`, `bun run test` y `bun run build`.

## 3. Más adelante (no ahora)

La fila `promo_modal` de `app_settings` se deja en la base para poder volver atrás. Se borra a mano cuando ya no haya ninguna posibilidad de volver a un código anterior a esta rama. Hasta entonces, nada la lee ni la escribe.

## 4. Marcha atrás

- **Quitar el código publicado** (volver al despliegue de `feat/coupons`): el código viejo vuelve a leer la ventana de `app_settings` **tal como estaba cuando se copió**. Lo que se haya creado o cambiado después en la tabla nueva no está ahí. Por ejemplo, si se apagó la de apertura en la tabla, con el código viejo vuelve a salir encendida, y una ventana nueva de enero no existe para él. Revisa la ventana en el panel viejo justo después de volver atrás. La tabla nueva puede quedarse, porque el código viejo no la conoce. Ojo: si con el código viejo se edita la ventana y luego se vuelve a publicar esta rama, ese cambio no llega a la tabla (la copia no se repite en una tabla con filas). Habría que rehacerlo a mano en la tabla.
- **Deshacer la migración**: solo **después** de quitar el código nuevo, porque con el código nuevo puesto la tarjeta y la web darían error. Antes, exporta las ventanas si importan, con `--json` (la tabla que imprime la herramienta no es una copia): `SELECT * FROM promo_windows;`. Después:

  ```bash
  npx -y @insforge/cli@latest db query "DROP TABLE IF EXISTS public.promo_windows;"
  ```

  Se pierden todas las ventanas de la tabla. `app_settings.promo_modal` sigue con la ventana tal como estaba cuando se copió. No se creó ninguna función ni extensión, así que no hay nada más que borrar.

- **Si la aplicación falla**: es una sola transacción y no queda nada a medias. Compruébalo con la segunda consulta de B.

## 5. Qué mirar en el navegador

Nadie lo ha visto todavía: quien programa no ha abierto ningún navegador, y todo se ha comprobado con tests, el compilador, el linter y el build. Con el código publicado (o en local con `bun run dev`). Ojo: es la misma base, y lo que se guarda ahí es de verdad. En este orden:

1. **Ajustes → tarjeta «Ventana de bienvenida»** (como administradora). Una tabla con una fila, «Bienvenida · apertura»: su estado («Sale ahora» si estás dentro de sus fechas y su cupón vale), sus fechas en días de Canarias, `BIENVENIDA10` y el interruptor encendido. Debajo, «Ahora en la web» con su vista previa y el selector de idioma. Arriba, **Crear nueva**. La tarjeta carga cuando se acerca a la pantalla.
2. **Pulsa la fila.** Se abre `/dashboard/settings/welcome-window/<id>` con el formulario de siempre, el campo «Nombre de la ventana» arriba, la vista previa, **Cancelar** y **Guardar** en la cabecera, y **Eliminar**. La miga de pan dice Ajustes › Ventana de bienvenida › Bienvenida · apertura. Pulsa **Cancelar** sin cambios: vuelve a la tarjeta. **No la guardes ni la elimines**: es la que sale en la web.
3. **Crear nueva.** Crea una ventana de prueba, por ejemplo «Prueba», **apagada**, con fechas de un mes que no coincida con la de apertura (por ejemplo, febrero de 2027) y un texto cualquiera. Si tienes el cupón de prueba `PRUEBA10` de la guía de cupones, ponlo en esta ventana. Al guardar, la dirección pasa a ser la de su id y la tabla de Ajustes enseña dos filas, la nueva como «Apagada».
4. **La regla.** En la página de «Prueba», pon fechas que coincidan con las de la apertura y enciéndela: al guardar debe salir que las fechas chocan con «Bienvenida · apertura», con las fechas marcadas, y no se guarda nada. Luego guárdala **apagada** con esas mismas fechas (las apagadas sí pueden coincidir) y pulsa su interruptor en la tabla de Ajustes: debe decir con cuál choca y quedarse apagada. Una ventana sin fechas que se intente encender también debe chocar.
5. **El código de un cupón que sale en una ventana** (solo con el cupón de prueba, nunca con `BIENVENIDA10`). En `/dashboard/coupons/<id>` de `PRUEBA10`, si no tiene usos, cámbiale el código y guarda: debe salir «Este cupón está en una ventana de bienvenida…» y no cambiar nada. Si ya tiene usos, sale antes el aviso de que un cupón usado no cambia de código.
6. **Eliminar.** En la página de «Prueba», **Eliminar**: pregunta antes y luego vuelve a la tarjeta, que vuelve a tener una sola fila. **No dejes la ventana de prueba encendida**: saldría en la web cuando lleguen sus fechas.
7. **La web pública** (`/` y `/es`). La ventana de apertura sale como antes, tras su espera. Si ya la habías cerrado, sale **una vez más** (es lo esperado, apartado 1), y al cerrarla ya no vuelve.
8. **La dirección antigua.** `/dashboard/settings/welcome-window` debe llevar a la tarjeta de Ajustes.
9. Entra también como personal o como socia (partner): escribir `/dashboard/settings/welcome-window/new` debe devolverte al panel.

## 6. Lo que no se ha podido comprobar

- Ninguna pantalla, ni del panel ni de la web (apartado 5).
- La migración en la base viva: solo se ha probado en PGlite, con el mismo texto que manda el comando, dos veces seguidas y con permisos iguales a los de la base viva.
- Cómo trata la herramienta `db query` este texto, y si la caché del esquema ve la tabla al momento (paso E).
- Dos personas guardando a la vez dos ventanas que chocan. La restricción de la base está probada en PGlite, que tiene una sola sesión, así que la carrera real no se ha podido reproducir.
