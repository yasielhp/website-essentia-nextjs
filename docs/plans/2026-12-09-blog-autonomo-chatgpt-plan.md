# Blog autónomo desde ChatGPT — plan (2026-12-09)

Petición del dueño: que ChatGPT pueda investigar, redactar, ilustrar, optimizar, publicar y analizar los artículos del blog (12 bilingües al mes, zona Atlantic/Canary) a través del servidor MCP, sin intervención humana en el funcionamiento habitual, con permisos limitados al blog, registro, historial, límites, interruptor de emergencia y marcha atrás.

Este documento es un PLAN. **Estado (2026-12-10): la fase 1 está construida en la rama `blog/fase-1`** (sin fusionar ni desplegar; la migración aditiva está APLICADA en el VPS desde el 2026-12-10 y la de cierre NO): ver «Estado de la fase 1» al final. Las fases 0 y 2 a 6 no están construidas.

---

## 0. Lo que hay hoy (leído en el código, `main` = 963fd19d)

- **Servidor MCP** en `/api/mcp` (`app/api/[transport]/route.ts`), con OAuth 2.1 propio (`app/lib/oauth/*`, tablas `oauth_clients`, `oauth_codes`, `oauth_tokens`). Scopes: `mcp:read` (obligatorio en TODA llamada) y `blog:write`. Cada herramienta se registra con `defineTool` detrás de los roles de `TOOL_ACCESS` (`app/lib/mcp/access.ts`: admin y staff; partner no conecta).
- **Ocho herramientas de blog** (`tools/blog.ts`): categorías (listar, crear, editar), artículos (listar, leer, crear borrador, editar, listar borradores). NINGUNA publica, programa, despublica ni sube imágenes: `status` y `published_at` no son entradas.
- **`blog_posts` ya es bilingüe**: `title`/`title_es`, `slug`/`slug_es`, `excerpt`/`excerpt_es`, `content`/`content_es` (Markdown), SEO por idioma (`seo_title`, `seo_description`, `_es`), `cover_image_url`, `seo_og_image_url`, `category_id`, `status` (`draft`/`published`), `published_at`, `author_id` → `profiles`.
- **El panel escribe `blog_posts` DESDE EL NAVEGADOR** (`dashboard/blog/new/page.tsx`, `blog/[id]/page.tsx`: insert, update, publicar y borrar con el cliente del navegador y RLS). No hay historial de cambios ni registro de quién hizo qué.
- **Subida de imágenes**: `POST /api/blog/upload` (solo equipo): `sharp` → WebP de 1200 px como máximo, calidad 82, bucket público `blog`. No hay texto alternativo guardado: la portada usa el título como `alt`.
- **Página pública** (`blog/[slug]/page.tsx`): ISR de 1 h más revalidación al guardar (`revalidateBlogPaths`), `canonical` y `hreflang` (en, es, x-default), JSON-LD `BlogPosting` con el autor solo por nombre. Los sitemaps incluyen los artículos con su alternativa de idioma (`lastModified` = fecha de publicación, no de edición).
- **Campañas**: existe el disparador `new_blog_post` (`app/lib/campaigns/automations.ts`). Si hay una campaña activa de ese tipo, cada artículo publicado manda un correo a los suscriptores. Con 12 artículos al mes serían 12 correos al mes.

Fallos que ya existen y afectan a esto (ver también la parte de correcciones):

- El JSON-LD apunta el logo del editor a `/logo.webp`, que da **404 en producción** (comprobado con `curl`).
- `update_blog_post` deja cambiar el slug de un artículo publicado sin redirección: el enlace antiguo queda en 404.
- Varias herramientas devuelven el texto de error de la base de datos al asistente.

---

## 1. Lo que hay que saber antes de prometer «sin intervención humana»

1. **ChatGPT y las acciones de escritura.** Con conectores MCP propios, ChatGPT enseña la llamada y pide confirmación antes de una acción que escribe. No he encontrado una fuente oficial que confirme que una **tarea programada** de ChatGPT pueda ejecutar herramientas de escritura de un conector propio sin que nadie esté delante. Las fuentes que hay se contradicen y dependen del plan de ChatGPT (Plus/Pro frente a Business/Enterprise). **Hay que probarlo con una herramienta mínima antes de construir todo** (fase 0).
   - Por eso el diseño NO depende de que ChatGPT esté conectado a la hora de publicar: **la publicación programada la hace nuestro servidor** (un cron). ChatGPT prepara y programa los artículos por lotes (en una tarea programada si funciona, o en una conversación semanal si no). El servidor publica a su hora aunque ChatGPT no esté.
