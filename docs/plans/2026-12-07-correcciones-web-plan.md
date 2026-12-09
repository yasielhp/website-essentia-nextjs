# Correcciones web: plan de implementación

Fecha: 2026-12-07. Fuentes:

- El PDF «Essentia_Correcciones_Web» (6 páginas, instrucciones para diseño y desarrollo).
- La reunión del mismo día con Alex y Yuli (transcripción), que **decide** varios puntos del PDF y **añade** otros.

Este plan cruza cada punto con lo que hay hoy en el código y en la base de datos viva (leída en solo lectura ese día) y lo ordena en fases. Nada de esto está hecho, salvo donde se dice.

**Reglas que valen para todo el plan** (las del proyecto):

- Todo texto nuevo va en español **y** en inglés. Las traducciones al inglés las propongo yo y las revisa Alex antes de publicar.
- Ningún precio se escribe a mano: sale de `service_tiers` (sesiones) y de `bonus_plans` (bonos). Un test falla si aparece un «€» escrito en los textos. «50 MIN · 100 €» o «120 MIN · 350 €» se leen de la base.
- Cada fase se publica por separado, con su «adelante».
- Vídeos: se alojan en **Vimeo**, como el de la portada. Vimeo los comprime y los sirve ligeros en cada pantalla, y la web no carga el archivo hasta que se reproduce. No se suben vídeos a nuestro servidor.

---

## Decidido en la reunión

| Tema                             | Decisión                                                                                                                                                                                 |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Pago al reservar**             | **100 % al reservar, sin anticipo.** Es lo que ya hace la web desde el 24 de noviembre. La línea del PDF «anticipo 50 % o pago completo con 5 %» queda descartada.                       |
| **Menú**                         | «Experiencias» se sustituye por **«Método Essentia»** (el método propio, y más adelante la formación). Experiencias son los programas y las carreras de Alex.                            |
| **Regala Essentia**              | **Solo se regalan tratamientos** (sin tarjetas de importe, «para no liarnos»). Llega por correo el día que elija quien regala. Tiene que **destacar** en la web, con una sección propia. |
| **Alure Duo**                    | Desactivado en el panel. Ya está oculto en la web y en las reservas.                                                                                                                     |
| **Essentia Signature**           | Su ficha pasa a ser exactamente la de la página 4 del PDF.                                                                                                                               |
| **Cupón en la ventana**          | Yuli no quiere la palabra «descuento»: **hecho hoy**, la ficha del código dice «10 %». La ventana con correo es la fase 3.                                                               |
| **«Salud con presencia»**        | Fuera. No podemos hablar de salud: se cambia por el texto del PDF.                                                                                                                       |
| **Vídeo de metodología**         | No hay vídeo todavía. Se deja preparado el sitio para ponerlo más adelante; mientras, una foto.                                                                                          |
| **Agente de IA**                 | Alex guarda su clave de Claude en la pantalla del agente. **No se activa todavía**: primero se entrena en el campo de pruebas.                                                           |
| **Correo de pago no completado** | Hecho antes de la reunión: ya no parece una reserva confirmada.                                                                                                                          |

---

## Lo que ya está hecho o es solo un ajuste de datos

| Punto                                                                          | Estado hoy                                                                                            | Qué falta                                                     |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Ocultar **Alure Duo**                                                          | Su tipo de sesión está apagado: tarjeta oculta, página 404, fuera de sitemaps, asistentes y reservas. | Mirarlo en el navegador.                                      |
| **Bonos** del drenaje (5 sesiones 450 €, 90 días; 10 sesiones 800 €, 150 días) | Ya están así en la base.                                                                              | Solo el texto de introducción (fase 1).                       |
| Nombre **«Drenaje Linfático Integrativo — Método Essentia»**, 50 min, 100 €    | Ya es el nombre, la duración y el precio de su tipo de sesión.                                        | El rediseño de su ficha (fase 3).                             |
| Referencias a **Costa Adeje**                                                  | No queda ninguna en el código ni en los textos. La dirección publicada es Rambla de Santa Cruz, 83.   | Revisar fotos y textos alternativos en la comprobación final. |
| **Pago 100 %**                                                                 | Es lo que cobra la web hoy.                                                                           | El texto que lo explica con cariño (fase 2).                  |

---

## Fase 1 · Textos y menú (rápida)

**1.1 Portada.** Titular **«La belleza de cuidarte desde dentro»** y subtítulo **«Un espacio de bienestar integral y cuidado personalizado en Santa Cruz de Tenerife»**, en lugar de «Abrimos un nuevo espacio en Santa Cruz de Tenerife» (decisión 3, abajo).

