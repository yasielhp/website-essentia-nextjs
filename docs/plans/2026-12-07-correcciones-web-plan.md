# Correcciones web (PDF «Essentia_Correcciones_Web», 6 páginas): plan de implementación

Fecha: 2026-12-07. Fuente: `Essentia_Correcciones_Web.pdf` (instrucciones para diseño y desarrollo). Este plan cruza cada punto del documento con lo que hay hoy en el código y en la base de datos viva (leída en solo lectura ese día), y lo ordena en fases. Nada de esto está hecho todavía, salvo donde se dice.

**Reglas que valen para todo el plan** (las del proyecto):

- Todo texto nuevo va en español **y** en inglés (`messages/es` y `messages/en`). Las traducciones al inglés las propongo yo y las revisa Alex antes de publicar.
- Ningún precio se escribe en el código ni en las traducciones: sale de `service_tiers` (sesiones) y de `bonus_plans` (bonos). Un test (`cards.test.ts`) falla si aparece un «€» escrito a mano. Por eso «50 MIN · 100 €» o «120 MIN · 350 €» se leen de la base, no se copian.
- Cada fase se publica por separado, con su «adelante».
- Fotografías y vídeo: el documento pide material propio. Hace falta que nos lo paséis: el vídeo de metodología (enlace de Vimeo, como el de la portada) y las fotos que queráis en cada bloque.

---

## Lo que ya está hecho o es solo un ajuste de datos

| Punto del PDF                                                               | Estado hoy                                                                                                                                                                               | Qué falta                                                     |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Ocultar **Alure Duo** de la web y de las reservas                           | Su tipo de sesión está **apagado** en Ajustes. Con eso la web ya oculta su tarjeta, su página da 404, sale de los sitemaps, de los archivos para asistentes y del formulario de reserva. | Nada de código. Solo mirarlo en el navegador.                 |
| **Bonos** de 5 sesiones (450 €, 90 días) y 10 sesiones (800 €, 150 días)    | Ya están así en la base (`bonus_plans`) para el Drenaje Linfático Integrativo.                                                                                                           | Solo cambiar el texto de introducción (fase 1).               |
| Nombre **«Drenaje Linfático Integrativo — Método Essentia»**, 50 min, 100 € | El tipo de sesión ya se llama así en la base, con esa duración y ese precio.                                                                                                             | El rediseño de su ficha (fase 2).                             |
| Referencias a **Costa Adeje**                                               | No queda ninguna en el código ni en los textos (buscado el 2026-12-07). La dirección publicada es Rambla de Santa Cruz, 83.                                                              | Revisar fotos y textos alternativos en la comprobación final. |

---

## Fase 1 · Textos, menú y avisos (riesgo bajo, rápido)

**1.1 Portada, cabecera.** Hoy dice «Abrimos un nuevo espacio / en Santa Cruz de Tenerife» con el subtítulo «Centro de Longevidad y Club de Bienestar Social en Santa Cruz de Tenerife». Interpretación del PDF: el titular pasa a ser la frase de marca **«La belleza de cuidarte desde dentro»** y el subtítulo **«Un espacio de bienestar integral y cuidado personalizado en Santa Cruz de Tenerife»**. Se toca `messages/{es,en}/home.json` (`hero`). Si preferís mantener el anuncio de apertura como titular, decídmelo.

**1.2 Sobre nosotros.** Titular **«El arte de cuidarte, la esencia de vivir plenamente.»** y el texto nuevo («Essentia nace de una visión compartida por Yuli y Alex…»). Va en dos sitios que hoy repiten el mismo texto: la cabecera de `/sobre-nosotros` (`about.json`, `hero`) y el bloque «Sobre nosotros» de la portada (`home.json`, `about`).

**1.3 Menú.** El PDF pide: **Bienestar · Método Essentia · Medicina · Experiencias · Regala Essentia**.

- Hoy por la mañana, a petición vuestra, la tercera entrada pasó de «Experiencias» a «Metodología». El PDF la quiere como «Experiencias» (para poner ahí Essentia Signature) y añade «Método Essentia» como entrada propia. **Propuesta:** volver a «Experiencias» y añadir las dos entradas nuevas. Es la decisión 1 de abajo.
- «Método Essentia»: un enlace directo, sin desplegable, a la ficha del Drenaje Linfático Integrativo (la misma a la que lleva su tarjeta en Terapias manuales, que se queda donde está).
- «Regala Essentia»: un enlace directo a la página nueva de regalos (fase 5). No se publica hasta que la página exista.
- Se toca `app/constants/menu.tsx`, `header.tsx`, `footer.tsx` y `nav.json`, en escritorio y en móvil.

