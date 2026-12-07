# Correcciones web: el texto exacto del documento (fuente de verdad para quien implementa)

Transcrito el 2026-12-07 de `Essentia_Correcciones_Web.pdf` (6 páginas, Alex y Yuli). **Los textos entre comillas, o en citas, son los destinados a publicación: se copian palabra por palabra** (sin cambiar mayúsculas, signos ni tildes). Lo demás son instrucciones. El plan y las decisiones de la reunión están en `docs/plans/2026-12-07-correcciones-web-plan.md`; **si algo de este documento contradice una decisión de la reunión, manda la reunión** (la lista está abajo).

## Decisiones de la reunión que SUSTITUYEN al documento

1. **Pago**: 100 % al reservar, sin anticipo. Se ignora la línea «anticipo 50 % o pago completo con 5 % de ventaja» de la página 6. No hay que tocar nada de pagos.
2. **Menú**: «Experiencias» se sustituye por **«Método Essentia»**. Queda: Bienestar · Método Essentia · Medicina · Regala Essentia. Las páginas de Experiencias (carreras y programas) siguen existiendo y en el pie de página, pero salen del menú de arriba.
3. **Regalos**: **solo se regalan tratamientos**. No hay tarjetas de importe, ni importe libre, ni «Elegir importe», ni la modalidad beige. (La página 5 habla de dos modalidades: se queda solo la de tratamientos.)
4. **Cupón en la ventana**: Yuli no quiere la palabra «descuento»: el chip dice solo «10 %». (Hecho el 2026-12-07; no tocar.)
5. **«Salud con presencia»** se va: no se puede hablar de salud.
6. **Vídeo de metodología**: todavía no existe. Se deja el sitio preparado y, mientras, una foto propia ya existente del sitio (no inventar rutas de imagen: usar una que exista en `public/images`).
7. **Alure Duo**: oculto (su tipo de sesión está apagado en la base). **Essentia Signature**: se reactiva cuando Alex la valide: el código se entrega con su tipo de sesión apagado; la web la oculta mientras lo esté.

---

## Página 1 · Correcciones generales

**Instrucciones**: aplicar los cambios por ubicación; mantener la identidad visual actual y priorizar fotografías propias.

### Ventana de bienvenida y botón flotante

Sustituir la comunicación actual por captación de correo. Eliminar el icono de regalo y el código visible antes del registro.

Composición de la ventana (en este orden, centrado):

- «Bienvenida a Essentia»
- «TU PRIMER MOMENTO DE BIENESTAR»
- «−10 % en tu primera experiencia»
- «Suscríbete a nuestras novedades y disfruta de una atención especial de bienvenida en todas nuestras terapias.»
- campo «Correo electrónico» con el botón «ACTIVA TU 10 %»
- «Válido en sesiones individuales. No aplicable a bonos.»

Botón flotante: «−10 % de bienvenida». Enviar el código BIENVENIDA10 por correo tras el registro, con el consentimiento correspondiente.

### Inicio

Mantener como frase de marca: «La belleza de cuidarte desde dentro». Subtítulo propuesto: «Un espacio de bienestar integral y cuidado personalizado en Santa Cruz de Tenerife».

### Sobre nosotros

«El arte de cuidarte, la esencia de vivir plenamente.»

«Essentia nace de una visión compartida por Yuli y Alex: crear un espacio donde el cuidado del cuerpo y el bienestar formen parte de una filosofía de vida, con una atención personalizada y una visión a largo plazo.»

(En la reunión: este texto sustituye a «Bienestar con intención, salud con presencia» y a su párrafo, que hoy está en la cabecera de `/sobre-nosotros` y en el bloque «Sobre nosotros» de la portada.)

### Menú y catálogo

Añadir «Método Essentia» entre Bienestar y Medicina, y «Regala Essentia» como sección independiente. Mantener el método también en Terapias manuales, enlazando a la misma ficha. Ocultar Alure Duo de web y reservas. Reactivar Essentia Signature en Experiencias.

