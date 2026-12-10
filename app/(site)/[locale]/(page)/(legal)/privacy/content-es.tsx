import Link from "next/link";
import { legalHref } from "@/lib/legal-href";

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
 *
 * REVIEWED 2026-12-07, by the same reviewer and with the same caveat (the
 * assistant, at the owner's request: not a lawyer's opinion): the paragraphs
 * about WhatsApp conversations and the automatic assistant (sections 2 to 6,
 * each marked `REVIEWED 2026-12-07` in a comment), written for the WhatsApp
 * inbox and the AI assistant's playground
 * (docs/plans/2026-12-06-whatsapp-inbox-plan.md). What that review settled:
 *  - Conversations a person starts: legitimate interest and, for an
 *    appointment or a service, pre-contractual steps (Arts. 6(1)(f) and (b)).
 *  - Health details she volunteers (Art. 9): we do not ask for them and ask
 *    her not to send them; sending them all the same is her express
 *    authorisation to use them only to answer her (Art. 9(2)(a)), withdrawn by
 *    asking for the conversation to be deleted. Access is administrators only.
 *  - Meta (WhatsApp) is a processor under WhatsApp's Business Data Processing
 *    Terms and keeps a received file only for a short time (7 days on
 *    2026-12-07, Cloud API media reference): the text gives no figure.
 *  - The buttons of the booking page that open WhatsApp (wa.me) are only
 *    a link with the centre's number and a first message written in the
 *    translations; the one thing that varies is the name of the booking
 *    step, never anything typed in the form. The site sends nothing: the
 *    visitor sends the message from WhatsApp, and then it is one of the
 *    conversations above. On 2026-12-09 the same paragraph gained the
 *    buttons of the page where a booking is paid by link (a fixed first
 *    message per state of the page, no booking named, nothing of the link),
 *    by the same reviewer: its mark says `REVIEWED 2026-12-09`.
 *  - The inbox's automatic welcome (one fixed text an administrator writes,
 *    sent by a rule to a number that writes for the first time or after 30
 *    days of silence) contains no name and no personal data, only reads the
 *    number (to send it) and the language of her record (to pick the text),
 *    and is not the assistant;
 *    it is stored like any message and never goes to a STOP or a BAJA. It
 *    is off until an administrator turns it on.
 *  - Subscribing from the welcome window (a window of kind `capture`): only an
 *    e-mail address and a ticked box are asked; the address is subscribed
 *    unless it unsubscribed before (then nothing is sent); the coupon's code
 *    goes by e-mail and is never in the window; the e-mail carries the
 *    unsubscribe link and is not copied to the office.
 *  - Anthropic is a processor: its Data Processing Addendum is part of its
 *    Commercial Terms (no signature needed), the contracting entity for an EEA
 *    customer is Anthropic Ireland, Limited, transfers are under the standard
 *    contractual clauses, it does not train on customer content and deletes
 *    inputs and outputs within 30 days (all read on Anthropic's own pages on
 *    2026-12-07). THE API ACCOUNT MUST BE THE CENTRE'S OWN for that contract to
 *    bind Anthropic to the centre.
 *  - Tests of the assistant use invented clients; a real person's record only
 *    when it is a team member's own or that person agreed beforehand. That is
 *    a promise of this page: the playground says it where a contact is chosen.
 *  - The tests and ratings have no fixed period: the text gives the criterion
 *    (Art. 13(2)(a)) and the right to have them erased.
 *
 * REVIEWED 2026-12-08, by the same reviewer and with the same caveat (the
 * assistant, at the owner's request: not a lawyer's opinion): the paragraphs
 * about gift cards (sections 2 to 5, each marked `REVIEWED 2026-12-08` in a
 * comment), written for the gifts page and the Terms' clause 3.6
 * (docs/plans/2026-12-07-correcciones-web-implementation-notes.md, section 9).
 * What that review settled:
 *  - The buyer is the party of the contract (Art. 6(1)(b)). The recipient
 *    never gave us her data: it comes from the buyer, and the text says so
 *    (Art. 14(2)(f)) and the card's own e-mail, the first contact with her,
 *    repeats it with a link to this page (Art. 14(3)(b)). Delivering the gift
 *    is the buyer's and the centre's legitimate interest (Art. 6(1)(f)); using
 *    it is a booking (Art. 6(1)(b)). She is subscribed to nothing.
 *  - The sale's record (buyer, amount, the bank's order) is kept like every
 *    payment (4 and 6 years). The recipient's name, e-mail and the dedication
 *    have NO automatic purge today (`gift_cards` has no DELETE and nothing
 *    runs over it): the text gives the criterion and the right to ask, as it
 *    does for the assistant's tests. A purge is the open item (question 7 of
 *    the notes); when it exists the text gives its figure and the test reads
 *    it from the code.
 * STILL OPEN: a button to erase one conversation before its 12 months (today
 * it is done on request, by hand). BEFORE THE ASSISTANT IS CONNECTED TO
 * WHATSAPP (step 2b): change the sentence that says it is not, in the same
 * commit; do a data protection impact assessment (Art. 35: a new technology
 * that may meet health details); and keep the assistant introducing itself as
 * automatic (Art. 50 of the EU AI Act). `payment-policy.test.tsx` pins both.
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
        {/* REVIEWED 2026-12-08 (see the header): the gift cards' data, read
            from the table gift_cards (insforge/migrations/20261207_gift_cards.sql):
            the buyer's name and e-mail, the recipient's name and e-mail, the
            dedication (500 characters at most), the order of the bank. */}
        <li>
          <strong>Datos de tarjetas regalo:</strong> de quien compra, su nombre,
          su correo electrónico y los datos del pago; de quien recibe el regalo,
          su nombre y su correo electrónico, que nos facilita quien lo regala, y
          la dedicatoria que quien regala haya escrito, si la hay.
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
        {/* REVIEWED 2026-12-07 (see the header): what the WhatsApp inbox
            stores (app/lib/whatsapp/inbox/: every inbound kind, STOP and BAJA
            included, the sender's number and profile name, and what the team
            answers with its delivery state). */}
        <li>
          <strong>Conversaciones de WhatsApp:</strong> los mensajes que nos
          escribe al número de WhatsApp del centro (texto y también las fotos,
          notas de voz, audios, vídeos, documentos, ubicaciones y contactos que
          comparta, las reacciones y las respuestas con botones; un mensaje BAJA
          o STOP también se guarda), su número de teléfono, el nombre de su
          perfil de WhatsApp y lo que le respondemos, con el estado de cada
          mensaje (enviado, entregado, leído o fallido). No le pedimos datos de
          salud por WhatsApp y le rogamos que no nos los envíe por este canal;
          si aun así nos los cuenta, se guardan con la conversación.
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
        {/* REVIEWED 2026-12-08 (see the header): the legal bases of the gift
            cards. The buyer contracts (6.1.b); the recipient is a third party
            whose data the buyer gives: delivering the gift is legitimate
            interest (6.1.f), using it is a booking (6.1.b). */}
        <li>
          <strong>
            Vender y entregar tarjetas regalo y gestionar su canje
          </strong>
          : con quien compra, la ejecución del contrato de compra (art. 6.1.b);
          con quien recibe el regalo, nuestro interés legítimo y el de quien lo
          regala en entregárselo (art. 6.1.f) y, cuando la usa, la ejecución de
          la reserva de su sesión (art. 6.1.b). No se la suscribe a ninguna
          lista.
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
        {/* REVIEWED 2026-12-07 (see the header): the legal bases of the
            conversations and of the assistant's tests. Health details a
            client volunteers: we ask her not to send them, and sending them
            is her express authorisation for the one purpose of answering. */}
        <li>
          <strong>
            Atenderle por WhatsApp cuando nos escribe al número del centro
          </strong>{" "}
          (leer su mensaje y responderle): nuestro interés legítimo en atender a
          quien se dirige a nosotros por iniciativa propia y, cuando el mensaje
          trata de una cita o de un servicio que quiere contratar, la aplicación
          de medidas precontractuales o del contrato que solicita (arts. 6.1.f y
          6.1.b); puede oponerse en cualquier momento. No le pedimos datos de
          salud por este canal: los que necesitamos para un tratamiento se
          recogen solo en el consentimiento informado. Si aun así nos envía
          datos de salud por iniciativa propia, al hacerlo nos autoriza de forma
          expresa a tratarlos con el único fin de responderle (arts. 6.1.a y
          9.2.a); no los usamos para nada más y puede retirar esa autorización
          en cualquier momento pidiéndonos que borremos la conversación.
        </li>
        <li>
          <strong>
            Probar y corregir nuestro asistente automático de atención por
            WhatsApp
          </strong>
          , que solo manejan las personas administradoras: nuestro interés
          legítimo en la calidad de la atención (art. 6.1.f); puede oponerse en
          cualquier momento. Las pruebas se hacen con clientas inventadas o con
          las fichas de las propias personas del equipo; la ficha de otra
          persona solo se usa si esta lo ha autorizado antes (art. 6.1.a).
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
        <li>
          Para tramitar reservas, bonos, tarjetas regalo y pagos (véase el
          párrafo sobre tarjetas regalo más abajo).
        </li>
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
        <li>
          Para atenderle cuando nos escribe por WhatsApp y para probar y
          corregir nuestro asistente automático de atención (véanse los dos
          párrafos sobre WhatsApp más abajo).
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
        un mensaje de WhatsApp, lo que detiene todos nuestros avisos, plantillas
        y campañas por WhatsApp; con el enlace de baja de los correos; o
        escribiéndonos a{" "}
        <a href="mailto:info@essentiawellnessclub.com">
          info@essentiawellnessclub.com
        </a>
        . Si responde BAJA, guardamos su número en una lista de exclusión para
        no volver a escribirle, aunque otra persona lo introduzca después en un
        formulario. Conservamos su consentimiento y su número mientras no se dé
        de baja, y la lista de exclusión mientras sea necesaria para respetar su
        decisión.
      </p>
      {/* REVIEWED 2026-12-07 (see the header): subscribing from the welcome
          window (app/lib/promo/subscribe.ts and welcome-code.ts). Facts read
          from the code: a window of kind `capture` asks for an e-mail address
          and a ticked box; the address goes through subscribeUnlessUnsubscribed
          (an unsubscribed address stays off and is e-mailed nothing); the
          coupon's code is e-mailed to it, never shown in the window; the
          e-mail carries the unsubscribe link and is not copied to the office;
          nothing else (no name, no phone) is asked; WhatsApp marketing consent
          is not touched. The footer's form is the other way in. */}
      <p>
        <strong>Suscribirse desde la web.</strong> También puede suscribirse a
        nuestras novedades dándonos su correo electrónico y marcando la casilla
        de consentimiento en el pie de la web o, cuando está activa, en la
        ventana de bienvenida. Tratamos entonces su correo para suscribirle al
        boletín y, si la ventana lo ofrece, para enviarle por correo el código
        de bienvenida que anuncia: el código no se muestra en la ventana, se
        envía solo a esa dirección. No le pedimos su nombre ni ningún otro dato.
        La base jurídica es su consentimiento (art. 6.1.a y art. 21 de la Ley
        34/2002, LSSI), que puede retirar en cualquier momento con el enlace de
        baja que lleva cada correo, también el del código, o escribiéndonos a{" "}
        <a href="mailto:info@essentiawellnessclub.com">
          info@essentiawellnessclub.com
        </a>
        ; quien se dio de baja antes no se vuelve a suscribir por esta vía ni
        recibe el código. El envío lo hace Resend, como encargado del
        tratamiento.
      </p>
      {/* REVIEWED 2026-12-08 (see the header): what the gift cards do with the
          recipient's data, and the information Art. 14 asks for when the data
          did not come from her: the source (the buyer), the purpose, the
          processors (Resend sends both e-mails, Redsys takes the payment), that
          she is subscribed to nothing, her rights. The card's e-mail
          (app/emails/templates/gift-card.ts) repeats the source and links
          here. */}
      <p>
        <strong>Tarjetas regalo.</strong> Si alguien le ha regalado una tarjeta,
        le escribimos porque esa persona nos ha facilitado su nombre y su correo
        electrónico y, si quiso, una dedicatoria. Usamos esos datos solo para
        enviarle la tarjeta el día que quien la regala eligió y para gestionar
        su uso cuando nos contacte con el código; no la suscribimos al boletín
        ni le enviamos nada más, y la tarjeta que recibe no muestra el precio.
        Quien regala recibe un justificante en su correo y nos facilita sus
        propios datos como en cualquier compra. El envío de ambos correos lo
        hace Resend, y el pago lo tramita Redsys, como encargados del
        tratamiento. Si no quiere recibir la tarjeta o quiere que suprimamos sus
        datos, escríbanos a{" "}
        <a href="mailto:info@essentiawellnessclub.com">
          info@essentiawellnessclub.com
        </a>{" "}
        y lo haremos; puede ejercer también sus demás derechos como se explica
        en el apartado 8. Le pedimos que no escriba datos de salud en la
        dedicatoria.
      </p>
      {/* REVIEWED 2026-12-07 (see the header): what the inbox does with a
          conversation. Facts from app/lib/whatsapp/inbox/ (admin-only door,
          the 60 s signed address of a file (the thread's lines of the
          system's notices were taken out on 2026-12-07, and their sentence
          with them), the 15-minute alert email without any message text, the 24-hour
          window, no template to a number that said BAJA or STOP) and from the
          plan's confirmed decisions (opening hours 08:00 to 17:00 Canary time,
          the alert goes to the centre's own address). */}
      <p>
        <strong>Atención por WhatsApp.</strong> Si usted escribe al número de
        WhatsApp del centro, guardamos su mensaje y lo que le respondemos para
        atenderle. Solo lo leen y le responden las personas administradoras,
        desde nuestro panel de gestión; el resto del personal y las
        colaboradoras no tienen acceso. Los archivos que nos envía se copian a
        un almacén privado, sin dirección pública, y solo se abren con un enlace
        que caduca a los 60 segundos y que el sistema da únicamente a una
        persona administradora. Si una persona espera 15 minutos o más sin
        respuesta dentro del horario del centro (de 08:00 a 17:00, hora de
        Canarias), enviamos un correo interno a la oficina, a través de Resend,
        con cuántas conversaciones esperan, el nombre con el que conocemos a
        cada persona (el de su ficha, o el de su perfil de WhatsApp, o su
        número) y desde cuándo; ese correo nunca incluye el texto de sus
        mensajes. Como todo mensaje de WhatsApp, el suyo pasa por Meta, que lo
        transporta como encargado del tratamiento y conserva los archivos que
        usted envía solo de forma temporal, para que podamos recogerlos. El uso
        que usted hace de la aplicación de WhatsApp se rige además por las
        condiciones y la política de privacidad de WhatsApp.
      </p>
      <p>
        Le respondemos con texto libre durante las 24 horas siguientes a su
        último mensaje y, pasado ese plazo, solo con una plantilla aprobada de
        WhatsApp. Si ha enviado BAJA o STOP, no le enviamos ninguna plantilla,
        aviso ni campaña, pasen las horas que pasen; solo podemos responderle
        con texto libre, dentro de esas 24 horas, a un mensaje que usted nos
        haya escrito.
      </p>
      {/* REVIEWED 2026-12-09 (see the header): the buttons that open
          WhatsApp, of the booking page (app/components/sections/booking/
          booking-ways.tsx and help-button.tsx) and of the page where a
          booking is paid by link (app/components/sections/booking/pay/
          pay-page-content.tsx), the address built by
          app/lib/whatsapp-link.ts. Facts read from the code: each is only a
          link to wa.me with the centre's number and a first message written
          in the translations; on the booking page the one thing that varies
          is the NAME of the booking step the visitor is on, and nothing she
          typed in the form reaches it; on the payment page the message is a
          fixed sentence per state of the page (booking.payLink.*.
          contactMessage) that names no booking and carries no part of the
          link. The site sends no message: she does, from WhatsApp. */}
      <p>
        <strong>Botones que abren WhatsApp.</strong> En la página de reserva hay
        botones («Consultar por WhatsApp» y «¿Necesitas ayuda?») que abren
        WhatsApp en una pestaña nueva, con el número del centro y un primer
        mensaje ya escrito: una petición de asesoramiento o, en el botón de
        ayuda, el nombre del paso de la reserva en el que está. La página en la
        que se paga una reserva con el enlace que le enviamos tiene botones
        parecidos («¿Tienes alguna duda? Escríbenos por WhatsApp», «Pedir un
        enlace nuevo» o «Escribirnos por WhatsApp»), con un primer mensaje fijo
        que no nombra su reserva ni contiene el enlace de pago. Son solo un
        enlace (wa.me, un servicio de WhatsApp que pertenece a Meta y se rige
        por sus propias condiciones y política de privacidad): nuestra web no
        envía ese mensaje ni incluye en él nada de lo que usted haya escrito en
        el formulario, y no sale hasta que usted lo envía desde la aplicación de
        WhatsApp. Si lo envía, es un mensaje como cualquier otro de los
        descritos en esta sección y se trata igual.
      </p>
      {/* REVIEWED 2026-12-07 (see the header): the inbox's automatic welcome
          (app/lib/whatsapp/inbox/welcome.ts and welcome-rules.ts). Facts read
          from the code: one fixed text written by an administrator in
          Settings, the same for everybody of a language, sent by a rule and
          not by the assistant; no name and no variable in it; only to a
          number that writes for the first time or after
          WELCOME_AFTER_SILENCE_DAYS days without any message either way (the
          figure is pinned by payment-policy.test.tsx); never to a number on
          the STOP list or whose contact opted out; always inside the 24 hours
          (she wrote first); it is stored in the conversation like any message
          and it does not count as an answer. It is switched off until an
          administrator writes the text and turns it on. */}
      <p>
        <strong>Mensaje de bienvenida automático.</strong> El centro puede tener
        activado un mensaje de bienvenida: si usted escribe por primera vez a
        nuestro número, o después de 30 días sin que haya habido ningún mensaje
        entre usted y nosotros, el sistema le responde por sí solo, una vez, con
        un texto fijo que escribe una persona administradora y que es igual para
        todas las personas que usan su mismo idioma. No es una respuesta
        personal: no incluye su nombre ni ningún otro dato suyo, y para enviarlo
        solo se tienen en cuenta su número y, si tiene ficha, el idioma que
        consta en ella para elegir el texto; y no se envía a quien haya escrito
        BAJA o STOP. Se guarda en la conversación como cualquier otro mensaje y
        una persona del equipo sigue atendiendo su mensaje como siempre.
      </p>
      {/* REVIEWED 2026-12-07 (see the header): the assistant of phase 2a
          (app/lib/whatsapp/agent/). IT IS NOT CONNECTED TO WHATSAPP: no
          webhook launches it and no client's message reaches the model. The
          sentence that says so must change in the same commit as step 2b.
          What a turn, a suggestion and a repetition send is the list the
          agent build reported (tools.ts, prompt.ts, suggest.ts, rerun.ts).
          Anthropic's contract, entity, transfer mechanism, training and
          retention terms as read on its own pages on 2026-12-07 (the header
          has the list). */}
      <p>
        <strong>
          Asistente automático de atención por WhatsApp (en pruebas).
        </strong>{" "}
        Estamos preparando un asistente de inteligencia artificial para atender
        el WhatsApp del centro. Hoy no está conectado a WhatsApp: no responde a
        ninguna persona y los mensajes que usted nos escribe no se envían a su
        proveedor. Antes de conectarlo actualizaremos esta Política; cuando lo
        esté, se presentará siempre como asistente automático y usted podrá
        pedir en cualquier momento que le atienda una persona. Solo lo prueban
        las personas administradoras desde el panel, haciéndose pasar por una
        clienta inventada o, si lo eligen, por un contacto que ya existe: su
        propia ficha o la de otra persona del equipo, y la de cualquier otra
        persona solo si esta lo ha autorizado antes. Su proveedor es Anthropic
        (Anthropic Ireland, Limited; el modelo se ejecuta en Estados Unidos),
        que actúa como encargado del tratamiento en virtud de su acuerdo de
        tratamiento de datos, que incorpora las cláusulas contractuales tipo de
        la Comisión Europea (véase el apartado 6). Según sus condiciones,
        Anthropic no usa estos datos para entrenar sus modelos y los borra de
        sus sistemas en un plazo de 30 días, salvo que deba conservarlos más
        tiempo por ley o para investigar un uso indebido. En una prueba,
        Anthropic recibe las instrucciones del asistente, los mensajes que la
        persona administradora escribe como si fuera la clienta, las respuestas
        anteriores del asistente y lo que el asistente consulta: los
        tratamientos con su duración y su precio, los huecos libres, el enlace
        de reserva y el motivo que escribe cuando pasaría una conversación a una
        persona. Con una clienta inventada no se envía ningún dato de ninguna
        persona real. Si se ha elegido un contacto que ya existe, se envían
        además su nombre de pila y sus citas próximas y las más recientes
        pasadas, cada una solo con el tratamiento, el día, la hora y el estado;
        nunca sus notas, sus apellidos, su dirección, su teléfono, su correo ni
        sus datos de pago. Las personas administradoras también pueden pedir que
        Anthropic proponga cambios en las instrucciones del asistente a partir
        de conversaciones de prueba valoradas, o que repita conversaciones de
        prueba guardadas: se envían entonces esas conversaciones, que pueden
        repetir datos de citas si el asistente los escribió en una respuesta, y
        una conversación hecha con un contacto que ya existe vuelve a leer sus
        citas. Guardamos en nuestro servidor las conversaciones de prueba (con
        lo que el asistente consultó) y las valoraciones de las personas
        administradoras (con una copia de la conversación hasta la respuesta
        valorada): cada conversación de prueba la ve solo quien la hizo, y las
        valoraciones y su copia las ven todas las personas administradoras.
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
        {/* REVIEWED 2026-12-08 (see the header): gift_cards has no DELETE and
            nothing purges it (the plan's question 7): the recipient's name,
            e-mail and dedication have NO automatic period, so the text gives
            the criterion and the right to ask. When a purge exists, write its
            figure here and have the test read it from the code. */}
        <li>
          <strong>Tarjetas regalo:</strong> el registro de la venta (quién
          compra, el importe y el pedido del banco), durante los mismos plazos
          que las demás reservas, pagos y facturas. El nombre, el correo y la
          dedicatoria de quien recibe el regalo, mientras la tarjeta pueda
          canjearse y, después, mientras puedan exigirse responsabilidades
          derivadas de la venta; no tienen un plazo de borrado automático, y si
          quien recibió el regalo nos pide que los suprimamos, los suprimimos de
          la tarjeta.
        </li>
        <li>
          <strong>Datos de marketing:</strong> hasta que retire su
          consentimiento; la lista de exclusión de WhatsApp, mientras sea
          necesaria para respetar su baja.
        </li>
        {/* REVIEWED 2026-12-07 (see the header): RETENTION_MONTHS = 12 in
            app/lib/whatsapp/inbox/retention.ts, run by the cron of the inbox;
            the list of numbers that said BAJA or STOP
            (whatsapp_suppressed_phones) is not touched by that purge and has
            no expiry; nothing purges the assistant's tables: the text gives the
            criterion, not a period. */}
        <li>
          <strong>Conversaciones de WhatsApp:</strong> 12 meses desde el último
          mensaje de cada conversación; pasado ese plazo se borran
          automáticamente la conversación, sus mensajes y sus archivos. Las
          copias de seguridad cifradas hechas antes del borrado conservan esos
          datos hasta que caducan (véase más abajo). La lista de números que han
          enviado BAJA o STOP no se toca en ese borrado y no caduca, para no
          volver a enviarles avisos ni campañas. Si quiere que borremos una
          conversación antes de ese plazo, pídanoslo como se explica en el
          apartado 8 y la borraremos.
        </li>
        <li>
          <strong>Pruebas y valoraciones del asistente automático:</strong> las
          conversaciones de prueba, las valoraciones y las versiones de sus
          instrucciones se conservan mientras el asistente esté en pruebas o en
          uso, porque son el historial con el que se corrige; no tienen un plazo
          de borrado automático. Si una prueba se hizo con su ficha de contacto,
          puede pedirnos en cualquier momento que la borremos y la borraremos.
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
          Business Platform: avisos a nuestro personal, mensajes a clientes y
          las conversaciones que usted inicia con nosotros), Cloudflare (copias
          de seguridad cifradas, guardadas en la Unión Europea; Cloudflare no
          puede leerlas), Hostinger (servidor privado virtual que aloja nuestra
          base de datos, véase más abajo), Vercel (alojamiento del sitio web) y
          Sentry (supervisión de errores técnicos, con servidores en Alemania).
        </li>
        <li>
          <strong>Asistentes de inteligencia artificial</strong> (OpenAI /
          ChatGPT y Anthropic / Claude), únicamente cuando nuestro personal los
          conecta a nuestro sistema de gestión para consultar reservas, datos de
          contacto o preparar contenidos. Estos asistentes no reciben en ningún
          caso sus respuestas de salud, su firma ni sus datos de pago. Además,
          Anthropic es el proveedor del asistente automático de atención por
          WhatsApp que estamos probando: solo recibe lo que se describe en el
          apartado 4.
        </li>
        <li>
          <strong>Google, Microsoft y Meta, a través de cookies</strong>, solo
          si las acepta en el aviso de cookies: Google Analytics y Microsoft
          Clarity (medición del uso de la web) y el píxel de Meta (medición de
          anuncios). Meta y Essentia son corresponsables de la recogida y
          transmisión de esos datos a Meta; cada una lo es de su uso posterior.
          Los detalles están en la{" "}
          <Link href={legalHref("es", "/cookies")}>Política de Cookies</Link>.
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
        conservamos sobre usted (su cuenta, sus datos de contacto, sus reservas,
        sus consentimientos informados firmados y sus conversaciones de WhatsApp
        con nosotros) se guardan en nuestra propia base de datos, una
        instalación de Supabase que gestionamos nosotros en un servidor privado
        virtual contratado a Hostinger. Ese servidor está ubicado en París
        (Francia), dentro del Espacio Económico Europeo. Sus copias de seguridad
        cifradas se guardan en ese mismo servidor y en Cloudflare, dentro de la
        Unión Europea. Los archivos que nos envía por WhatsApp se guardan en un
        almacén privado de ese mismo servidor.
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
        <Link href={legalHref("es", "/cookies")}>Política de Cookies</Link>.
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
