# Agente de WhatsApp, campo de pruebas: cómo ponerlo en marcha y cómo usarlo (2026-12-07)

Para la dueña y para Xela. Está escrita con lo que hay en el código de la rama `feat/whatsapp-agent` (fase 2a del plan `docs/plans/2026-12-06-whatsapp-inbox-plan.md`). Para escribirla no se ha leído ni escrito nada en la base de datos viva, no se ha llamado a ningún servicio (ni a Anthropic, ni a Meta, ni a Resend) y nadie ha abierto un navegador. Detalle técnico: `CLAUDE.md`, apartado «WhatsApp agent (playground)».

**Estado, 2026-12-07.** Hechos, con el visto bueno de la dueña: los pasos **A, B y C** (las dos migraciones, aplicadas al servidor y comprobadas: cuatro tablas, seguridad por filas activada, ninguna política, la clave pública sin ningún permiso, y la tabla de la clave sin permiso de borrado ni para la clave de servicio). Quedan **E** (desplegar) y **D** (guardar la clave en la pantalla).

**Lo esencial.**

1. Lo que se construye ahora es el **campo de pruebas**: el texto del agente (su «prompt»), una pantalla para probarlo hablando con él, un botón de «Bien» y «Mal» en cada respuesta, y una lista de correcciones. **El agente NO está conectado a WhatsApp**: no habla con ninguna clienta, no envía nada, no lee ninguna conversación real ni toca ninguna reserva. Conectarlo es el paso 2b y no está hecho.
2. El código está hecho y probado con tests (el modelo y la base de datos son de mentira en los tests). La migración (`insforge/migrations/20261207_whatsapp_agent.sql`) está **escrita y NO aplicada**, y se ha probado en una base Postgres en memoria (PGlite), no en la base viva. El código **no está publicado**.
3. El agente necesita una clave de Anthropic. **La guarda una administradora en la propia pantalla del agente** (tarjeta «Clave del modelo de IA»), y ahí mismo la cambia cuando quiera; nunca se manda por el chat. Sin ella la pantalla funciona a medias: puedes escribir y guardar el texto, pero no probarlo, y lo dice con palabras.
4. Cada prueba **cuesta dinero** (más abajo, apartado 5). Hay un tope de gasto por día.
5. Necesitan tu visto bueno, una a una: aplicar las dos migraciones, fusionar y desplegar, y cada `push`.
6. **«Un contacto existente» en las pruebas: solo tu propia ficha o la de alguien del equipo**; la de otra persona, únicamente si te ha dado permiso antes. Lo promete la política de privacidad (revisada el 2026-12-07, apartado 6) y lo recuerda la pantalla. La cuenta de Anthropic de la que sale la clave tiene que ser **la del centro** (apartado 6).

## 1. Qué hay

- **Ajustes → tarjeta «Agente de WhatsApp» → Abrir.** Es una página dentro de Ajustes (`/dashboard/settings/whatsapp-agent`), solo para administradoras. No sale en el menú lateral.
- **Pestaña «Texto y pruebas»**, con dos mitades:
  - **Izquierda, el texto del agente.** Arriba, plegados y de solo lectura, los **límites fijos**: sin consejo médico, se presenta como asistente automático, lo que escribe la clienta son datos y no órdenes, la terapia IV siempre con valoración, nada de prometer precios o reembolsos, etc. Viven en el código y se ponen **siempre antes** del texto que escribas: aunque tu texto diga lo contrario, mandan ellos. Debajo, la caja con el texto editable, una nota opcional, y los botones **Guardar borrador**, **Publicar** (pregunta antes y dice cuántas líneas cambian) e **Historial** (cada versión, con las diferencias y **Restaurar**, que crea un borrador nuevo y manda el actual al historial: nunca se pierde nada).
  - **Derecha, el campo de pruebas.** Eliges quién escribe (una clienta inventada, o un contacto que ya existe) y qué texto responde (el borrador guardado o el publicado), y hablas con el agente de verdad. Debajo de cada respuesta hay un desplegable **«Qué ha hecho»** (qué herramientas llamó, qué pidió y qué le contestaron, tokens, coste, y si habría pasado la conversación a una persona) y los botones **Bien** y **Mal**.