2. **Salud.** En la reunión del 2026-12-07 quedó que el centro no puede hablar de salud («fuera salud con presencia»), y la lista de frases de salud prohibidas (fase 1.3 de las correcciones) sigue sin aprobar. Un texto escrito por una IA sobre bienestar, drenaje o terapia intravenosa puede hacer, sin querer, una afirmación sanitaria que la publicidad sanitaria española no permite. Es el mayor riesgo de publicar sin revisión.
3. **Reglamento europeo de IA (art. 50).** El texto generado por IA y publicado para informar al público debe decir que lo es, SALVO que haya pasado por revisión humana y alguien tenga la responsabilidad editorial. Publicar en automático sin revisión obliga a poner un aviso en cada artículo. (Interpretación mía, no de abogado: confirmarlo con el abogado que ya tiene pendiente la revisión legal.)
4. **«Autoría real y verificable».** Firmar con el nombre de una profesional un texto que ella no ha leído es engañoso, y Google lo penaliza en temas de salud y bienestar. La firma debe ser de una persona real que revisa, o del equipo (organización) con el aviso de IA.
5. **Imágenes generadas.** Fotos realistas de «clientas» o de tratamientos que no ocurrieron rozan lo engañoso. Propuesta: estilo ilustrativo o de bodegón, sin personas reconocibles ni material médico, y una línea «Imagen ilustrativa generada con IA».
6. **La base de datos es una sola.** Una preview de Vercel escribe en la base de producción: una «prueba» de publicación en preview es una publicación real.

**Recomendación:** empezar con **aprobación humana de un clic** (el asistente lo hace todo y deja el artículo «pendiente de aprobar»; el dueño o quien firme pulsa «Aprobar» en el panel, y el servidor lo publica a su hora). Cuando el dueño confíe en la calidad, se apaga la aprobación en Ajustes y queda autónomo (con el aviso de IA). Es una decisión del dueño (sección 9).

---

## 2. Arquitectura recomendada

- **Un solo módulo de servidor escribe el blog** (`app/lib/blog/`), como ya se hizo con los tipos de sesión: lo usan las herramientas MCP, el panel (que deja de escribir desde el navegador) y el cron. Así la validación, el historial, el registro, los límites y el interruptor valen para todos los caminos.
  - `validate.ts` (puro): lista de comprobación de publicación.
  - `save.ts`: crear y editar.
  - `publish.ts`: publicar, despublicar, programar.
  - `media.ts`: generar, subir, convertir.
  - `audit.ts`: registro.
  - `automation.ts`: interruptor y límites.
- **El historial lo escribe la base de datos** (trigger en `blog_posts`). Así ningún camino, ni uno futuro, puede cambiar un artículo sin dejar versión.
- **El cron publica lo programado**: `/api/cron/blog-publish` cada 5 minutos.
  - Hace un update condicional `status = 'scheduled' AND scheduled_at <= now()`.
  - Antes valida otra vez y respeta el interruptor y los topes.
  - Si falla, el artículo sigue programado, se apunta el motivo y se avisa por correo a la oficina.
- **Imágenes en el servidor**: ChatGPT no puede subir archivos binarios por MCP de forma razonable (irían en base64 dentro del mensaje). El servidor genera la imagen con un proveedor, la convierte y la guarda.

---

## 3. Datos (una migración aditiva, aplicada antes del despliegue con el OK del dueño)

En `blog_posts` (columnas nuevas):

- `status` admite además `scheduled` y `pending_review`.
- `scheduled_at timestamptz`.
- `cover_alt`, `cover_alt_es`: textos alternativos.
- `author_ref`: referencia a `blog_authors`.
- `ai_assisted boolean`.
- `reviewed_by`, `reviewed_at`.
- `request_id text UNIQUE`: idempotencia, para que un reintento no duplique.
- `last_error text`.

Tablas nuevas:

