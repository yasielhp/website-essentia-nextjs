# Bandeja de WhatsApp: cómo ponerla en marcha (2026-12-07)

Para la dueña y para quien tenga acceso al servidor. Está escrita con lo que hay en el código de la rama `feat/whatsapp-inbox`. Diseño y decisiones: `docs/plans/2026-12-06-whatsapp-inbox-plan.md`. Detalle técnico: `CLAUDE.md`, apartado «WhatsApp inbox».

**Estado, 2026-12-07.** Hechos, con el visto bueno de la dueña: el paso **B** (la migración, aplicada al servidor y comprobada con las consultas de abajo; la clave pública no tiene ni siquiera lectura sobre las dos tablas) y el paso **C** (el almacén privado `whatsapp-media`, creado y probado con el script contra el servidor real: la clave de servicio sube, lee con dirección firmada y borra; la clave pública no lee, ni lista, ni sube). Quedan **D** (la plantilla), **E** (desplegar) y **F** (probar con el móvil).

**Lo esencial.**

1. El código está hecho y probado con tests que simulan la base de datos y a Meta. La migración se ha probado en una base Postgres en memoria (PGlite), **no** en el servidor. Nadie ha escrito en el servidor, ni ha llamado a Meta, ni ha abierto un navegador: lo que hay que mirar en pantalla está en el apartado 6.
2. La migración y el almacén de archivos son **aditivos**: el código que hay publicado hoy los ignora. Por eso se preparan **antes** de desplegar.
3. **No hay variables de entorno nuevas.** La bandeja usa las que ya están: las de WhatsApp (`WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`), `CRON_SECRET`, `RESEND_API_KEY` y `NEXT_PUBLIC_APP_URL`. Según el plan, el webhook de Meta ya está suscrito al campo `messages` (es el que trae los STOP) y no hay que cambiar nada en Meta salvo la plantilla del apartado 4; **compruébalo en el paso A**: si ese campo no estuviera marcado, la bandeja se quedaría vacía sin ningún error.
4. Hace falta tu visto bueno, uno a uno, para: aplicar la migración, crear el almacén, enviar la plantilla a revisión, fusionar y desplegar.

## 1. Qué cambia

- **Se guarda lo que escriben las clientas** (texto, fotos, audios, vídeos y documentos, y los STOP/BAJA, que además se aplican como siempre) en dos tablas nuevas, `whatsapp_conversations` y `whatsapp_messages`, y los archivos en un almacén **privado** nuevo, `whatsapp-media`. Solo la clave de servicio los toca; el navegador y la clave pública no leen ni escriben nada de eso.
- **Pantalla nueva `/dashboard/whatsapp`** (solo administradoras): lista, hilo, caja de respuesta, ficha de la clienta, contador en el menú y sonido cuando sube el número de sin leer. Se responde con texto libre durante las 24 horas siguientes a su último mensaje.
- **Pasadas las 24 horas** Meta solo deja escribirle con una plantilla aprobada. La caja lo explica y ofrece **«Responder con una plantilla»**: se elige una plantilla de **utilidad** aprobada (en el idioma de la conversación, o el otro), se rellena cada hueco `{{n}}` a mano, se ve cómo la leerá y se envía con un clic (nunca con Intro). **No se envía a un número que escribió BAJA o STOP** (esté la ventana abierta o cerrada), y el panel lo dice en vez de ofrecer el formulario. Una plantilla de **marketing** no sale en la lista: la clienta escribió primero, no aceptó recibir marketing.
- **En el hilo**, entre los mensajes, salen en pequeño los avisos que el sistema ya le envió (confirmaciones y recordatorios de sus citas por WhatsApp o por correo, y campañas de WhatsApp) para saber a qué responde. Solo la línea que guardó el historial (el asunto del correo, o el mensaje de WhatsApp tal como salió, que es lo mismo que ya ve una administradora en el historial de la reserva) o el nombre de la campaña; nunca lo que ella escribió ni los datos internos del envío. En la **ficha del contacto** hay un enlace «Abrir su conversación de WhatsApp» (solo administradoras, y solo si tiene conversación).
- **Aviso por correo**: un cron nuevo, `/api/cron/whatsapp-inbox`, cada 5 minutos. Si una clienta lleva **15 minutos o más** sin respuesta y el centro está abierto (08:00 a 17:00, hora de Canarias), manda **un** correo a `info@essentiawellnessclub.com` con cuántas esperan, de quién y desde cuándo, y el enlace a la bandeja. **Nunca lleva el texto de los mensajes** y no va con copia oculta. Lo que entra de noche se avisa al abrir.
- **Archivos pendientes**: el mismo cron vuelve a copiar a nuestro almacén los archivos que no terminaron de copiarse (Meta da la dirección de descarga 5 minutos y guarda el archivo 7 días).
- **Retención**: el mismo cron **borra** las conversaciones cuyo último mensaje tiene más de **12 meses**, con sus mensajes y sus archivos.
- **Enviar una foto o un audio** (añadido el 2026-12-07, a petición de la dueña): el clip de la caja de respuesta elige el archivo y «Enviar» lo manda, dentro de las mismas 24 horas. Valen fotos JPG o PNG y audios MP3, M4A, AAC, AMR u OGG (Opus), de hasta 4 MB; una foto más pesada se reduce sola antes de salir. Lo escrito en la caja va como texto de la foto; un audio va sin texto. El archivo se guarda en el mismo almacén privado, en la carpeta de la conversación, y se borra con ella.
- **No entra en esta fase**: enviar vídeos o documentos, notas internas, asignar conversaciones, respuestas guardadas, el doble check azul en su WhatsApp, acceso para staff o partners, y el agente de IA (fase 2).