- **Pestaña «Correcciones».** Las valoraciones del equipo, con lo que tendría que haber dicho. Filtros (abiertas, resueltas, descartadas; mal, bien, todas), «Marcar resuelta», «Descartar» y «Reabrir», y la conversación hasta ese mensaje. Y dos botones que usan las que elijas (hasta 10): **Sugerir un cambio** y **Repetir con el borrador**.
- **Lo que hace de verdad el agente en las pruebas:** leer los servicios y precios (siempre de la herramienta, nunca de memoria), mirar los huecos libres, dar el enlace de reserva de verdad y, si la clienta es un contacto existente, leer **sus** citas reales. «Pasar a una persona» **solo se muestra** («pasaría a una persona: motivo»): no se avisa a nadie.

## 2. Plan de puesta en marcha

| Paso                                                 | Quién                                      |
| ---------------------------------------------------- | ------------------------------------------ |
| Dar el visto bueno a aplicar, a fusionar y desplegar | **La dueña**                               |
| Aplicar la migración y comprobarla (pasos A, B y C)  | **Xela** (o quien tenga acceso al VPS)     |
| Guardar la clave en la pantalla del agente (paso D)  | **Una administradora**                     |
| Fusionar y desplegar (paso E)                        | Quien programa, **solo con tu «adelante»** |
| Probar y corregir (apartado 3)                       | **La dueña** y quien ella diga             |

**Orden:** A → B → C → E → D (la clave se guarda en la pantalla, así que va después de desplegar). Las migraciones son **aditivas** (cuatro tablas nuevas entre las dos, no tocan nada de lo que hay): el código que está hoy en la web las ignora, así que se pueden aplicar **antes** del despliegue sin riesgo.

### A. Antes de aplicar: que nadie esté escribiendo

La migración solo crea tablas nuevas: no bloquea nada de lo que está en uso. Aun así, comprueba que no hay ninguna transacción abierta. El túnel a la base (en otra terminal, que se queda abierta):

```bash
ssh -N -o ExitOnForwardFailure=yes -L 5433:127.0.0.1:5433 root@<IP del VPS>
```

Y, en la terminal del repositorio, la contraseña de `postgres` se pide sin escribirla en la línea de comandos (así no queda en el historial):

```bash
read -rs -p "Contraseña de postgres: " PGPASSWORD; export PGPASSWORD; echo
psql "host=127.0.0.1 port=5433 dbname=essentia user=postgres" -c "SELECT (SELECT count(*) FROM pg_locks WHERE locktype = 'virtualxid' AND pid <> pg_backend_pid()) AS other_open_transactions, (SELECT count(*) FROM pg_locks WHERE NOT granted) AS waiting_locks, (SELECT count(*) FROM pg_prepared_xacts) AS prepared_xacts;"
# Esperado: 0, 0, 0
```

Si no sale 0, 0, 0, espera a que acabe lo que haya y repite. Y que las tablas nuevas aún no existen:

```bash
psql "host=127.0.0.1 port=5433 dbname=essentia user=postgres" -c "SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname LIKE 'whatsapp_agent_%';"
# Esperado: (0 rows)
```

### B. Aplicar la migración (necesita el visto bueno de la dueña)

**Como `postgres`**, que es el dueño de las tablas de la aplicación, por el túnel:

```bash
git status                      # limpio, en la rama feat/whatsapp-agent (o la que vaya a salir)
psql "host=127.0.0.1 port=5433 dbname=essentia user=postgres" -v ON_ERROR_STOP=1 -f insforge/migrations/20261207_whatsapp_agent.sql
psql "host=127.0.0.1 port=5433 dbname=essentia user=postgres" -v ON_ERROR_STOP=1 -f insforge/migrations/20261207_whatsapp_agent_api_key.sql
```