- **`blog_authors`**: nombre, slug, cargo es/en, biografía es/en, credenciales, foto, enlaces verificables (`same_as`), perfil vinculado opcional, activo. Es la firma pública, separada de la cuenta que conecta el asistente.
- **`blog_post_revisions`**: copia completa del artículo en cada cambio y en el borrado, con versión, acción, quién y cuándo. La escribe un trigger.
- **`blog_audit_events`**: cada acción, con fecha, persona, cliente OAuth, canal (`mcp`, `panel`, `cron`), acción, artículo, resultado y detalle sin datos personales.
- **`blog_media`**: cada imagen con clave de almacenamiento, URL pública, medidas, peso, alt es/en, origen (`generated`/`uploaded`), prompt, modelo, coste, `request_id` único, estado del trabajo (`queued`, `running`, `done`, `failed`) y quién la creó.
- **`integration_api_keys`**: la clave del proveedor de imágenes (y la cuenta de servicio de Google), SELLADA con el mismo cifrado que la clave de Anthropic (`key-cipher.ts`). Las guarda un administrador desde una pantalla, no Vercel (decisión del dueño para la clave del agente).

Interruptor y topes en `app_settings.blog_automation` (escrito solo por `app-settings.ts`):
`{ enabled, requireApproval, maxPerDay, maxPerMonth, maxImagesPerMonth, imageBudgetCentsPerMonth }`.

Todas las tablas nuevas siguen las reglas del repositorio:

- RLS activado y sin políticas.
- `REVOKE INSERT, UPDATE, DELETE` a `anon` y `authenticated`.
- Permisos explícitos a `service_role`, sin DELETE donde no haga falta.
- Una prueba en PGlite.

---

## 4. Permisos: el conector de ChatGPT solo ve el blog

Hoy cualquier conexión de una cuenta de equipo ve TODAS las herramientas de su rol: reservas, contactos y, para un administrador, dinero y campañas. Para cumplir «sin permisos sobre pagos, reservas ni datos de clientes»:

- **Scopes nuevos**: `blog:read`, `blog:write`, `blog:media`, `blog:publish`, `blog:schedule`, `blog:analytics`. Las herramientas que no son del blog pasan a exigir `crm:read`.
  - Los tokens actuales con `mcp:read` se leen como `crm:read`, para no romper las conexiones que ya existen.
  - El handler deja de exigir `mcp:read` en todas las llamadas: cada herramienta exige el suyo.
- **La pantalla de autorización** (`/oauth/authorize`, que es nuestra) deja elegir qué se concede, con un preajuste «Solo blog». La conexión de ChatGPT para el blog se autoriza con «Solo blog»: aunque la cuenta sea de administrador, ese token no puede llamar a ninguna herramienta de reservas, contactos, finanzas, cupones ni campañas.
- **Anotaciones MCP** en cada herramienta: `readOnlyHint`, `destructiveHint` e `idempotentHint`. ChatGPT las usa para decidir cuándo pedir confirmación.
- **Tras el despliegue hay que actualizar el conector en ChatGPT**, porque cambian los scopes: hay que volver a autorizar. Las conexiones antiguas siguen funcionando hasta que se revoquen.

---

## 5. Herramientas MCP (nuevas o cambiadas)

| Herramienta                                     | Scope          | Qué hace                                                                                                                                                                                                     |
| ----------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `list_blog_authors`                             | blog:read      | Firmas disponibles (id, nombre, cargo).                                                                                                                                                                      |
| `get_blog_automation_status`                    | blog:read      | Interruptor, aprobación, topes usados en el mes, imágenes y gasto.                                                                                                                                           |
| `create_blog_draft` (cambia)                    | blog:write     | Añade `author_id`, `cover_alt`/`_es` y `request_id`. Antes de crear busca duplicados por slug, título normalizado y `request_id`.                                                                            |
| `update_blog_post` (cambia)                     | blog:write     | Igual que hoy, pero NO cambia el slug de un artículo publicado. Deja versión en el historial.                                                                                                                |
| `validate_blog_post`                            | blog:read      | Pasa la lista de publicación sin publicar y devuelve qué falta, por idioma.                                                                                                                                  |
| `generate_blog_image`                           | blog:media     | Recibe instrucciones visuales, estilo, formato, alt es/en, `request_id` y, opcional, el artículo y si va de portada. Crea el trabajo y espera hasta unos 40 s; si no ha acabado, devuelve el id del trabajo. |
| `get_blog_image`                                | blog:media     | Estado y URL del trabajo.                                                                                                                                                                                    |
| `upload_blog_image`                             | blog:media     | Recibe una URL `https`, alt es/en y `request_id`. El servidor la descarga con protecciones: solo https, solo IP pública, 8 MB como máximo, tipo comprobado por los bytes. Luego la convierte.                |
| `set_blog_cover`                                | blog:media     | Pone una imagen de `blog_media` como portada y Open Graph.                                                                                                                                                   |
| `publish_blog_post`                             | blog:publish   | Valida, mira el interruptor y los topes, y publica ya (o la deja pendiente si hay aprobación). Es idempotente.                                                                                               |
| `schedule_blog_post`                            | blog:schedule  | Recibe fecha y hora locales y zona (por defecto `Atlantic/Canary`). Valida ahora y otra vez al publicar, y cuenta para los topes.                                                                            |
| `unschedule_blog_post`                          | blog:schedule  | Vuelve a borrador.                                                                                                                                                                                           |
| `unpublish_blog_post`                           | blog:publish   | Retira un artículo (motivo obligatorio), lo saca del sitemap y revalida.                                                                                                                                     |
| `list_blog_revisions` y `restore_blog_revision` | blog:publish   | Volver a una versión anterior.                                                                                                                                                                               |
| `get_blog_analytics`                            | blog:analytics | Datos de GA4 por artículo (vistas, usuarios, tiempo de interacción, hasta 90 días). GA4 solo cuenta a quien acepta cookies, así que los números se quedan cortos.                                            |
| `get_blog_seo_report`                           | blog:analytics | Search Console: clics, impresiones, CTR y posición por página y consulta de los artículos, y la inspección de una URL (si está indexada).                                                                    |