**1.4 Bonos.** El texto de introducción pasa a **«La continuidad es parte esencial del cuidado. Descubre las ventajas de nuestros bonos.»** (`bonus.json`, `offer.intro`). Se mantiene el botón «Comprar bono».

**1.5 Repaso de promesas en el Método.** El PDF prohíbe presentar el método como clínicamente validado y prometer reducción de cortisol, inflamación crónica, grasa o eliminación de toxinas. Hoy la tarjeta del drenaje dice, por ejemplo, «acompañar procesos de inflamación, retención de líquidos y pesadez» y «reducir esa sensación de hinchazón». Se revisan su tarjeta, sus puntos destacados, sus preguntas frecuentes y el protocolo IV que lo combina (`wellness.json`, `services-data.ts`, `serviceFaqs.json`, `medicine.json`) con ese criterio. Os paso las frases cambiadas antes de publicar.

**1.6 Kinéa Signature.** El PDF pide revisar su ficha. Su tipo de sesión está apagado, así que hoy no se ve en la web. Si queréis publicarla, hay que decir qué cambia en su texto. Si no, se queda como está.

Esfuerzo: pequeño (1 día, con la revisión de textos).

---

## Fase 2 · Método Essentia

**2.1 Bloque nuevo en la portada, antes del catálogo** (entre «Cuidarte hoy…» y los tres pilares): fondo verde petróleo, «NUESTRA METODOLOGÍA · Método Essentia · Drenaje Linfático Integrativo», el texto del PDF y el botón **«Descubre nuestro método»** que lleva a la ficha. Con el vídeo propio de metodología: hace falta el enlace. Hasta tenerlo, va con una foto propia. Es un componente nuevo en `app/components/sections/home/` y se añade a `page.tsx`.

**2.2 Ficha del Drenaje Linfático Integrativo** (`/wellness/manual-therapies/drenaje-linfatico` y `/es/bienestar/terapias-manuales/drenaje-linfatico`). Hoy usa la plantilla común de todos los tratamientos. Pasa a tener su propia composición, con las piezas del PDF en este orden:

1. **Cabecera nueva** («NUESTRA METODOLOGÍA PROPIA», el nombre, la línea de duración y precio, el texto y los botones **«Reservar una sesión» | «Bonos»**). La línea «50 MIN · 100 €» se lee de su tipo de sesión, como hoy.
2. **«Nuestra metodología»** en lugar de «Sobre este tratamiento», solo en esta ficha, con el texto nuevo.
3. **La cita destacada**: «El drenaje linfático es nuestro origen. / La integración de técnicas es nuestra evolución.»
4. **Los tres atributos**: integración de técnicas, equilibrio y bienestar integral, personalización y continuidad.
5. **«El cuerpo como un todo»** y **«El conocimiento del cuerpo. La esencia de nuestro método.»**
6. **La nota**: dentro del ámbito del bienestar, no sustituye el diagnóstico ni el tratamiento médico.
7. **Los bonos**, con el texto nuevo de la fase 1.
8. Sus preguntas frecuentes, como hoy.

La plantilla común no cambia para el resto de tratamientos. La ficha sigue dando 404 si algún día se apaga su tipo de sesión, como hoy.

Esfuerzo: medio (2 días).

---

## Fase 3 · Ventana de bienvenida con captación de correo

Lo que pide el PDF: la ventana deja de enseñar el código y pide el correo. Tras suscribirse, la persona recibe **BIENVENIDA10 por correo**. Se quita el icono de regalo y el botón flotante dice **«−10 % de bienvenida»**.

**3.1 Composición** (por idioma, editable en Ajustes › Ventana de bienvenida): una línea superior («Bienvenida a Essentia»), la línea pequeña en mayúsculas («TU PRIMER MOMENTO DE BIENESTAR»), el titular grande («−10 % en tu primera experiencia»), el texto, el campo de correo con el botón **«ACTIVA TU 10 %»** y la letra pequeña («Válido en sesiones individuales. No aplicable a bonos.»). Debajo, en pequeño, el enlace a la política de privacidad: recoger un correo para enviar novedades lo exige.

**3.2 Dos tipos de ventana.** Cada ventana elige entre **«Botón»** (la de hoy: el botón lleva a reservar con el cupón) y **«Captar correo»** (la nueva). Así «Navidad» y «Año nuevo» pueden seguir con botón si queréis. Hacen falta campos nuevos en `promo_windows.content` (línea superior, letra pequeña, texto del botón flotante) y el tipo. No hace falta migración, porque el contenido ya es un JSON.

**3.3 Al enviar el correo** (una acción pública nueva, con freno por visitante y por dirección):