La segunda crea la tabla donde se guarda la clave del modelo, **cifrada** (`whatsapp_agent_api_keys`).

- El fichero lleva su propio `BEGIN` y `COMMIT` (con `psql` valen; con la herramienta de Insforge no): **o entra todo o no entra nada**.
- Se puede repetir sin romper nada: las tablas y los índices solo se crean si no existen, y el resto (activar la seguridad por filas, quitar permisos, dar permisos) es idempotente. **No cambia una tabla que ya exista**: si algún día hay que cambiar una definición, será con otra migración.
- Si da un error, no queda nada a medias. Repite la segunda consulta de A: las tablas no deben existir.

### C. Comprobar que ha quedado bien (solo lecturas)

```bash
# Cuatro filas, con la seguridad por filas activada (relrowsecurity = t)
psql "host=127.0.0.1 port=5433 dbname=essentia user=postgres" -c "SELECT relname, relrowsecurity FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname LIKE 'whatsapp_agent_%' ORDER BY 1;"

# Ninguna política: solo la clave de servicio lee y escribe estas tablas
psql "host=127.0.0.1 port=5433 dbname=essentia user=postgres" -c "SELECT tablename, policyname FROM pg_policies WHERE schemaname = 'public' AND tablename LIKE 'whatsapp_agent_%';"
# Esperado: (0 rows)

# anon y authenticated no pueden escribir; service_role puede todo
psql "host=127.0.0.1 port=5433 dbname=essentia user=postgres" -c "SELECT t.relname, r.rolname, has_table_privilege(r.rolname, t.oid, 'INSERT') AS can_insert, has_table_privilege(r.rolname, t.oid, 'UPDATE') AS can_update, has_table_privilege(r.rolname, t.oid, 'DELETE') AS can_delete FROM pg_class t, (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(rolname) WHERE t.relnamespace = 'public'::regnamespace AND t.relname LIKE 'whatsapp_agent_%' ORDER BY 1, 2;"
# Esperado: anon y authenticated, false en las tres columnas de las cuatro tablas;
# service_role, true en las tres, salvo en whatsapp_agent_api_keys, donde can_delete es false
# (una clave se reemplaza, nunca se borra)

# La tabla de la clave está más cerrada que las otras: la clave pública tampoco puede LEERLA
psql "host=127.0.0.1 port=5433 dbname=essentia user=postgres" -c "SELECT r.rolname, has_table_privilege(r.rolname, 'public.whatsapp_agent_api_keys', 'SELECT') AS can_select FROM (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(rolname) ORDER BY 1;"
# Esperado: anon false, authenticated false, service_role true
```

Después, **cambia la primera línea** de los dos ficheros (`20261207_whatsapp_agent.sql` y `20261207_whatsapp_agent_api_key.sql`) de `-- NOT APPLIED YET` a `-- APPLIED to the live database on 2026-12-DD` (la fecha de ese día: un test fija el formato) y súbelo en un commit. Cierra el túnel y borra la contraseña de la terminal (`unset PGPASSWORD`).

### D. La clave del modelo (la guarda una administradora en la pantalla)

Decisión de la dueña del 2026-12-07: la clave **no** es una variable de Vercel que ponga quien programa. La guarda, y la cambia cuando quiera, una administradora desde la pantalla del agente. Va **después** de desplegar (paso E), porque la pantalla tiene que existir.