**1.2 Sobre nosotros.** Titular **«El arte de cuidarte, la esencia de vivir plenamente.»** y el texto nuevo, en la cabecera de `/sobre-nosotros` y en el bloque «Sobre nosotros» de la portada. Los dos dicen hoy «Bienestar con intención, salud con presencia».

**1.3 Repaso de «salud» en toda la web.** Si no podemos hablar de salud, hay más frases que mirar además de esa. Por ejemplo, el título de la portada en Google («Centro de Longevidad…») y el texto «cuidar el cuerpo desde dentro con protocolos avanzados». Os paso la lista de frases y su cambio antes de tocarlas.

**1.4 Menú.** Queda **Bienestar · Método Essentia · Medicina · Regala Essentia**: el orden del PDF, con el método entre Bienestar y Medicina.

- «Método Essentia» lleva a la ficha del método (fase 3). Su tarjeta sigue también en Terapias manuales, llevando a la misma ficha.
- «Regala Essentia» lleva a la página de regalos (fase 4). No se publica hasta que exista.
- Las páginas de Experiencias (carreras y programas) siguen en la web y en el pie de página, pero salen del menú de arriba.
- Hoy por la mañana la entrada ya se renombró a «Metodología». Pasa a decir «Método Essentia» y a llevar al método.

**1.5 Bonos.** El texto de introducción pasa a **«La continuidad es parte esencial del cuidado. Descubre las ventajas de nuestros bonos.»** (hoy: «Compra varias sesiones de una vez y úsalas mientras el bono esté vigente»). Se mantiene «Comprar bono».

**1.6 Promesas del método.** El PDF prohíbe presentarlo como clínicamente validado y prometer reducción de cortisol, inflamación crónica, grasa o eliminación de toxinas. Hoy su tarjeta habla de «procesos de inflamación» y de «reducir esa sensación de hinchazón». Se revisan su tarjeta, sus puntos destacados, sus preguntas frecuentes y el protocolo IV que lo combina.

**1.7 Kinéa Signature.** El PDF pide revisar su ficha. Hoy no se ve en la web (su tipo de sesión está apagado). Si queréis publicarla, decidme qué cambia en su texto.

Esfuerzo: 1 día, con la revisión de textos.

---

## Fase 2 · Reservar con ayuda (nuevo de la reunión)

Hay clientas que no quieren reservar online o se pierden eligiendo. Cuatro piezas, de la más rápida a la más larga:

**2.1 Dos formas de reservar**, en la página de reservas y en las fichas:

- **«Reserva online»**: «Elige tu tratamiento y reserva el momento que prefieras». Es el formulario de hoy.
- **«Asesoramiento personalizado»**: «¿No sabes qué tratamiento elegir? Permítenos conocer tus necesidades y orientarte hacia la experiencia de cuidado más adecuada para ti», con el botón **«Consultar por WhatsApp»**. Abre WhatsApp con el número del centro (+34 711 51 00 31) y un primer mensaje ya escrito.
- Los textos definitivos están en el documento de reservas que Yuli envió al proyecto. Pásamelo: aquí van los de la transcripción.

**2.2 Botón flotante «¿Necesitas ayuda?»** abajo a la derecha, desde que se entra en la reserva y en todos sus pasos. Lleva al mismo WhatsApp, con un mensaje que dice en qué paso estaba. No se cruza con el botón de la ventana de bienvenida, que va abajo en el centro (y no sale en la reserva).

**2.3 El pago completo, contado con cariño.** En el paso de pago, y en la confirmación, un texto como:

> «Un tiempo exclusivamente para ti. Cada experiencia cuenta con un espacio cuidadosamente preparado y una terapeuta especializada. Al formalizar tu reserva, ese espacio, ese tiempo y toda nuestra atención quedan reservados exclusivamente para ti.»

Texto final a confirmar por Yuli.

**2.4 Mensaje automático de bienvenida en WhatsApp.** Cuando alguien escribe por primera vez (o tras un tiempo sin hablar), la bandeja le responde sola con un texto de bienvenida editable en Ajustes, en su idioma, y la conversación sigue a mano.

- Se puede porque ella escribió primero, así que la ventana de 24 horas está abierta.
- Es una regla fija, independiente del agente de IA (decisión del dueño, 2026-12-09: el agente no la sustituye).

**2.5 Enlace de pago por WhatsApp.** Tras el asesoramiento, el equipo crea la reserva desde el panel como **«pendiente de pago»** (hoy una reserva del panel nace confirmada y nunca se cobra online).

- La bandeja manda un enlace firmado para pagarla con Redsys. Al pagar, se confirma sola, como una reserva de la web.
- Si no se paga en el plazo que digáis, la hora se libera.
- Toca reservas, cobro y bandeja: es la pieza más larga de esta fase.

Esfuerzo: 2.1 a 2.3, 1 día. 2.4, 1 día. 2.5, 3 días.

---