- Se escribe la persona como contacto **suscrita a novedades**, por la misma vía que el formulario del pie de página. Una dirección que se dio de baja antes **no se vuelve a suscribir**: es la regla del 24 de noviembre.
- Se le manda un correo nuevo con el código, en su idioma, con el enlace de baja. Es un mensaje editable más en Ajustes › Mensajes.
- La respuesta en pantalla es siempre la misma («Te lo hemos enviado a tu correo»), para no revelar si una dirección ya estaba.
- El código no se guarda en el navegador ni aparece antes de suscribirse.

**3.4 Botón flotante**: sin el icono de regalo y con el texto de la ventana («−10 % de bienvenida»).

**3.5 Coherencia entre el texto y las condiciones del cupón** (datos que cambia Alex en Cupones; os lo marco porque hoy no coinciden):

- La ventana promete «**primera experiencia**», pero BIENVENIDA10 hoy solo exige estar suscrita a novedades: una clienta que ya vino también puede usarlo. Si es solo para nuevas, hay que añadirle la condición «Cliente nuevo».
- BIENVENIDA10 **caduca el 31 de diciembre**, y la ventana «Año nuevo» (de enero) usa ese mismo código: en enero saldría «Encendida, pero no sale». Hay que alargar el cupón o cambiar el código de esa ventana.
- «No aplicable a bonos»: ya se cumple. Un cupón no se aplica a la compra de un bono, y una reserva con cupón no puede pagarse con un bono.

**3.6 Privacidad**: la política ya cubre la suscripción a novedades. Se añade una línea que dice que también se puede suscribir desde la ventana de bienvenida y que entonces se envía el código por correo.

Esfuerzo: medio (2–3 días).

---

## Fase 4 · Essentia Signature

**4.1 Texto nuevo** (ES y EN) en lugar del actual: la cabecera «NUESTRA EXPERIENCIA DE AUTOR · Un tiempo exclusivamente para ti», «Sobre esta experiencia», las tres etapas (Renew, Revitalize, Restore) y «El sello Essentia». Se quitan las palabras «ritual», «Aurum Cream» y el neceser, y no se publica el protocolo técnico. Sus puntos destacados y sus preguntas frecuentes se revisan con el mismo criterio.

**4.2 Dónde vive.** Hoy es un tratamiento de Terapias manuales (`/wellness/manual-therapies/essentia-signature`). El PDF la quiere **en Experiencias**. **Propuesta:** una tarjeta en la página de Experiencias y una entrada en su desplegable, ambas llevando a la ficha. La ficha no cambia de dirección (evita redirecciones y no rompe enlaces), pero se diseña como la del Método, con cabecera propia y los botones **«Reservar experiencia» | «Regalar experiencia»**.

**4.3 Duración: anunciar 120, reservar 150.** Hoy la duración del tipo de sesión es la que bloquea el calendario y también la que la web enseña y usa para encontrar el precio. Hace falta separar las dos: un campo nuevo, «duración anunciada», en el tipo de sesión (120), mientras `duration_minutes` sigue siendo lo que se reserva (150).

- Lo usan la tarjeta, la ficha, el formulario de reserva, los correos y los asistentes.
- Lleva una migración pequeña y aditiva (una columna) y su campo en el modal de Ajustes.

**4.4 Reactivar.** Encender su tipo de sesión en Ajustes. Lo hace Alex, **solo cuando estén validados internamente la mascarilla y la prueba de tiempos** (el PDF lo deja pendiente). Hasta entonces el código puede estar publicado con el tipo de sesión apagado, y la web la sigue ocultando.

**4.5 Aviso sobre cupones.** BIENVENIDA10, NEWSLETTER10 y VUELVE10 se aplican a todas las Terapias manuales. Con Signature encendida, también a ella (350 € → 315 €). Si no debe recibir promociones, hay que limitar esos cupones a los tipos de sesión elegidos.

Esfuerzo: medio (2 días), más la validación interna.

---

## Fase 5 · Regala Essentia (tarjetas regalo digitales)

Es lo más grande del documento: un producto nuevo, con pago, correo, código y canje. Por la fecha (Navidad), propongo partirlo en dos.

### 5A · Compra y envío (para antes de Navidad)

- **Página nueva** `/es/regalos` (`/gifts` en inglés): la cabecera del PDF y dos modalidades.
  - **Tratamiento**: las tarjetas verdes, con todos los tratamientos activos, su duración y su precio leídos de la carta, y filtros por faciales, corporales y experiencias.
  - **Importe**: las tarjetas beige de 50, 100, 150, 200 y 350 €, más un importe libre entre un mínimo y un máximo por decidir.
- **Personalización**: remitente, destinatario, dedicatoria, correo de entrega, envío inmediato o en una fecha, y vista previa de la tarjeta.
- **Pago del 100 % con Redsys**, igual que hoy un bono.
  - El aviso de Redsys ya distingue reservas y bonos. Se le añade el tercer caso: un regalo.
  - Al confirmarse el pago se genera un código único **ESS-XXXXXXXX**.