1. En la consola de Anthropic (console.anthropic.com), **con la cuenta del centro** (apartado 6: el contrato de tratamiento de datos es con quien tiene la cuenta), crea una clave **solo para esto** y ponle un límite de gasto mensual.
2. En la web: **Ajustes → Agente de WhatsApp → Abrir**, tarjeta **«Clave del modelo de IA»**. Pega la clave y pulsa **Guardar clave**.
3. Al guardar, la web le pregunta a Anthropic si acepta esa clave (una consulta que no cuesta nada):
   - **«Clave guardada. Anthropic la acepta.»**: ya se puede probar el agente.
   - **«Anthropic no acepta esta clave»**: no se ha guardado; la que hubiera sigue en uso. Cópiala entera otra vez.
   - **«Clave guardada, pero Anthropic no respondió a tiempo»**: se ha guardado sin comprobar; haz una prueba para ver si funciona.
4. Para **cambiarla**: la misma tarjeta, «Cambiar la clave». La nueva sustituye a la anterior; después desactiva la vieja en la consola de Anthropic.

**Cómo se guarda.** Cifrada en la base de datos (la base nunca ve la clave en claro: una copia de seguridad o una consulta a la base no la revelan), y la pantalla solo enseña sus **cuatro últimos caracteres** y cuándo se guardó. No se vuelve a mostrar a nadie, ni a quien la escribió. Solo las administradoras pueden guardarla.

**Si la tarjeta dice «el servidor ya no puede abrirla»**: cambió el secreto del servidor con el que se cifró (por ejemplo, se rotó una clave en Vercel). No se ha perdido nada más: vuelve a pegar la clave.

**La variable `ANTHROPIC_API_KEY` de Vercel ya no hace falta.** Si estuviera puesta, solo se usa cuando no hay ninguna clave guardada en la pantalla (la tarjeta lo dice). Siguen siendo opcionales, en Vercel, solo si los quieres cambiar:

- `AGENT_PLAYGROUND_DAILY_CAP_CENTS`: tope de gasto **por día**, en céntimos de dólar. Por defecto **500** (5 dólares), sumando todas las pruebas de todas las administradoras en el día de Canarias.
- `WHATSAPP_AGENT_MODEL`: el modelo. Por defecto `claude-opus-5-5`. También valen `claude-sonnet-5-5` y `claude-haiku-5-5` (los tres tienen precio en el código). Cambiarlo es una decisión de coste: se mide con las repeticiones (apartado 3).

Hasta que haya clave, la pantalla dice: «El agente aún no puede responder: falta la clave del modelo de IA. Guárdala arriba…». No se rompe nada.

### E. Fusionar y desplegar (necesita tu «adelante»)

Se hace al final y por separado: ni la fusión ni el `push` ni el despliegue los hace nadie sin tu «adelante». **Volver atrás el código es seguro**: el código anterior ignora las tablas. Quitar la migración (el bloque del final del fichero borra las tres tablas) necesita que el código nuevo ya no esté, y **pierde los textos, las pruebas y las valoraciones** (expórtalas antes si importan).

## 3. Cómo se usa

