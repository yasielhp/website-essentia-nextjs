import Link from "next/link";

/**
 * The privacy page in Spanish.
 *
 * Prose, and a lot of it. It shared a file with the other language, which put
 * two full legal documents in one component and made finding a clause a matter
 * of scrolling past the version you were not looking for.
 *
 * REVIEWED 2026-12-06 against the GDPR (arts. 5, 6, 9, 12 to 22, 28 and 44 to
 * 49), the LOPDGDD, the LSSI (arts. 21 and 22) and the AEPD cookie guide, by
 * the assistant at the owner's request: not a lawyer's opinion. Every fact in
 * it was checked against the code or the live systems that day (what is
 * collected, the providers, where the data is, the retention the code
 * applies); when one of them changes, change this page in the same commit.
 */
export function PrivacyES() {
  return (
    <>
      <h1>Política de Privacidad</h1>
      <p className="text-petroleum-400 mt-1 mb-8 text-xs tracking-widest uppercase">
        Última actualización: diciembre 2026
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
      <p>
        No estamos obligados a designar un delegado de protección de datos. Para
        cualquier cuestión sobre sus datos, escríbanos a la dirección anterior.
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
          adquiridos y su consumo, cupones de descuento utilizados y registros
          de pagos. Los pagos con tarjeta los tramita la pasarela Redsys; no
          almacenamos el número de su tarjeta.
        </li>
        <li>
          <strong>Datos de su cuenta:</strong> su correo, su contraseña (que
          guardamos cifrada de forma irreversible y nadie de Essentia puede
          leer), su idioma preferido y sus preferencias de comunicación.
        </li>
        <li>
          <strong>Datos de comunicaciones:</strong> mensajes enviados a través
          de nuestro formulario de contacto, por correo electrónico o por
          WhatsApp.
        </li>
        <li>
          <strong>Datos técnicos:</strong> dirección IP, tipo de navegador,
          información del dispositivo e identificadores de cookies cuando
          utiliza nuestro sitio web, y los registros de seguridad de su cuenta
          (cada inicio de sesión o petición de código, con su IP, su navegador y
          su resultado).
        </li>
      </ul>
      <p>
        Los datos marcados como obligatorios en nuestros formularios son
        necesarios para gestionar su reserva, su compra o su cuenta; sin ellos
        no podemos prestarle el servicio. Si reserva para otra persona, debe
        haberla informado y contar con su autorización para facilitarnos sus
        datos.
      </p>

      <h2>3. Finalidades y base jurídica</h2>
      <p>
        Tratamos sus datos para las finalidades siguientes, cada una con su base
        jurídica según el artículo 6 del RGPD (y el artículo 9 para los datos de
        salud):
      </p>
      <ul>
        <li>
          <strong>Gestionar sus reservas, bonos, pagos y su cuenta</strong>, y
          enviarle los avisos de su cita: ejecución del contrato que usted
          solicita (art. 6.1.b).
        </li>
        <li>
          <strong>
            Valorar la adecuación y la seguridad del tratamiento a partir de su
            consentimiento informado, y documentar su evolución con fotografías
          </strong>
          : su consentimiento explícito (arts. 6.1.a y 9.2.a), que puede retirar
          en cualquier momento; si lo retira, no podremos realizar los
          tratamientos que lo requieren.
        </li>
        <li>
          <strong>Enviarle novedades y ofertas</strong> por correo electrónico y
          por WhatsApp: su consentimiento (art. 6.1.a y art. 21 de la Ley
          34/2002, LSSI).
        </li>
        <li>
          <strong>
            Enviarle, tras su primera sesión, indicaciones de cuidado posterior
            y una invitación a valorar nuestro servicio
          </strong>
          : nuestro interés legítimo en el seguimiento del servicio prestado
          (art. 6.1.f); puede oponerse en cualquier momento.
        </li>
        <li>
          <strong>
            Proteger las cuentas y el sitio web y prevenir el fraude
          </strong>{" "}
          (límites de intentos, bloqueos y registros de seguridad, supervisión
          de errores técnicos): nuestro interés legítimo en la seguridad de la
          información (art. 6.1.f y considerando 49 del RGPD).
        </li>
        <li>
          <strong>
            Medir el uso de la web y la eficacia de nuestros anuncios
          </strong>{" "}
          con cookies de terceros: su consentimiento (art. 6.1.a y art. 22.2
          LSSI), que da o niega en el aviso de cookies.
        </li>
        <li>
          <strong>Cumplir nuestras obligaciones legales</strong> fiscales,
          contables y de atención a sus derechos: obligación legal (art. 6.1.c).
        </li>
      </ul>

      <h2>4. Cómo utilizamos sus datos</h2>
      <ul>
        <li>Para tramitar reservas, bonos y pagos.</li>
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
        {/* REVIEWED 2026-12-06 (see the header): the purpose of the coupon
            checks (docs/plans/2026-11-28-coupons-apply.md). Its legal basis is
            the booking's own (section 3, contract performance): the check
            decides the price of the booking she is asking for, and reads only
            what is named here. */}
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
      <p>
        No tomamos decisiones basadas únicamente en un tratamiento automatizado
        que produzcan efectos jurídicos sobre usted ni elaboramos perfiles con
        ese fin. La comprobación de un cupón aplica las condiciones públicas de
        la oferta; si no está de acuerdo con el resultado, escríbanos y lo
        revisará una persona.
      </p>
      {/* REVIEWED 2026-12-06 (see the header): see
          docs/plans/2026-11-17-whatsapp-go-live.md (section 6). */}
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
        para los fines descritos anteriormente y, después, bloqueados durante
        los plazos en que puedan exigirse responsabilidades:
      </p>
      <ul>
        <li>
          <strong>Reservas, pagos, bonos y facturas:</strong> mientras dure la
          relación y, después, durante los plazos legales: cuatro años a efectos
          fiscales (Ley 58/2003, General Tributaria) y seis años para la
          documentación contable (artículo 30 del Código de Comercio).
        </li>
        <li>
          <strong>Consentimientos informados firmados y fotografías:</strong>{" "}
          cinco años desde su última sesión, incluidas las versiones anteriores
          cuando se actualizan, como prueba del consentimiento prestado (plazo
          general de prescripción de las acciones personales, artículo 1964 del
          Código Civil).
        </li>
        <li>
          <strong>Su cuenta:</strong> mientras no la cierre. Si nos pide
          cerrarla, la suprimimos y conservamos solo lo que la ley nos obliga a
          guardar.
        </li>
        <li>
          <strong>Registros de seguridad de las cuentas:</strong> 12 meses; se
          borran automáticamente después.
        </li>
        <li>
          <strong>Mensajes del formulario de contacto:</strong> dos años.
        </li>
        <li>
          <strong>Datos de marketing:</strong> hasta que retire su
          consentimiento; la lista de exclusión de WhatsApp, mientras sea
          necesaria para respetar su baja.
        </li>
        <li>
          <strong>Copias de seguridad:</strong> la base de datos se copia cada
          día, cifrada. Las copias diarias se guardan 14 días, las semanales 70
          días y las copias fuera del servidor 35 días; un dato que borramos
          desaparece de las copias cuando estas caducan.
        </li>
      </ul>

      <h2>6. Comunicación de datos</h2>
      <p>No vendemos sus datos personales. Podemos compartir sus datos con:</p>
      <ul>
        {/* REVIEWED 2026-12-06 (see the header): the database moves from
            Insforge to our own Supabase installation on a Hostinger server
            (docs/plans/2026-12-02-insforge-to-supabase-migration.md); the
            encrypted offsite backups are on Cloudflare R2 in the EU
            jurisdiction; Sentry's account is in its EU region (Germany). */}
        <li>
          <strong>Proveedores de servicios</strong> que actúan como encargados
          del tratamiento en virtud de acuerdos vinculantes (art. 28 RGPD):
          Redsys y Banco Santander (pagos con tarjeta), Resend (envío de correos
          electrónicos), Google (calendario de nuestro personal), Meta (WhatsApp
          Business Platform: avisos a nuestro personal y mensajes a clientes),
          Cloudflare (copias de seguridad cifradas, guardadas en la Unión
          Europea; Cloudflare no puede leerlas), Hostinger (servidor privado
          virtual que aloja nuestra base de datos, véase más abajo), Vercel
          (alojamiento del sitio web) y Sentry (supervisión de errores técnicos,
          con servidores en Alemania).
        </li>
        <li>
          <strong>Asistentes de inteligencia artificial</strong> (OpenAI /
          ChatGPT y Anthropic / Claude), únicamente cuando nuestro personal los
          conecta a nuestro sistema de gestión para consultar reservas, datos de
          contacto o preparar contenidos. Estos asistentes no reciben en ningún
          caso sus respuestas de salud, su firma ni sus datos de pago.
        </li>
        <li>
          <strong>Google, Microsoft y Meta, a través de cookies</strong>, solo
          si las acepta en el aviso de cookies: Google Analytics y Microsoft
          Clarity (medición del uso de la web) y el píxel de Meta (medición de
          anuncios). Meta y Essentia son corresponsables de la recogida y
          transmisión de esos datos a Meta; cada una lo es de su uso posterior.
          Los detalles están en la{" "}
          <Link href="/cookies">Política de Cookies</Link>.
        </li>
        <li>
          <strong>Autoridades legales:</strong> cuando así lo exija la ley o una
          resolución judicial.
        </li>
      </ul>
      {/* REVIEWED 2026-12-06 (see the header). The location of the server is
          Paris, France (owner, 2026-12-04, read in Hostinger's panel), inside
          the EEA. If the server moves, change this paragraph and its test. */}
      <p>
        <strong>Dónde se guardan sus datos.</strong> Los datos personales que
        conservamos sobre usted (su cuenta, sus datos de contacto, sus reservas
        y sus consentimientos informados firmados) se guardan en nuestra propia
        base de datos, una instalación de Supabase que gestionamos nosotros en
        un servidor privado virtual contratado a Hostinger. Ese servidor está
        ubicado en París (Francia), dentro del Espacio Económico Europeo. Sus
        copias de seguridad cifradas se guardan en ese mismo servidor y en
        Cloudflare, dentro de la Unión Europea.
      </p>
      <p>
        <strong>Transferencias internacionales.</strong> Algunos proveedores
        (Google, Meta, Microsoft, Vercel, Resend, OpenAI y Anthropic) son
        empresas de Estados Unidos o pueden acceder a los datos desde allí. Esas
        transferencias se amparan en la decisión de adecuación de la Comisión
        Europea sobre el Marco de Privacidad de Datos UE-EE. UU., cuando la
        empresa está adherida a él, o en las cláusulas contractuales tipo
        aprobadas por la Comisión. Puede pedirnos una copia de estas garantías
        escribiendo a{" "}
        <a href="mailto:info@essentiawellnessclub.com">
          info@essentiawellnessclub.com
        </a>
        .
      </p>

      <h2>7. Seguridad</h2>
      <p>
        Aplicamos medidas técnicas y organizativas adecuadas al riesgo: conexión
        cifrada (HTTPS), contraseñas guardadas cifradas de forma irreversible,
        acceso al sistema de gestión solo para el personal autorizado y según su
        función, límites de intentos de acceso, copias de seguridad diarias
        cifradas y servidores en la Unión Europea.
      </p>

      <h2>8. Sus derechos</h2>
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
          <strong>Limitar</strong> el tratamiento en los casos previstos en el
          artículo 18 del RGPD.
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
        Para ejercer cualquiera de estos derechos, escríbanos a{" "}
        <a href="mailto:info@essentiawellnessclub.com">
          info@essentiawellnessclub.com
        </a>{" "}
        o por correo postal a la dirección del apartado 1. Si tenemos dudas
        razonables sobre su identidad, podremos pedirle información adicional
        para confirmarla. Responderemos en el plazo de un mes, que puede
        ampliarse dos meses más en casos complejos; le avisaremos si es así.
        También tiene derecho a presentar una reclamación ante la Agencia
        Española de Protección de Datos (
        <a href="https://www.aepd.es" target="_blank" rel="noopener noreferrer">
          aepd.es
        </a>
        ).
      </p>

      <h2>9. Menores</h2>
      <p>
        Nuestros servicios se dirigen a personas mayores de edad. No tratamos
        conscientemente datos de menores de 14 años sin el consentimiento de sus
        padres o tutores (artículo 7 de la LOPDGDD). Si cree que un menor nos ha
        facilitado sus datos, escríbanos y los suprimiremos.
      </p>

      <h2>10. Cookies</h2>
      <p>
        Utilizamos cookies y tecnologías similares en nuestro sitio web. Para
        más información, consulte nuestra{" "}
        <Link href="/cookies">Política de Cookies</Link>.
      </p>

      <h2>11. Actualizaciones de esta política</h2>
      <p>
        Podemos actualizar esta Política de Privacidad para reflejar cambios en
        nuestros servicios o en la ley. La fecha de arriba indica la última
        actualización, y le avisaremos de los cambios importantes por correo
        electrónico o mediante un aviso en nuestro sitio web. Si un cambio
        requiere su consentimiento, se lo pediremos.
      </p>

      <h2>12. Contacto</h2>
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