## Fase 3 · Método Essentia

**3.1 Bloque nuevo en la portada, antes del catálogo.**

- Fondo verde petróleo, con «NUESTRA METODOLOGÍA · Método Essentia · Drenaje Linfático Integrativo», el texto del PDF y el botón **«Descubre nuestro método»**, que lleva a la ficha.
- Hueco preparado para el vídeo de metodología (Vimeo), con una foto propia mientras no exista.

**3.2 Ficha del Drenaje Linfático Integrativo**, con composición propia. El resto de tratamientos sigue con la plantilla común. Lleva, en este orden:

1. **La cabecera** del PDF: «NUESTRA METODOLOGÍA PROPIA», el nombre, duración y precio leídos de la carta, y los botones **«Reservar una sesión» | «Bonos»**.
2. **«Nuestra metodología»** en lugar de «Sobre este tratamiento», con el texto nuevo.
3. **La cita** «El drenaje linfático es nuestro origen. La integración de técnicas es nuestra evolución.»
4. **Los tres atributos**: integración de técnicas, equilibrio y bienestar integral, personalización y continuidad.
5. **«El cuerpo como un todo»** y **«El conocimiento del cuerpo. La esencia de nuestro método.»**
6. **La nota**: dentro del ámbito del bienestar, no sustituye el diagnóstico ni el tratamiento médico.
7. **Los bonos**, con el texto nuevo.
8. Sus preguntas frecuentes, como hoy.

**3.3 Más adelante**: la formación del método, cuando la queráis vender, cuelga de esta misma entrada del menú.

Esfuerzo: 2 días.

---

## Fase 4 · Regala Essentia (solo tratamientos)

Por Navidad, va en dos partes.

### 4A · Compra y envío (antes de Navidad)

- **Sección destacada en la portada** («Regala tiempo. Regala cuidado.») y entrada en el menú.
- **Página nueva** `/es/regalos` (`/gifts` en inglés):
  - la cabecera del PDF;
  - las tarjetas verdes de **todos los tratamientos activos**, con nombre, duración y precio leídos de la carta;
  - filtros por faciales, corporales y experiencias.
  - Un tratamiento que se apaga en Ajustes desaparece también de regalos.
- **Personalización**: remitente, destinatario, dedicatoria, correo de entrega, y envío inmediato o en una fecha. Vista previa de la tarjeta antes de pagar.
- **Pago del 100 % con Redsys**, como hoy un bono. El aviso de Redsys ya distingue reservas y bonos; se añade el regalo. Al confirmarse el pago se genera un código único **ESS-XXXXXXXX**.
- **Correo al destinatario** con la tarjeta (diseño del PDF, **sin precio**). Si se programó, lo envía el cron ese día. Quien regala recibe su justificante.
- **Panel**:
  - una lista de tarjetas (código, tratamiento, quién regala, para quién, estado, caducidad);
  - **«Canjear»**: el equipo crea la reserva desde «Nueva reserva» y la tarjeta queda usada, con la reserva pagada por regalo.
- **Botón «Regalar tratamiento»** («Regalar experiencia» en Signature) en todas las fichas, que abre la página con ese tratamiento elegido.
- **Datos**: tablas nuevas, cerradas al navegador como el resto. Migración nueva, que se aplica con vuestro OK.
- **Legal**:
  - En los Términos: caducidad, canje, que no se devuelve en dinero y que el precio queda fijado al comprarla.
  - En la política de privacidad: el nombre y el correo del destinatario, que nos da otra persona.
  - Para el gestor: el IVA de la tarjeta de un tratamiento concreto se paga al venderla.

### 4B · Canje online en la reserva (después)

En el paso de pago se escribe el código. Como cada tarjeta es de un tratamiento, cubre esa sesión entera y la reserva queda pagada sin pasar por Redsys. Al no haber saldo ni importes, es mucho más sencillo que con tarjetas de importe.

Esfuerzo: 4A, 4–5 días. 4B, 2 días.

---

## Fase 5 · Ventana de bienvenida con captación de correo

La ventana deja de enseñar el código y pide el correo. Tras suscribirse, **BIENVENIDA10 llega por correo**. Se quita el icono de regalo del botón flotante, que pasa a decir **«−10 % de bienvenida»**.

- **Composición** (editable por idioma en Ajustes):
  - una línea superior: «Bienvenida a Essentia»;
  - la línea en mayúsculas: «TU PRIMER MOMENTO DE BIENESTAR»;
  - el titular: «−10 % en tu primera experiencia»;
  - el texto;
  - el campo de correo con **«ACTIVA TU 10 %»**;
  - la letra pequeña: «Válido en sesiones individuales. No aplicable a bonos.»;
  - el enlace a la privacidad.