---

## Página 2 · Método Essentia

### Inicio · nuevo bloque antes del catálogo (fondo verde petróleo, centrado)

- «NUESTRA METODOLOGÍA»
- «Método Essentia» (en negrita)
- «Drenaje Linfático Integrativo»
- «Una visión integral del cuidado corporal que va más allá del drenaje linfático convencional, respetando las necesidades, los ritmos y la individualidad de cada cuerpo.»
- botón «Descubre nuestro método»

Utilizar el vídeo propio de metodología y enlazar a la ficha existente.

### Ficha del tratamiento · sustituir cabecera (fondo verde petróleo, centrado)

- «NUESTRA METODOLOGÍA PROPIA»
- «Drenaje Linfático Integrativo — Método Essentia»
- «50 MIN · 100 €» (duración y precio: **se leen de la carta, no se escriben**)
- «Un método propio que integra el drenaje linfático manual, técnicas corporales complementarias y respiración consciente, desde una visión personalizada del cuerpo, orientada a favorecer la sensación de ligereza, el equilibrio y el bienestar integral.»
- botones «Reservar una sesión» | «Bonos»

### Cambiar «Sobre este tratamiento» por «Nuestra metodología»

«El Drenaje Linfático Integrativo — Método Essentia nace de años de estudio, experiencia y evolución profesional en el ámbito del drenaje linfático y las terapias manuales. Con el drenaje linfático como base fundamental, integramos diferentes técnicas manuales, trabajo abdominal y respiración diafragmática, incorporando ejercicios hipopresivos cuando las necesidades individuales así lo requieren. Desde una visión integrativa, tenemos en cuenta la relación entre el sistema linfático, la respiración y el sistema nervioso autónomo. Cada sesión parte de una valoración personalizada, respetando las necesidades, los ritmos y el momento vital de cada persona. Cuando procede, complementamos el trabajo manual con fotobiomodulación mediante luz roja e infrarroja.»

Cita destacada (fondo beige, centrada):
«El drenaje linfático es nuestro origen.»
«La integración de técnicas es nuestra evolución.»

---

## Página 3 · Método Essentia · continuidad

### Tres atributos de la metodología

**Integración de técnicas.** «El drenaje linfático manual como base de una metodología que integra técnicas corporales complementarias, trabajo abdominal y respiración consciente.»

**Equilibrio y bienestar integral.** «Una visión del cuerpo que tiene en cuenta la relación entre el sistema linfático, el sistema nervioso, el estrés, el descanso y los hábitos de vida.»

**Personalización y continuidad.** «Adaptamos cada sesión a las necesidades individuales, acompañando a cada persona hacia un cuidado corporal consciente y sostenible en el tiempo.»

### El cuerpo como un todo

«Entendemos el cuerpo como un conjunto de sistemas interconectados, en el que cada uno influye en el equilibrio de los demás. Nuestra metodología integra el conocimiento del sistema linfático, el sistema nervioso y la respiración, teniendo en cuenta la influencia del estrés, el descanso y los hábitos de vida en el bienestar corporal. Desde esta comprensión, desarrollamos un cuidado personalizado que respeta la fisiología, la individualidad y el momento vital de cada persona.»

### El conocimiento del cuerpo. La esencia de nuestro método.

«Creemos en una forma de cuidar basada en el conocimiento de la fisiología humana, el rigor profesional y el respeto por la individualidad de cada cuerpo. Integramos el conocimiento científico, la experiencia profesional y una visión global del bienestar, sin promesas extraordinarias ni expectativas irreales. Porque comprender nuestro cuerpo también forma parte de aprender a cuidarlo.»

Nota: «El Método Essentia se desarrolla dentro del ámbito del bienestar y el cuidado corporal. No sustituye el diagnóstico ni el tratamiento médico. Cuando las necesidades de la persona requieren atención sanitaria, recomendamos acudir al profesional correspondiente.»