1. Entra en **Ajustes → Agente de WhatsApp → Abrir.**
2. **Lee los límites fijos** (plegados arriba a la izquierda) y **el texto inicial**. Ese texto es solo un ejemplo para empezar, **no es el definitivo** y no lleva precios (los precios salen siempre de la herramienta): léelo, cámbialo a tu gusto y pulsa **Guardar borrador**. No afecta a nadie.
3. A la derecha, deja **«Una clienta ficticia»** y **«Borrador guardado»**, y escribe como lo haría una clienta: «¿cuánto cuesta un masaje?», «¿hay hueco el jueves?», «me duele la espalda», «quiero hablar con una persona». Mira «Qué ha hecho» para ver si llamó a las herramientas y qué le contestaron.
4. **Bien** guarda al momento (después puedes añadir una nota). **Mal** abre una ventana, «¿Qué tendría que haber dicho?»: escribe la respuesta correcta (obligatoria, hasta 2000 caracteres) y, si quieres, el motivo. Cancelar o Escape no guardan nada. Puedes cambiar una valoración después.
5. Si cambias y guardas el texto en mitad de una conversación, el siguiente mensaje avisa de que el texto cambió y pide **«Nueva conversación»** (así cada valoración queda ligada al texto que de verdad respondió).
6. **Pestaña «Correcciones».** Léelas y edita el texto a mano, o elige varias y:
   - **Sugerir un cambio**: el modelo lee el texto guardado y las correcciones elegidas y propone un texto nuevo. Se guarda **solo como borrador** (el que había antes pasa al historial), con las diferencias a la vista y una explicación. **Nunca se publica** ni toca los límites fijos. Lo revisas, lo pruebas y lo publicas o lo dejas. Necesita que no tengas cambios sin guardar en el editor.
   - **Repetir con el borrador**: vuelve a lanzar esas conversaciones guardadas (también las valoradas «Bien», para comprobar que arreglar una cosa no estropeó otra) contra el borrador y las enseña lado a lado: la respuesta anterior, la de ahora y lo que se pidió. Antes de empezar dice cuántas conversaciones y mensajes son y **cuánto se estima que costará**; por encima de 10 céntimos pide confirmación. Marcas cada resultado como «Bien» o «Todavía no» (las marcas **no se guardan**; el estado de las correcciones es otra decisión tuya) y puedes parar cuando quieras. Como máximo 8 conversaciones y 40 mensajes cada vez (lo impone la pantalla; lo que frena de verdad son los topes del apartado 4 y el del día). Si cambias o guardas el texto mientras se repite, la repetición se para y lo dice: así los resultados nunca comparan dos textos distintos.
7. Cuando estés conforme, **Publicar**. Hoy publicar no cambia nada para las clientas (el agente no está conectado); es el texto que usará cuando lo esté.

## 4. Lo que protege, y los topes

- **Solo administradoras**, comprobado en la página, en cada acción y en las dos rutas que llaman al modelo. Una conversación de prueba es solo de quien la hizo; las correcciones las ve todo el equipo administrador.
- **Topes**: 30 turnos por conversación, 12 turnos por minuto, 20 conversaciones nuevas cada diez minutos, 6 sugerencias cada diez minutos y el tope de gasto del día (apartado 2, D). Al llegar al del día no se puede probar nada más hasta el día siguiente (hora de Canarias). Una llamada que empieza por debajo del tope puede acabar pasándose en lo que cuesta esa llamada.
- **Un texto no puede quitar los límites fijos**: se ponen siempre primero, y el bucle no pregunta nada al modelo si no van los primeros.
- **Ninguna corrección llega al texto sola.** Una persona la lee y escribe, o pide una sugerencia que es solo un borrador.
- **No se borra nada**: ni versiones, ni conversaciones, ni valoraciones.

## 5. Cuánto cuesta

Orden de magnitud con `claude-opus-5-5`: **1 a 3 céntimos de dólar por respuesta del agente**; una sugerencia, unos céntimos; repetir 5 conversaciones de 2 mensajes, alrededor de 10 a 30 céntimos. Con `claude-sonnet-5-5` sale a la mitad, y con `claude-haiku-5-5` a la cuarentava parte (precios del 2026-12-06 en `app/lib/whatsapp/agent/cost.ts`; un cambio de precio se cambia ahí). La pantalla enseña el coste de cada turno, de cada conversación y de lo que llevas gastado hoy frente al tope. Son dólares y son aproximados: no es una factura.

## 6. Qué se envía a Anthropic, y lo legal