## 2. Orden

**A → B → C → D → E → F.** A, B y C pueden hacerse en cualquier momento antes del despliegue. El orden entre B y C no importa; ambos van **antes** de E.

| Paso                                                                     | Quién                                         |
| ------------------------------------------------------------------------ | --------------------------------------------- |
| Dar el visto bueno a cada paso de escritura (B, C, D, E)                 | **La dueña**                                  |
| Ejecutar los comandos de B y C (túnel SSH al servidor)                   | **Quien tenga acceso al servidor**            |
| Crear la plantilla (D) desde el panel                                    | **La dueña** o quien administre WhatsApp      |
| Desplegar (E)                                                            | Quien programa, con el «adelante» de la dueña |
| Probar con el móvil de la dueña (F) y mirar las pantallas del apartado 6 | **La dueña**                                  |

### A. Antes de tocar nada

1. **Una copia reciente.** La copia diaria cifrada del servidor deja la hora de la última completa en `/var/backups/essentia/LAST_OK`. Comprueba que es de hoy o de ayer:
   ```bash
   ssh root@189.105.45.236 cat /var/backups/essentia/LAST_OK
   ```
2. **El webhook de Meta**, en la aplicación del centro: en la configuración de WhatsApp, el campo **`messages`** tiene que estar marcado en la devolución de llamada (es el que ya trae los STOP). Nadie lo ha visto desde aquí.
3. **El túnel** (déjalo abierto en otra terminal mientras haces B y C):
   ```bash
   ssh -N -o ExitOnForwardFailure=yes -L 5433:127.0.0.1:5433 root@189.105.45.236
   ```
4. **Las variables** en la terminal donde vas a trabajar (las mismas que ya usas para las migraciones; las contraseñas con `/`, `+` o `=` van codificadas con `encodeURIComponent`). Nadie las pega en un chat:
   ```bash
   export TARGET_DATABASE_URL='postgresql://postgres:<contraseña de postgres, codificada>@127.0.0.1:5433/essentia'
   export TARGET_SUPABASE_URL='<la misma dirección que NEXT_PUBLIC_SUPABASE_URL en Vercel>'
   export SUPABASE_SERVICE_ROLE_KEY='<la clave de servicio>'
   export TARGET_SUPABASE_ANON_KEY='<la clave pública>'
   ```
   La migración se aplica como **`postgres`** (el dueño de las tablas de la web), no como `supabase_admin`.