**Instrucción (no se publica)**: no presentar el método propio como clínicamente validado ni prometer reducción de cortisol, inflamación crónica, grasa o eliminación de toxinas. Fotobiomodulación como complemento, no como base.

### Bonos · sustituir texto introductorio (hoy: «Compra varias sesiones de una vez y úsalas mientras el bono esté vigente»)

«La continuidad es parte esencial del cuidado. Descubre las ventajas de nuestros bonos.»

Los planes (5 sesiones: 450 €, 90 días; 10 sesiones: 800 €, 150 días) **ya están en la base de datos y se leen de ahí**: no se escriben. Mantener el botón «Comprar bono».

---

## Página 4 · Essentia Signature

### Reactivar ficha y reservas · nueva cabecera (fondo verde petróleo, centrado)

- «NUESTRA EXPERIENCIA DE AUTOR»
- «Essentia Signature»
- «Un tiempo exclusivamente para ti.»
- «120 MIN · 350 €» (**duración anunciada** y precio: se leen de la carta, no se escriben; ver abajo)
- «Nuestra expresión más completa del cuidado. Una experiencia facial, corporal y sensorial en la que la excelencia de las técnicas manuales se une al placer de sentirse cuidado.»
- botones «Reservar experiencia» | «Regalar experiencia»

### Sobre esta experiencia · sustituir descripción

«Essentia Signature representa la expresión más completa de nuestra filosofía de cuidado. Una experiencia de autor que integra el cuidado facial, corporal y sensorial, combinando técnicas manuales especializadas y cosmética cuidadosamente seleccionada.»

«Un recorrido a través de tres etapas concebidas para renovar, revitalizar y restaurar, respetando las necesidades y la individualidad de cada persona.»

«Los aromas, las texturas, la música, la iluminación y la temperatura acompañan cada momento, creando una atmósfera de intimidad y bienestar en la que nada es casual. Una experiencia que cuida la piel, libera tensiones e invita a recuperar la calma.»

«Dos horas en las que no tienes que ocuparte de nada más.»

**«Una experiencia creada por Essentia, que solo puede vivirse en Essentia.»** (en negrita)

### Tres etapas. Una experiencia.

- **01 · Renew — Renovar.** «Limpieza, exfoliación y renovación de la piel. Un despertar de los sentidos.»
- **02 · Revitalize — Revitalizar.** «Cuidado personalizado y técnicas manuales que favorecen la luminosidad, la vitalidad y el confort.»
- **03 · Restore — Restaurar.** «Hidratación intensiva, liberación de tensiones y relajación profunda.»

**El sello Essentia:** «experiencia de autor · excelencia manual · cuidado multisensorial · atención exclusiva y personalizada.»

**Instrucciones (no se publican)**: eliminar referencias a ritual, Aurum Cream y neceser. No publicar el protocolo técnico ni enumerar todas las maniobras. **Reservar 150 min internamente; anunciar 120 min.** Mascarilla y prueba de tiempos pendientes de validación interna.

---

## Página 5 · Regala Essentia (solo la modalidad «tratamiento»; ver decisión 3)

### Nueva página independiente · /es/regalos

- «Regala una experiencia Essentia» (titular)
- «Regala tiempo. Regala cuidado.» (en negrita)
- «Hay regalos que van más allá de lo material. Regala un momento de bienestar, atención y cuidado personal a alguien especial.»
- botón «Elegir tratamiento» (el botón «Elegir importe» se descarta)

### Catálogo visual

Tarjetas verdes (maqueta de color y jerarquía, no diseño final de tarjeta): «essentia» · «TARJETA REGALO» · nombre del tratamiento (ej. **Essentia Signature**) · su frase (ej. «Un tiempo exclusivamente para ti.») · «Regalar tratamiento» · duración y precio («120 min · 350 €»: **se leen de la carta**).