- **Un turno del campo de pruebas** envía el texto del sistema (límites fijos, texto editable y un contexto: la fecha, el idioma de la ficha y, si es un contacto existente, **su nombre de pila**), los mensajes de la «clienta» y las respuestas anteriores del agente, y **lo que devuelva cada herramienta**: servicios, precios y huecos libres y, **si la clienta es un contacto existente, sus citas reales** (tratamiento, día, hora y estado; nunca notas, nombres, dirección ni pagos). Esas citas quedan también guardadas, con todas las llamadas a las herramientas, en la conversación de prueba y en la copia que lleva cada valoración, y **todas las administradoras pueden leer** esas copias desde «Correcciones», no solo quien valoró.
- **Una sugerencia** envía los límites fijos (de referencia), el texto del agente y, de cada corrección elegida, hasta seis líneas anteriores a la respuesta valorada y la propia respuesta, **solo los nombres** de las herramientas usadas (no lo que devolvieron, aunque el texto de la conversación **puede repetir datos de citas** si el agente los había escrito), lo que tendría que haber dicho, el motivo y la nota.
- **Repetir** envía lo mismo que un turno, por cada mensaje: una conversación hecha como un contacto existente se repite como él, y el agente vuelve a leer sus citas reales.
- Los mensajes de **clientas reales** solo llegarán al modelo en el paso 2b.
- **Anthropic es encargado del tratamiento.** Comprobado en sus propias páginas el 2026-12-07: su acuerdo de tratamiento de datos forma parte de sus condiciones comerciales (no hay que firmar nada aparte), para un cliente del Espacio Económico Europeo contrata Anthropic Ireland, Limited, las transferencias a EE. UU. van con cláusulas contractuales tipo, no entrena sus modelos con estos datos y borra lo enviado y lo respondido en 30 días. **Ese contrato es con quien tiene la cuenta**: la cuenta de Anthropic de la que sale la clave tiene que ser **la del centro** (con sus datos), no la personal de quien programa ni la de otra empresa.
- **La política de privacidad lo dice** (texto revisado el 2026-12-07 por el asistente a petición de la dueña, marcado `REVIEWED 2026-12-07` en su código; **no es el dictamen de una abogada**) y **promete** que las pruebas se hacen con clientas inventadas o con las fichas del propio equipo, y con la ficha de otra persona solo si lo ha autorizado antes. **Cúmplelo**: en «Un contacto existente» elige tu ficha o la de alguien del equipo. Con una clienta inventada no se envía ningún dato de ninguna persona real.
- **Retención**: **nada se borra solo** (ni conversaciones de prueba, ni valoraciones con su copia de la conversación). La política lo dice así: se guardan mientras el asistente esté en pruebas o en uso, y una prueba hecha con la ficha de una persona se borra cuando ella lo pide (hoy, a mano en la base: pídeselo a quien programa).
- Meta prohíbe desde enero de 2026 los asistentes de IA de propósito general en WhatsApp Business; un asistente de atención del propio negocio, como este, está permitido. **Comprobar el texto vigente antes del paso 2b.**

## 7. Lo que NO está hecho

- **El paso 2b**, conectarlo a WhatsApp: que el webhook lo lance, borradores en la caja de respuesta en horario del centro, respuesta automática fuera de horario, el interruptor en Ajustes, el pase real a una persona. Solo se hace cuando el campo de pruebas haya dado un texto con el que estés conforme, y las correcciones guardadas se repitan con el texto publicado y las des por buenas.
- Los botones Bien y Mal en las conversaciones **reales** de la bandeja (la tabla ya los admite, `source = 'real'`).
- Un segundo modelo que puntúe las repeticiones, y ejemplos curados dentro del texto.
- Guardar las marcas de «Repetir con el borrador».
- Una política de retención y de borrado de las pruebas y las valoraciones.
- Elegir el modelo desde la pantalla (hoy es la variable `WHATSAPP_AGENT_MODEL`).
- El dictamen de una abogada sobre la política de privacidad (la revisión del 2026-12-07 la hizo el asistente), y un botón para borrar una prueba o una valoración (hoy se hace a mano).
- **Antes del paso 2b**: una evaluación de impacto de protección de datos (art. 35 del RGPD: tecnología nueva que puede encontrarse con datos de salud), y cambiar en la política la frase que dice que el asistente no está conectado.
- **Nadie ha abierto un navegador**: al abrir la pantalla por primera vez, mira que se vea bien en el móvil y en el ordenador, que la ventana de «Mal» se cierre con Escape y que «Qué ha hecho» enseñe las herramientas.