**Lista de publicación** (`validate.ts`, la misma para el panel, el MCP y el cron):

- Los dos idiomas completos: título, slug, extracto, contenido y SEO dentro de 65 y 155 caracteres.
- Categoría.
- Firma activa.
- Portada con alt es/en.
- Enlaces internos que existen (contra la lista de rutas del sitemap y los artículos publicados).
- Sin duplicado.
- Sin frases prohibidas de salud (la lista de la fase 1.3, cuando el dueño la apruebe).
- Sin HTML peligroso (el Markdown ya pasa por `sanitize-html`).

---

## 6. Imágenes

- **Proveedor**: recomiendo la API de imágenes de OpenAI, ya que el dueño trabaja con ChatGPT. Hace falta su propia clave de API (no vale la suscripción de ChatGPT). El coste es de céntimos por imagen; el modelo y el precio exactos se comprueban al construir (cambian a menudo). Alternativa: Google (Imagen o Gemini).
- **Proceso**:
  1. Generar en horizontal.
  2. Con `sharp`, sacar la portada en WebP (1600 px y 800 px, calidad unos 80, sin metadatos) y la imagen Open Graph en JPEG de 1200×630, porque algunas redes no leen WebP en la vista previa.
  3. Guardar con nombre único en el bucket `blog`, con caché de un año (el nombre no se reutiliza nunca).
- **URLs en el dominio de la web**: servir las imágenes como `https://www.essentiawellnessclub.com/media/blog/...` con una reescritura de Next hacia el almacenamiento. Así son permanentes aunque cambie el servidor de Supabase, y Google Imágenes las asocia a la web.
- **Guía de estilo fija** delante de cada prompt: paleta de la marca, sin texto dentro de la imagen, sin personas reconocibles, sin agujas ni material médico, sin «antes y después». El prompt se guarda para auditoría.
- **Topes**: imágenes por día y por mes, y presupuesto mensual. Cada generación apunta su coste. Al llegar al tope, la herramienta se niega con un mensaje claro.
- **Privacidad**: el prompt no lleva datos de personas. Aun así, añadir el proveedor a la lista de encargados de la política de privacidad.

---

## 7. SEO bilingüe: comprobar y arreglar

Ya bien: `canonical`, `hreflang` (en, es, x-default), sitemaps con alternativas, `noindex` solo donde toca.

Arreglar:

- **Logo del JSON-LD.** Hoy apunta a `/logo.webp`, que da 404. Ponerlo a un logo que exista (PNG o SVG de al menos 112 px).
- **JSON-LD del artículo.** Añadir:
  - `dateModified` e `inLanguage`.
  - La imagen como `ImageObject` con medidas.
  - El autor con `url` a su página, `jobTitle` y `sameAs`.