- Tarjetas de **todos los tratamientos activos**, con nombre, duración y precio en el catálogo. Sincronizar precios con la carta activa.
- Filtros: faciales, corporales y experiencias.
- **Sin precio en la tarjeta enviada al destinatario.**

### En todas las fichas de tratamientos

Añadir el botón «Regalar tratamiento» (o «Regalar experiencia» en Signature) que abra directamente la personalización de esa tarjeta.

---

## Página 6 · Regalos digitales · funcionamiento

### Personalización y compra

1. Elegir tratamiento (el documento dice «o importe»: descartado).
2. Introducir nombre del remitente, destinatario y dedicatoria.
3. Indicar correo de entrega y elegir envío inmediato o programado.
4. Previsualizar la tarjeta personalizada.
5. Abonar el 100 % y generar tarjeta digital con código único.
6. Enviar por correo electrónico y permitir su canje en reservas.

Tarjeta (fondo verde petróleo, centrada):

- «essentia»
- «TARJETA REGALO»
- «Essentia Signature» (el tratamiento)
- «Un tiempo exclusivamente para ti.»
- «Para: [Nombre]»
- «De: [Nombre]»
- «[Dedicatoria personalizada]»
- «120 minutos de cuidado facial, corporal y sensorial.» (la descripción corta del tratamiento; la duración se lee de la carta)
- «Código: ESS-XXXXXXXX»
- «essentiawellnessclub.com»

**Solo formato digital.** No ofrecer tarjeta física, recogida, caja ni envío postal. Validar integración con reservas, pagos, control de saldo y canje. Definir caducidad y condiciones antes de publicar.

### Bloque de regalo en Signature (fondo beige, centrado)

- «Regala tiempo. Regala cuidado.» (en negrita)
- «Hay regalos que no se guardan, se sienten. Una experiencia de bienestar y cuidado personal para alguien especial.»
- botón «Regalar esta experiencia»

### Comprobaciones antes de publicar

Revisar dirección actual de Santa Cruz, eliminar referencias antiguas a Costa Adeje, comprobar versiones ES/EN, enlaces, móvil, precios y duraciones de la carta. Revisar servicios aún no disponibles y ficha Kinéa Signature. Confirmar que regalos y bonos no reciben promociones incompatibles. (La línea «Mantener condiciones de reserva vigentes: anticipo 50 % o pago completo con 5 % de ventaja y cancelación con 24 h» queda sustituida por: pago 100 % al reservar y cancelación con reembolso hasta 24 horas antes.)

Pendientes de confirmación por el equipo: caducidad de los regalos (se parte de **12 meses**, en una constante fácil de cambiar), compatibilidad técnica de regalos, cosmética de Signature y prueba de duración. Las propuestas de texto y maquetas no implican cambios ya realizados en la web.

---

## De la reunión: textos de las dos formas de reservar (documento aparte, aún no recibido; estos son los de la grabación)

- **Reserva online**: «Elige tu tratamiento y reserva el momento que prefieras».
- **Asesoramiento personalizado**: «¿No sabes qué tratamiento elegir? Permítenos conocer tus necesidades y orientarte hacia la experiencia de cuidado más adecuada para ti», con el botón «Consultar por WhatsApp» que lleva directamente al WhatsApp del centro.
- **Texto del pago completo** (en el paso de pago y en la confirmación; redacción a confirmar por Yuli): «Un tiempo exclusivamente para ti. Cada experiencia cuenta con un espacio cuidadosamente preparado y una terapeuta especializada. Al formalizar tu reserva, ese espacio, ese tiempo y toda nuestra atención quedan reservados exclusivamente para ti.»
- **Botón flotante de ayuda** abajo a la derecha desde que se entra en la reserva y en todos sus pasos: «¿Necesitas ayuda?», lleva al WhatsApp.
- El WhatsApp del centro es **+34 711 51 00 31** (`https://wa.me/34711510031`). Va en UNA constante.