- **Dos tipos de ventana**: «Botón» (la de hoy) o «Captar correo» (la nueva), para que otras campañas sigan con botón. No hace falta migración: el contenido ya es un JSON.
- **Al enviar el correo**:
  - Se suscribe a novedades, por la misma vía que el formulario del pie. Quien se dio de baja antes no se vuelve a suscribir.
  - Recibe el código en su idioma, con enlace de baja (un mensaje editable más).
  - La pantalla responde siempre lo mismo, para no revelar si la dirección ya estaba.
- **Coherencia con el cupón** (datos que cambia Alex en Cupones):
  - La ventana promete «primera experiencia», pero BIENVENIDA10 hoy no exige ser clienta nueva.
  - BIENVENIDA10 caduca el 31 de diciembre, y la ventana «Año nuevo» de enero usa ese mismo código.
  - «No aplicable a bonos» ya se cumple.
- **Privacidad**: una línea que dice que también se puede suscribir desde la ventana.

Esfuerzo: 2–3 días.

---

## Fase 6 · Essentia Signature

- **Texto nuevo** exactamente como la página 4 del PDF: la cabecera, «Sobre esta experiencia», las tres etapas y «El sello Essentia». Sin «ritual», sin Aurum Cream, sin neceser y sin el protocolo técnico. Botones **«Reservar experiencia» | «Regalar experiencia»** y el bloque «Regala tiempo. Regala cuidado.». La ficha no cambia de dirección.
- **Anunciar 120 minutos, reservar 150.** Hoy la duración del tipo de sesión es a la vez la que bloquea el calendario y la que la web enseña. Se añade «duración anunciada» (120), y `duration_minutes` sigue siendo lo que se reserva (150). Es una columna nueva y su campo en Ajustes.
- **Reactivar**: lo hace Alex en Ajustes, cuando estén validadas internamente la mascarilla y la prueba de tiempos.
- **Cupones**: BIENVENIDA10, NEWSLETTER10 y VUELVE10 valen para todas las Terapias manuales, Signature incluida (350 € → 315 €). Si no debe tener promociones, hay que excluirla en esos cupones.

Esfuerzo: 2 días, más la validación interna.

---

## Fase 7 · Comprobaciones antes de publicar (cada fase, y una pasada final)

- ES y EN de cada texto, y los títulos y descripciones de cada página (límites de 65 y 155 caracteres).
- Móvil y escritorio.
- Precios y duraciones contra la carta activa.
- Servicios aún no disponibles: siguen como «Próximamente» y fuera de buscadores.
- Regalos y bonos sin promociones que no deben.
- Las condiciones de reserva publicadas: 100 % al reservar, y cancelación con reembolso hasta 24 horas antes.

---

## Orden propuesto

1. **Fase 1** (textos y menú) y **Fase 2.1–2.3** (dos formas de reservar, botón de ayuda, texto del pago): rápidas y de mucho efecto.
2. **Fase 4A** (regalos), por Navidad.
3. **Fase 5** (ventana con correo) y **Fase 2.4** (mensaje automático de WhatsApp).
4. **Fase 3** (Método Essentia).
5. **Fase 6** (Signature), cuando esté validada.
6. **Fase 2.5** (enlace de pago por WhatsApp) y **Fase 4B** (canje online).

Hay otro trabajo en marcha hoy, los interruptores de servicios en el panel. Solo se cruza con la fase 6 (Ajustes de sesiones), que irá después.

---

## Lo que necesito de vosotros

1. **Caducidad de la tarjeta regalo** (propongo 12 meses) y si se puede cambiar por otro tratamiento en recepción.
2. **Plazo del enlace de pago por WhatsApp**: cuánto tiempo se guarda la hora sin pagar (propongo 24 horas).
3. **Portada**: ¿confirmamos que el titular pasa a ser «La belleza de cuidarte desde dentro», sin el anuncio de apertura?
4. **BIENVENIDA10**: ¿solo para clientas nuevas? ¿Hasta cuándo?
5. **Documentos y material**:
   - el documento de reservas que Yuli envió al proyecto;
   - el documento del blog que mencionó Alex al final de la reunión;
   - los tres vídeos horizontales de Yuli, subidos a Vimeo (dónde los ponemos: propongo «Sobre nosotros»);
   - el vídeo de metodología cuando exista;
   - las fotos propias de cada bloque.
6. **Consentimiento informado en un tercer idioma.** En la reunión salió que Miguel lo tiene en tres idiomas y nosotros en dos. Si hace falta, decidme cuál.

Lo que el propio PDF deja pendiente sigue pendiente: cosmética de Signature y su prueba de duración. (Importes libres en regalos: descartado.)

**Fuera de este plan** (salió en la reunión, no es web): el contrato y la fecha de inicio (1 de enero), la formación de recepción en el panel y la piscina.
