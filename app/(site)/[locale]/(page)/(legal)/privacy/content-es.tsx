import Link from "next/link";

/**
 * The privacy page in Spanish.
 *
 * Prose, and a lot of it. It shared a file with the other language, which put
 * two full legal documents in one component and made finding a clause a matter
 * of scrolling past the version you were not looking for.
 */
export function PrivacyES() {
  return (
    <>
      <h1>Política de Privacidad</h1>
      <p className="text-petroleum-400 mt-1 mb-8 text-xs tracking-widest uppercase">
        Última actualización: noviembre 2026
      </p>

      <p>
        Essentia Social Wellness Club (&quot;Essentia&quot;,
        &quot;nosotros&quot;, &quot;nos&quot; o &quot;nuestro&quot;) se
        compromete a proteger sus datos personales. Esta Política de Privacidad
        explica cómo recopilamos, usamos, almacenamos y protegemos su
        información cuando visita nuestro sitio web o utiliza nuestros
        servicios, de conformidad con el Reglamento (UE) 2016/679 (RGPD) y la
        Ley Orgánica 3/2018 de Protección de Datos Personales y garantía de los
        derechos digitales (LOPDGDD).
      </p>

      <h2>1. Responsable del tratamiento</h2>
      <p>
        <strong>Yusleidy Caridad Jiménez Pérez</strong>
        <br />
        NIE: Y8199130N
        <br />
        Nombre comercial: Essentia Social Wellness Club
        <br />
        Calle Arure 29, San Isidro, 38611 Santa Cruz de Tenerife, Islas
        Canarias, España
        <br />
        <a href="mailto:info@essentiawellnessclub.com">
          info@essentiawellnessclub.com
        </a>
      </p>

      <h2>2. Datos que recopilamos</h2>
      <p>Podemos recopilar las siguientes categorías de datos personales:</p>
      <ul>
        <li>
          <strong>Datos de identidad:</strong> nombre, apellidos, fecha de
          nacimiento.
        </li>
        <li>
          <strong>Datos de contacto:</strong> dirección de correo electrónico,
          número de teléfono, dirección postal.
        </li>
        <li>
          <strong>Datos de salud:</strong> la información sanitaria que usted
          facilita en nuestro consentimiento informado antes de utilizar
          determinados servicios de bienestar, junto con su firma, que se recoge
          por medios electrónicos (tratados como datos de categoría especial con
          su consentimiento explícito).
        </li>
        <li>
          <strong>Datos de imagen:</strong> fotografías del área tratada para
          documentar su evolución, únicamente con su autorización expresa e
          independiente y sin difusión pública.
        </li>
        <li>
          <strong>Datos de reservas y transacciones:</strong> reservas de
          sesiones, pagos anticipados y sus reembolsos, bonos de sesiones
          adquiridos y su consumo, detalles de membresía y registros de pagos.
          Los pagos con tarjeta los tramita la pasarela Redsys; no almacenamos
          el número de su tarjeta.
        </li>
        <li>
          <strong>Datos de comunicaciones:</strong> mensajes enviados a través
          de nuestro formulario de contacto o por correo electrónico.
        </li>
        <li>
          <strong>Datos técnicos:</strong> dirección IP, tipo de navegador,
          información del dispositivo e identificadores de cookies cuando
          utiliza nuestro sitio web.
        </li>
      </ul>

      <h2>3. Base jurídica del tratamiento</h2>
      <ul>
        <li>
          <strong>Ejecución de un contrato:</strong> tratamiento necesario para
          gestionar su membresía y reservas.
        </li>
        <li>
          <strong>Consentimiento:</strong> comunicaciones de marketing y
          tratamiento de datos de salud; puede retirar su consentimiento en
          cualquier momento.
        </li>
        <li>
          <strong>Interés legítimo:</strong> mejora de nuestros servicios,
          seguridad del sitio web y prevención del fraude.
        </li>
        <li>
          <strong>Obligación legal:</strong> cumplimiento de los requisitos
          fiscales, contables y reglamentarios aplicables.
        </li>
      </ul>

      <h2>4. Cómo utilizamos sus datos</h2>
      <ul>
        <li>Para tramitar membresías, reservas, bonos y pagos.</li>
        <li>
          Para comunicar actualizaciones del servicio y confirmaciones de citas.
        </li>
        <li>
          Para valorar la adecuación y la seguridad del tratamiento a partir de
          su consentimiento informado.
        </li>
        <li>
          Para enviarle, tras su primera sesión, indicaciones de cuidado
          posterior y una invitación a valorar nuestro servicio (interés
          legítimo; puede oponerse en cualquier momento).
        </li>
        <li>
          Para enviar boletines y ofertas promocionales (con su consentimiento).
        </li>
        {/* DRAFT, pending legal review: the purpose of the coupon checks
            (docs/plans/2026-11-28-coupons-apply.md). Its legal basis is the
            booking's own (section 3, contract performance); the owner's
            lawyer must confirm it before this page is published. */}
        <li>
          Para comprobar, cuando aplica un cupón de descuento, que cumple sus
          condiciones (por ejemplo, ser cliente nuevo o suscriptor del boletín),
          a partir del correo de su reserva, de su historial de reservas, de su
          preferencia sobre el boletín, de su idioma preferido y de si figura en
          una lista de clientes seleccionada para esa oferta, y para registrar
          el cupón utilizado en su reserva.
        </li>
        <li>Para mejorar la experiencia en nuestro sitio web y servicios.</li>
        <li>Para cumplir con las obligaciones legales y reglamentarias.</li>
      </ul>
      {/* DRAFT, pending legal review: see docs/plans/2026-11-17-whatsapp-go-live.md
          (section 6). The wording must be checked by a lawyer before this page is
          published. */}
      <p>
        <strong>
          Avisos de la cita y comunicaciones por WhatsApp y correo.
        </strong>{" "}
        Al reservar, tratamos su teléfono y su correo electrónico para enviarle
        la confirmación y el recordatorio de su cita por correo electrónico y
        por WhatsApp. Aceptar los Términos y esta Política en el formulario de
        reserva es lo que lo permite; la base jurídica es la ejecución del
        servicio que ha reservado. Aparte, y solo si marca la casilla opcional
        del formulario, le enviaremos novedades y ofertas de Essentia por correo
        electrónico y por WhatsApp, con base en su consentimiento, que no es
        obligatorio ni condiciona su reserva. Puede darse de baja en cualquier
        momento: respondiendo <strong>BAJA</strong> (o <strong>STOP</strong>) a
        un mensaje de WhatsApp, lo que detiene todos nuestros mensajes por
        WhatsApp; con el enlace de baja de los correos; o escribiéndonos a{" "}
        <a href="mailto:info@essentiawellnessclub.com">
          info@essentiawellnessclub.com
        </a>
        . Si responde BAJA, guardamos su número en una lista de exclusión para
        no volver a escribirle, aunque otra persona lo introduzca después en un
        formulario. Conservamos su consentimiento y su número mientras no se dé
        de baja, y la lista de exclusión mientras sea necesaria para respetar su
        decisión.
      </p>

      <h2>5. Conservación de datos</h2>
      <p>
        Conservamos los datos personales únicamente durante el tiempo necesario
        para los fines descritos anteriormente. Los registros de membresía y
        reservas se conservan durante un mínimo de cinco años para cumplir las
        obligaciones fiscales. Los consentimientos informados firmados se
        conservan durante cinco años desde su última sesión, incluidas las
        versiones anteriores cuando se actualizan, como prueba del
        consentimiento prestado. Los datos de comunicaciones se conservan
        durante dos años. Los datos de marketing se conservan hasta que usted
        retire su consentimiento.
      </p>

      <h2>6. Comunicación de datos</h2>
      <p>No vendemos sus datos personales. Podemos compartir sus datos con:</p>
      <ul>
        {/* DRAFT, pending legal review: the database moves from Insforge to our
            own Supabase installation on a Hostinger server
            (docs/plans/2026-12-02-insforge-to-supabase-migration.md). The
            wording must be checked by a lawyer before this page is published. */}
        <li>
          <strong>Proveedores de servicios</strong> que actúan como encargados
          del tratamiento en virtud de acuerdos vinculantes: Redsys y Banco
          Santander (pagos con tarjeta), Resend (envío de correos electrónicos),
          Google (calendario de nuestro personal), Meta (WhatsApp Business
          Platform: avisos a nuestro personal y mensajes a clientes), Hostinger
          (servidor privado virtual que aloja nuestra base de datos, véase más
          abajo), Vercel (alojamiento del sitio web) y Sentry (supervisión de
          errores técnicos).
        </li>
        <li>
          <strong>Asistentes de inteligencia artificial</strong> (OpenAI /
          ChatGPT y Anthropic / Claude), únicamente cuando nuestro personal los
          conecta a nuestro sistema de gestión para consultar reservas, datos de
          contacto o preparar contenidos. Estos asistentes no reciben en ningún
          caso sus respuestas de salud, su firma ni sus datos de pago.
        </li>
        <li>
          <strong>Autoridades legales:</strong> cuando así lo exija la ley o una
          resolución judicial.
        </li>
      </ul>
      {/* DRAFT, pending legal review: see the note above. The location of the
          server is NOT decided: the bracketed text is a placeholder and must be
          replaced, with the lawyer's agreement, before this page is published. */}
      <p>
        <strong>Dónde se guardan sus datos.</strong> Los datos personales que
        conservamos sobre usted (su cuenta, sus datos de contacto, sus reservas
        y sus consentimientos informados firmados) se guardan en nuestra propia
        base de datos, una instalación de Supabase que gestionamos nosotros en
        un servidor privado virtual contratado a Hostinger. Ese servidor está
        ubicado en [UBICACIÓN DEL SERVIDOR: país y ciudad del centro de datos,
        pendiente de confirmar antes de publicar esta página].
      </p>
      <p>
        Cuando los datos se transfieran fuera del Espacio Económico Europeo,
        garantizamos la existencia de salvaguardias adecuadas (p. ej., cláusulas
        contractuales tipo).
      </p>

      <h2>7. Sus derechos</h2>
      <p>En virtud del RGPD, usted tiene derecho a:</p>
      <ul>
        <li>
          <strong>Acceder</strong> a los datos personales que conservamos sobre
          usted.
        </li>
        <li>
          <strong>Rectificar</strong> datos inexactos o incompletos.
        </li>
        <li>
          <strong>Suprimir</strong> sus datos (&quot;derecho al olvido&quot;)
          cuando no exista base jurídica para su conservación.
        </li>
        <li>
          <strong>Limitar</strong> el tratamiento mientras se investiga una
          reclamación.
        </li>
        <li>
          <strong>Portabilidad de datos:</strong> recibir sus datos en un
          formato estructurado y legible por máquina.
        </li>
        <li>
          <strong>Oponerse</strong> al tratamiento basado en intereses legítimos
          o para marketing directo.
        </li>
        <li>
          <strong>Retirar el consentimiento</strong> en cualquier momento sin
          que ello afecte a la licitud del tratamiento anterior.
        </li>
      </ul>
      <p>
        Para ejercer cualquiera de estos derechos, contáctenos en{" "}
        <a href="mailto:info@essentiawellnessclub.com">
          info@essentiawellnessclub.com
        </a>
        . Responderemos en un plazo de 30 días. También tiene derecho a
        presentar una reclamación ante la Agencia Española de Protección de
        Datos (
        <a href="https://www.aepd.es" target="_blank" rel="noopener noreferrer">
          aepd.es
        </a>
        ).
      </p>

      <h2>8. Cookies</h2>
      <p>
        Utilizamos cookies y tecnologías similares en nuestro sitio web. Para
        más información, consulte nuestra{" "}
        <Link href="/cookies">Política de Cookies</Link>.
      </p>

      <h2>9. Actualizaciones de esta política</h2>
      <p>
        Podemos actualizar esta Política de Privacidad periódicamente. Le
        notificaremos los cambios significativos por correo electrónico o
        mediante un aviso en nuestro sitio web. El uso continuado de nuestros
        servicios tras dichos cambios implica la aceptación de la política
        actualizada.
      </p>

      <h2>10. Contacto</h2>
      <p>
        Para cualquier consulta relacionada con la privacidad, escríbanos a{" "}
        <a href="mailto:info@essentiawellnessclub.com">
          info@essentiawellnessclub.com
        </a>{" "}
        o por correo postal a Calle Arure 29, San Isidro, 38611 Santa Cruz de
        Tenerife, Islas Canarias, España.
      </p>
    </>
  );
}