5. **Que el nombre `whatsapp_messages` esté libre.** Hubo una tabla antigua con ese mismo nombre (el registro de avisos al equipo, migración `20260810`) que `20260814b_booking_events.sql` borró. Si por lo que fuera siguiera en el servidor, `CREATE TABLE IF NOT EXISTS` la dejaría como está y la migración fallaría en el primer índice (`column "conversation_id" does not exist`) y se desharía entera, sin dejar nada a medias. Compruébalo antes de aplicar (la primera vez tiene que salir vacío; después de aplicarla, la tabla ya existe, y es la nueva):
   ```sql
   SELECT to_regclass('public.whatsapp_messages');
   ```
   Si sale algo, **no apliques**: pásaselo a quien programa.

### B. Aplicar la migración (necesita tu visto bueno)

Desde la carpeta del repositorio:

```bash
psql "$TARGET_DATABASE_URL" -v ON_ERROR_STOP=1 -f insforge/migrations/20261207_whatsapp_inbox.sql
```

El archivo ya lleva su propio `BEGIN` y `COMMIT`: **no** le añadas `-1`/`--single-transaction`. Se puede repetir (crea lo que falta y reemplaza la función con la misma firma). Si falla, se deshace entera y no queda nada a medias.

**Compruébalo** con las consultas que trae el propio archivo al final de su cabecera (aquí, resumidas):

```sql
-- RLS activada en las dos tablas: esperado, las dos en true
SELECT relname, relrowsecurity FROM pg_class
WHERE relnamespace = 'public'::regnamespace
  AND relname IN ('whatsapp_conversations', 'whatsapp_messages');

-- Sin políticas: esperado, ninguna fila
SELECT tablename, policyname FROM pg_policies
WHERE schemaname = 'public' AND tablename IN ('whatsapp_conversations', 'whatsapp_messages');

-- Quién puede qué: esperado, anon y authenticated todo en false; service_role todo en true
SELECT r.rolname, t.relname,
       has_table_privilege(r.rolname, t.oid, 'SELECT') AS can_select,
       has_table_privilege(r.rolname, t.oid, 'INSERT') AS can_insert,
       has_table_privilege(r.rolname, t.oid, 'UPDATE') AS can_update,
       has_table_privilege(r.rolname, t.oid, 'DELETE') AS can_delete
FROM (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(rolname), pg_class t
WHERE t.relnamespace = 'public'::regnamespace
  AND t.relname IN ('whatsapp_conversations', 'whatsapp_messages')
ORDER BY 2, 1;

-- La función: esperado, anon y authenticated en false; service_role en true
SELECT r.rolname,
       has_function_privilege(r.rolname,
         'public.record_whatsapp_inbound(text, text, text, text, jsonb, text, text, uuid, timestamptz, text, boolean)',
         'EXECUTE') AS can_execute
FROM (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(rolname) ORDER BY 1;
```

Si algo no sale como dice «esperado», **no sigas**: pásaselo a quien programa.

**Después** (cambio en el repositorio, a cargo de quien programa): la primera línea de `insforge/migrations/20261207_whatsapp_inbox.sql`, `-- NOT APPLIED YET`, pasa a decir cuándo se aplicó, y el test que la fija (`app/lib/whatsapp/inbox/inbox-migration.test.ts`, la comprobación de la primera línea) se cambia a la vez.

### C. Crear el almacén privado (necesita tu visto bueno)

Primero **en seco** (no abre ninguna conexión: solo dice qué haría):

```bash
bun scripts/whatsapp-inbox/create-bucket.ts
```

Después, de verdad:

```bash
bun scripts/whatsapp-inbox/create-bucket.ts --apply
```

Hace esto, y falla (con salida distinta de 0 y un `FAILED:` por cada cosa mal) si algo no se cumple:

1. Crea el almacén `whatsapp-media` **privado**, con un máximo de 25 MiB por archivo (el límite de la web), o, si ya existe, lo vuelve a dejar privado. Lo lee de vuelta y se niega a seguir si no es privado.
2. Con la **clave de servicio**, lo que hará la web: sube un archivo de prueba, lo lee, pide una dirección firmada de 60 segundos, lo abre con ella sin ninguna clave y lo borra.
3. Con la **clave pública**: intenta subir y listar, y las dos cosas **tienen que ser rechazadas**. Si una política suelta de `storage.objects` lo permitiera, aquí se vería.