- **Páginas de autor**, `/blog/autor/<slug>` y `/es/blog/autor/<slug>`, con biografía y credenciales. Es lo que hace la firma verificable.
- **`alt` de la portada** desde `cover_alt` y `cover_alt_es`, no desde el título.
- **Sitemap.** `lastModified` = fecha de edición, no de publicación.
- **Despublicar.** El artículo da 404, sale del sitemap y se revalida.
- **Slug publicado.** No se cambia.
- **Pruebas.** Que los metadatos de las dos versiones tengan canonical, hreflang y sean indexables. Tras la primera publicación real, comprobarlo en producción con `curl` y en Search Console.

---

## 8. Seguridad y control

- **Registro**: toda acción (MCP, panel y cron) va a `blog_audit_events`. Habrá una vista en el panel, solo para administradores.
- **Historial y marcha atrás**: hay versión de cada cambio, despublicar con un clic y restaurar una versión.
- **Duplicados**: `request_id` único, slugs únicos y aviso si el título normalizado coincide con otro artículo.
- **Validación** antes de publicar (sección 5), repetida en el cron.
- **Topes**: publicaciones por día y por mes (propuesta: 1 al día y 16 al mes, para tener margen sobre 12), imágenes y presupuesto.
- **Errores y reintentos**:
  - Cada escritura lleva `request_id`, y un reintento devuelve el mismo resultado.
  - El cron reintenta lo que falló en la siguiente pasada.
  - Nunca se publica dos veces: el update es condicional.
- **Interruptor de emergencia**: una tarjeta en Ajustes. Apagado:
  - Las herramientas de publicar, programar y generar imágenes se niegan.
  - El cron no publica.
  - Lo programado se queda esperando.
  - La lectura y los borradores siguen funcionando.
- **Correo a suscriptores**: decidir si cada artículo dispara la campaña `new_blog_post` o si se manda un resumen mensual.

---

## 9. Decisiones del dueño

**Tomadas el 2026-12-09:** aprobación humana de un clic al principio (se apaga en Ajustes cuando el dueño confíe); firma de una profesional real que revisa cada artículo (página de autora con biografía y credenciales); imágenes con OpenAI (clave de API propia, guardada sellada por un administrador en Ajustes). Pendientes: 4 a 7.

1. ¿Aprobación humana de un clic al principio, o autónomo desde el primer día con aviso de IA en cada artículo?
2. ¿Quién firma? Una profesional real que revisa (con biografía y credenciales), o «Equipo Essentia» con aviso de IA.
3. ¿Proveedor de imágenes? OpenAI (recomendado), Google, o sin generación (solo subir).
4. Acceso a Google: añadir una cuenta de servicio como usuario de lectura en Search Console y en GA4 (lo hace el dueño; le paso los pasos).
5. ¿Cada artículo manda correo a los suscriptores, un resumen mensual o nada?
6. La lista de frases de salud prohibidas (fase 1.3), que el validador necesita.
7. Topes: 1 al día y 16 al mes; imágenes 40 al mes; presupuesto de imágenes 10 € al mes.

---

## 10. Fases

| Fase | Contenido                                                                                                                                                                                                 | Días  |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| 0    | Prueba con ChatGPT: una herramienta de escritura mínima y una tarea programada. ¿Pide confirmación? ¿Corre sin nadie? Decisiones de la sección 9.                                                         | 0,5–1 |
| 1    | Migración, módulo único `app/lib/blog/*`, el panel deja de escribir desde el navegador, historial (trigger), registro, interruptor y topes en Ajustes, firmas.                                            | 3     |
| 2    | Scopes nuevos y pantalla de autorización «Solo blog». Validar, publicar, programar, despublicar y restaurar. Cron de publicación. Aprobación de un clic en el panel.                                      | 2–3   |
| 3    | Imágenes: subir desde URL, generar (clave sellada, trabajos, topes), conversión, `/media/blog`, portada y Open Graph.                                                                                     | 2–3   |
| 4    | SEO: logo, JSON-LD, páginas de autor, alt, sitemap.                                                                                                                                                       | 1     |
| 5    | Analítica: GA4 y Search Console con la cuenta de servicio.                                                                                                                                                | 1–2   |
| 6    | Prueba completa con ChatGPT: un artículo real aprobado por el dueño, su imagen, programado y publicado por el cron, y comprobación en producción (canonical, hreflang, sitemap, JSON-LD, Search Console). | 1     |

Total aproximado: **10 a 13 días de trabajo**. Cada fase va a preview y sube a `main` solo con el «adelante» del dueño. Las migraciones se aplican antes del despliegue y con su OK.

---

## Estado de la fase 1 (2026-12-10, rama `blog/fase-1`)