- **Correo al destinatario** con la tarjeta: sin precio, como pide el PDF. Si es programado, lo envía el cron a su hora. El comprador recibe el justificante.
- **Panel**: una lista de tarjetas (código, tipo, saldo, comprador, destinatario, estado, caducidad) y la acción de **canjear en recepción**: el equipo crea la reserva desde «Nueva reserva» y marca la tarjeta como usada, o descuenta del saldo si es de importe.
- **Botón «Regalar tratamiento»** («Regalar experiencia» en Signature) en todas las fichas, que abre la página con ese tratamiento elegido. En Signature va además el bloque «Regala tiempo. Regala cuidado.».
- **Datos**: tablas nuevas (tarjetas y pedidos, con los mismos cierres de seguridad que el resto: sin acceso desde el navegador). Es una migración nueva, que se aplica con vuestro OK.
- **Legal**:
  - Condiciones de la tarjeta en los Términos: caducidad, canje, que no se devuelve en dinero y qué pasa con el saldo.
  - En la política de privacidad, el nombre y el correo del destinatario, que nos da otra persona.
  - Para el gestor: el IVA. Una tarjeta de un tratamiento concreto y una de importe libre no tributan en el mismo momento.

### 5B · Canje online en la reserva (después)

En el paso de pago del formulario se escribe el código.

- Una tarjeta de tratamiento cubre esa sesión entera: la reserva queda pagada sin pasar por Redsys.
- Una tarjeta de importe descuenta su saldo y el resto se paga con tarjeta.

Toca el formulario de reserva, el cobro, la contabilidad (ese dinero ya entró al vender la tarjeta: no puede contarse dos veces) y las cancelaciones (el saldo vuelve a la tarjeta). Es más delicado y no hace falta para vender regalos en Navidad: hasta entonces el canje se hace en recepción.

Esfuerzo: 5A grande (5–7 días). 5B grande (4–5 días).

---

## Fase 6 · Comprobaciones antes de publicar (cada fase, y una pasada final)

- Versiones ES y EN de cada texto nuevo, y los títulos y descripciones de cada página (límites de 65 y 155 caracteres, `seo.test.ts`).
- Móvil y escritorio de cada pantalla nueva.
- Precios y duraciones contra la carta activa (salen de la base, pero se miran).
- Servicios aún no disponibles: siguen como «Próximamente» y fuera de buscadores.
- Que regalos y bonos no reciban promociones que no deben (fase 3.5 y 4.5).
- Las condiciones de reserva que se publican (decisión 2, abajo).

---

## Orden propuesto

1. **Fase 1** (textos, menú, bonos, repaso de promesas): en cuanto se confirmen las decisiones 1 y 4.
2. **Fase 3** (ventana con correo), porque la ventana de bienvenida está encendida ahora mismo, **y Fase 5A** (regalos), por Navidad. Pueden ir en paralelo.
3. **Fase 2** (Método Essentia), en cuanto tengamos el vídeo.
4. **Fase 4** (Signature), cuando esté su validación interna.
5. **Fase 5B** (canje online).

Hay otro trabajo en marcha hoy, los interruptores de servicios en el panel. No se cruza con estas fases salvo en la pantalla de Ajustes de sesiones (fase 4.3), que se hará después de fusionarlo.

---

## Decisiones que necesito antes de empezar

1. **Menú.** ¿Volvemos la tercera entrada a «Experiencias» y añadimos «Método Essentia» y «Regala Essentia», como dice el PDF? Recomendado.
2. **Condiciones de pago.** El PDF pide «mantener las vigentes: anticipo 50 % o pago completo con 5 % de ventaja». Pero desde el 24 de noviembre la web **solo cobra el pago completo al reservar**, y el descuento por pagar online está a **0 %**: el anticipo se quitó por decisión vuestra. ¿Cuál vale?
   - Si es la del PDF, hay que volver a montar el anticipo en reservas, pagos, reembolsos y textos legales: no es un cambio de texto.
   - Recomiendo mantener lo de ahora y corregir el PDF.
3. **Regalos.** Caducidad de la tarjeta (propongo 12 meses), importe libre (mínimo y máximo), y si vamos con 5A antes de Navidad y 5B después (recomendado).
4. **Portada.** ¿El titular pasa a ser «La belleza de cuidarte desde dentro» y deja de anunciar la apertura?
5. **BIENVENIDA10.** ¿Solo para clientas nuevas (como dice «primera experiencia»)? ¿Hasta cuándo?
6. **Material**: el enlace del vídeo de metodología y las fotos propias de cada bloque.

Lo que el propio PDF deja pendiente sigue pendiente: importes libres, caducidad, compatibilidad técnica de regalos, cosmética de Signature y su prueba de duración.