Se niega a correr si la dirección contiene «insforge», si falta una de las tres variables o si la clave pública es la de servicio. No imprime ninguna clave. Si dejara un archivo de prueba (carpeta `__bucket_probe__/`), lo dice y hay que borrarlo a mano.

**Lo que este script NO ha podido comprobar**: nunca se ha ejecutado contra el servidor real (solo contra una simulación de la API de Storage). Si la imagen de Storage del servidor contesta algo distinto de lo que esperan estas pruebas, saldrá como un `FAILED:` y se mirará qué contestó.

**Copias de seguridad.** La copia diaria del servidor guarda la base `essentia` entera **y el directorio de datos del almacenamiento de archivos** (`scripts/ops/essentia-backup.sh`), así que el almacén nuevo debería entrar sin tocar nada. **No está comprobado**: tras la primera foto real, haz una vez la prueba de restauración (`scripts/ops/backup-restore-test.sh`) y mira que el archivo está. Las copias se rotan (diarias 14 días, domingos 70, fuera del servidor 35), así que lo que borra la retención sigue unas semanas en copias cifradas; la política de privacidad lo dice.

### D. La plantilla de «seguimos por aquí» (necesita tu visto bueno; Meta tarda en revisarla)

Sin ella, una clienta que escribió el viernes por la tarde y a la que se contesta el lunes **no se puede responder** desde la bandeja. Crea **una plantilla en español y otra en inglés con el mismo nombre**, desde Ajustes › Plantillas de WhatsApp › Nueva plantilla (o la que lleve a `/dashboard/settings/whatsapp-templates/new`):

| Campo                   | Español                                                                                                             | Inglés                                                                                                                     |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Nombre                  | `seguimiento_conversacion`                                                                                          | `seguimiento_conversacion`                                                                                                 |
| Idioma                  | Español                                                                                                             | Inglés                                                                                                                     |
| Categoría               | **Utilidad**                                                                                                        | **Utilidad**                                                                                                               |
| Cuerpo                  | `Hola {{1}}, hemos leído tu mensaje sobre {{2}}. Responde a este mensaje y seguimos por aquí con lo que necesites.` | `Hi {{1}}, we have read your message about {{2}}. Reply to this message and we will carry on here with whatever you need.` |
| Ejemplo {{1}}           | `Ana`                                                                                                               | `Ana`                                                                                                                      |
| Ejemplo {{2}}           | `tu cita del viernes`                                                                                               | `your Friday appointment`                                                                                                  |
| Cabecera, pie y botones | ninguno                                                                                                             | ninguno                                                                                                                    |

Reglas que ya cumple el texto: un hueco no puede ir ni al principio ni al final del cuerpo, los huecos son `{{1}}`, `{{2}}` seguidos, y Meta pide un ejemplo por hueco. En la bandeja, `{{1}}` es el nombre de la clienta y `{{2}}` una frase corta («tu cita del viernes»): cada hueco es una sola línea, sin saltos.

**Qué puede pasar y qué hacer:**

- **Meta puede rechazarla o recategorizarla** (de utilidad a marketing) si el hueco `{{2}}` le parece un mensaje entero o una promoción. Una de marketing **no sale** en la lista de la bandeja (es la regla del apartado 1). Si pasa: edita el texto con un hueco más corto o más concreto y vuelve a enviarla; no se cambia la categoría a mano.
- **Hasta que se aprueba no sale en la bandeja.** El estado llega por el webhook de Meta y, si no llegara, el cron de plantillas lo trae cada hora (y se refresca solo al abrir la tarjeta de plantillas en Ajustes). Cuenta con **hasta una hora** desde que Meta la apruebe.
- **Cada envío de plantilla lo cobra Meta** según su categoría y el país de la clienta. El texto libre dentro de las 24 horas no cuesta.

### E. Desplegar (necesita tu «adelante»)

Con B y C hechos y la plantilla enviada (no hace falta que ya esté aprobada), se fusiona `feat/whatsapp-inbox` y se despliega como siempre. Al desplegar:

- **Vercel registra el cron nuevo** (`/api/cron/whatsapp-inbox`, cada 5 minutos). Compruébalo en el proyecto de Vercel, pestaña de Cron Jobs: debe salir junto a los demás. Los crons se llaman con `CRON_SECRET` y tienen un minuto como máximo.
- Con el mantenimiento activado (`MAINTENANCE_MODE`), el cron responde 503 como los otros; los webhooks de Meta siguen abiertos.
- Hasta que se despliega, el webhook antiguo sigue sin guardar nada: **lo que escriban las clientas antes del despliegue no se guarda** (Meta no lo reenvía una vez contestado).

### F. Probar con el móvil de la dueña

Tu número tiene que estar en la web como contacto (para ver el enlace a la ficha y los consentimientos). Con el centro **abierto** (08:00 a 17:00 en Canarias):

| Haz esto                                                                                  | Debe pasar                                                                                                                                                                                                             |
| ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Escribe un texto al número del centro desde tu móvil                                      | En `/dashboard/whatsapp` sale la conversación con tu nombre (el de tu ficha, o el de tu perfil de WhatsApp), el contador del menú sube y suena el aviso (si el sonido está activado en el panel)                       |
| Manda una **foto**, un **audio** y un **documento**                                       | Se ven en el hilo (la foto y el audio dentro; el documento se abre o se descarga). **Si un archivo sale como «no se ha podido guardar»**, mira el registro de Vercel: dice qué dirección de Meta rechazó (ver abajo)   |
| Responde desde el panel con texto                                                         | Te llega al móvil; en el hilo pasa de «enviado» a «entregado» y «leído»                                                                                                                                                |
| Deja pasar **15 a 20 minutos** sin contestar (otro mensaje tuyo)                          | Llega **un** correo a `info@` con asunto «WhatsApp: 1 conversación sin responder», tu nombre, desde cuándo y el enlace. **Sin el texto de tu mensaje**                                                                 |
| Contesta y vuelve a escribir y a esperar                                                  | Otro correo, porque contestar borra el aviso anterior. Mientras no contestas no llegan más                                                                                                                             |
| Escribe «BAJA» (o STOP) desde tu móvil                                                    | El hilo lo muestra; en la ficha, «Baja por WhatsApp». **Responder con texto libre sigue funcionando dentro de las 24 horas** (escribió ella), pero **«Responder con una plantilla» dice que el número se dio de baja** |
| **Después de la prueba de BAJA, vuelve a dejar tu número como estaba**                    | En tu ficha, **«Quitar de la lista de bajas»**. Sin eso tu número queda sin recibir avisos ni campañas                                                                                                                 |
| Espera **más de 24 horas** desde tu último mensaje (o escribe un viernes y mira el lunes) | La caja cambia: explica que ya no se puede escribir libre y ofrece «Responder con una plantilla» (cuando la plantilla ya esté aprobada). Envíala: te llega la plantilla, y el hilo la marca como «Plantilla»           |
| Con el centro **cerrado** (por la noche), escribe y deja pasar más de 15 minutos          | **No llega ningún correo de noche**; llega uno en el primer cron después de las 08:00                                                                                                                                  |

**Lo que nadie ha visto con Meta de verdad** (el código se escribió con Meta simulado; la primera prueba real lo comprueba):

- Las **direcciones de descarga de archivos**: la lista de sitios permitidos es cerrada (`lookaside.fbsbx.com` y los de Facebook y su CDN) y se escribió con la documentación de Meta, sin ver una dirección real de esta cuenta. Un sitio que no esté en la lista **deja ese archivo sin copiar** y el registro dice qué sitio fue. Ampliar la lista es una decisión que se toma viendo ese sitio, nunca con un patrón.
- El **formato del hash** que Meta manda con cada archivo (se aceptan hexadecimal, base64 y base64url).
- Si una **reacción** (un pulgar sobre un aviso) abre la ventana de 24 horas: el código supone que no (se guarda y se ve, pero no cuenta como sin leer, no abre una espera y no reabre la conversación).
- Si Meta acepta ya el cambio de **categoría** de la plantilla sin avisar: se ve en su estado, no en el código.

## 3. Marcha atrás