Construida y probada con tests, lint y build. **No fusionada, no desplegada, ninguna migración aplicada.** Nadie ha abierto un navegador ni tocado la base viva. El detalle técnico está en CLAUDE.md, «Blog (phase 1)».

**Hecho:**

- **Un solo módulo escribe el blog** (`app/lib/blog/`): `posts.ts`, `categories.ts`, `authors.ts`, `audit.ts` y `automation.ts`, todos a través de `door.ts` (`asBlogCall`: rol antes de nada, plazo de 8 s, errores como claves y nunca el texto de la base, una línea de registro por llamada y las escrituras firmadas para el historial). Los nombres de archivo no son exactamente los de la sección 2 (`save.ts` es `posts.ts` + `categories.ts`; `validate.ts`, `publish.ts` y `media.ts` llegan con las fases 2 y 3).
- **El panel deja de escribir desde el navegador**: entradas, categorías y firmas se guardan con Server Actions (`app/actions/blog.ts`). Las lecturas del panel siguen en el navegador. Desaparece la acción pública `revalidateBlog`.
- **Historial por trigger** (`blog_post_revisions`): copia completa en cada alta, cambio y borrado, con versión, quién y canal (`panel`, `mcp`, `cron`, `service`, `browser`, `database`), y una copia `baseline` de cada artículo existente al aplicar la migración.
- **Registro** (`blog_audit_events`): una línea por acción, con persona, rol, cliente OAuth, canal, acción, objetivo, resultado, motivo y un detalle sin datos personales (nombres de campos, slugs, estados).
- **Interruptor y topes en Ajustes** («Automatización del blog», solo administradores), en `app_settings.blog_automation`. Valores propuestos: apagado, aprobación de un clic activada, 1 al día, 16 al mes, 40 imágenes y 10 € de imágenes al mes. **Nada lo hace cumplir todavía** (no hay herramientas de publicar ni de imágenes); la fase 2 debe leerlo con `readBlogAutomationEffective`, que da «apagado» si no se puede leer.
- **Firmas** (`blog_authors`): pantalla para administradores en `/dashboard/blog/authors`; una entrada lleva su firma (`author_ref`) desde el panel y desde `create_blog_draft`/`update_blog_post` (`author_id`, solo firmas activas). Herramienta nueva `list_blog_authors`. Textos alternativos de la portada (`cover_alt`, `cover_alt_es`) en el panel y en las herramientas (la página pública los usará en la fase 4).
- **Correcciones de la sección 0**: `update_blog_post` ya no cambia el slug de un artículo publicado (tampoco el panel: hay que despublicarlo antes); las herramientas de escritura ya no devuelven el texto de error de la base; `create_blog_draft` admite `request_id` (un reintento devuelve el mismo borrador).

**Migraciones (orden):**

1. `insforge/migrations/20261210_blog_phase1.sql` (aditiva): **antes** del despliegue. El código en producción la ignora y sus escrituras desde el navegador siguen funcionando (y dejan historial).
2. `insforge/migrations/20261210_blog_close_browser_writes.sql` (cierre): **después** del despliegue y de recargar las pestañas del panel. Antes de aplicarla, guardar la salida de la consulta de políticas de su cabecera: el cierre borra TODAS las políticas de `blog_posts` y `blog_categories` (no se leyeron los nombres reales) y deja exactamente tres de lectura.

**Decisiones tomadas al construir (para que el dueño las revise):**

- El interruptor de automatización arranca **apagado** (nada automático hasta que el dueño lo encienda); la aprobación, encendida.
- La regla del slug publicado vale también para el panel, no solo para el asistente.
- Una firma no se borra nunca: se desactiva.
- Las firmas, y la automatización, son solo de administradores; las entradas y categorías, de administradores y equipo (como hasta ahora).
- El límite SEO del panel pasa a ser el de CLAUDE.md (65 y 155), antes decía 60 y 160 sin aplicarlo.
- El panel sigue pudiendo publicar y despublicar con su selector de estado (la aprobación de un clic es fase 2).

**No hecho / no comprobado:** vista del registro y del historial en el panel; restaurar una versión; aviso de título duplicado; comparación de versión al editar (dos personas pueden pisarse el texto, como hoy); la cuenta vinculada de una firma se escribe como identificador; no se ha visto en un navegador ni contra la base real que PostgREST pase las cabeceras `x-blog-*` al trigger (si no las pasa, el historial dice `service` sin persona, y el registro sigue diciendo quién).