- **Volver atrás el código es seguro**: el webhook antiguo vuelve a no guardar nada, las tablas y el almacén se quedan, el cron deja de existir. Lo que llegó mientras tanto no se recupera.
- **Quitar la migración** (el bloque `ROLLBACK` al final del archivo) necesita que el código nuevo ya no esté, y **pierde todas las conversaciones**: expórtalas antes si importan. El almacén se vacía y se quita aparte (Studio o la API de Storage; el script no lo hace).
- **El cron** se puede parar quitando su entrada de `vercel.json` y desplegando; la retención solo borra con ese cron.

## 4. Privacidad y datos (lo que dice la política, revisada el 2026-12-07)

Lo que la bandeja guarda y por qué, para que la política de privacidad lo diga igual:

- **Qué**: los mensajes que la clienta escribe al número del centro (texto, y fotos, audios, vídeos y documentos), su número, el nombre de su perfil de WhatsApp, y lo que le contesta el equipo (texto y plantillas), con sus estados de entrega. Una clienta puede contar cosas de su salud por su cuenta: por eso el acceso es solo de administradoras, el equipo no debe **pedir** datos de salud por WhatsApp, y la política le pide a ella que no los envíe por ese canal.
- **Dónde**: nuestro servidor propio (VPS en París, dentro del EEE); los archivos, en un almacén privado del mismo servidor. **Meta** solo transporta los mensajes (es el canal de WhatsApp, como encargado del tratamiento) y guarda los archivos recibidos 7 días (documentación de Meta, leída el 2026-12-07; el primer borrador decía 30).
- **Quién lo lee**: administradoras, desde el panel. El correo de aviso lleva nombres y recuentos, nunca el texto.
- **Cuánto**: 12 meses desde el último mensaje de la conversación; después se borra todo, archivos incluidos. Las copias de seguridad cifradas lo conservan hasta que rotan.
- **Una petición de supresión** de una persona **no tiene todavía una vía en el panel** para borrar una sola conversación antes de los 12 meses: se hace a mano en la base (pídeselo a quien programa; hay un mes para contestar). Es una carencia anotada.
- **Recomendado**: poner el enlace a la política de privacidad en el perfil de WhatsApp Business del centro (campo de sitio web o descripción), para que quien escribe la tenga a mano.

## 5. Si algo falla

| Síntoma                                                 | Qué mirar                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| No entra nada en la bandeja                             | `/api/health`; que la migración está aplicada (B); el registro del webhook en Vercel. El webhook responde siempre 200 a Meta aunque no pueda guardar: el error está en el registro, no en Meta                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Un archivo sale «descargando» para siempre              | El cron lo reintenta cada 5 minutos con tope de tiempo; si Meta ya no lo tiene (lo guarda 7 días) pasa a «no se ha podido guardar». Los archivos «descargando» y «no se ha podido guardar» tienen un botón **Reintentar** en el hilo, que vuelve a pedir la copia al momento (`POST /api/dashboard/whatsapp/media/<id>/retry`, solo administradoras). El cron solo reintenta los «descargando»: uno «no se ha podido guardar» (un host que no está en la lista, un hash que no coincide, un archivo que Meta ya no tiene) no se reintenta solo, y es lo que pasaría con la primera foto real si mis suposiciones sobre Meta fallan, así que pulsa el botón antes de que pasen 7 días |
| No llega el correo de 15 minutos                        | Que el centro estaba abierto; que `RESEND_API_KEY` está puesta (sin ella no se envía ni se marca nada); que el cron figura en Vercel; la respuesta del cron (solo recuentos) en su registro                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Llegan correos repetidos                                | No debería: se marca la espera antes de enviar. Si pasara, dilo con la hora                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| «Responder con una plantilla» no ofrece ninguna         | Que está **aprobada**, es de **utilidad**, tiene versión en el idioma de la conversación y no tiene un botón con variable. La tarjeta de plantillas de Ajustes dice por qué una no es enviable                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| «No se ha podido enviar», «No sabemos si le ha llegado» | El mensaje queda en el hilo con el motivo de Meta. Con «no sabemos si le ha llegado» **no se reenvía solo**: mira el hilo y, si no está, vuelve a enviarlo a mano                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
