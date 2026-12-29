/**
 * The terms page in Spanish.
 *
 * Prose, and a lot of it. It shared a file with the other language, which put
 * two full legal documents in one component and made finding a clause a matter
 * of scrolling past the version you were not looking for.
 */
export function TermsES() {
  return (
    <>
      <h1>Términos y Condiciones</h1>
      <p className="text-petroleum-400 mt-1 mb-8 text-xs tracking-widest uppercase">
        Última actualización: diciembre 2026
      </p>

      <p>
        Los presentes Términos y Condiciones (&quot;Términos&quot;) rigen el
        acceso y uso de las instalaciones, servicios y sitio web de Essentia
        Social Wellness Club (&quot;Essentia&quot;, &quot;nosotros&quot;,
        &quot;nos&quot;). Al hacerse socio, realizar una reserva o utilizar
        nuestros servicios, usted acepta quedar vinculado por estos Términos.
      </p>

      <h2>1. Servicios</h2>
      <p>
        Essentia ofrece una selección curada de servicios de longevidad y
        bienestar, que incluyen, entre otros, terapia de contraste, terapia de
        luz roja, cámaras hiperbáricas, terapia intravenosa, terapias manuales y
        drenaje linfático, terapias faciales, bonos de sesiones, tarjetas
        regalo, sesiones de respiración y consultas médicas. La disponibilidad
        de los servicios puede variar en función de su nivel de membresía y el
        calendario de reservas.
      </p>

      <h2>2. Membresía</h2>
      <h3>2.1 Niveles</h3>
      <p>
        Essentia ofrece tres niveles de membresía: Essential, Premium y Founder.
        Cada nivel otorga distintos grados de acceso a las instalaciones,
        derechos de reserva prioritaria y beneficios adicionales descritos en
        nuestra página de membresías.
      </p>
      <h3>2.2 Requisitos de acceso</h3>
      <p>
        La membresía está abierta a personas mayores de 18 años. Essentia se
        reserva el derecho de rechazar o cancelar una membresía a su entera
        discreción.
      </p>
      <h3>2.3 Cuotas de membresía</h3>
      <p>
        Las cuotas de membresía se facturan mensual o anualmente según lo
        seleccionado en el momento del registro. Las cuotas no son reembolsables
        salvo cuando así lo exija la legislación aplicable. Nos reservamos el
        derecho de ajustar los precios con un preaviso escrito de 30 días.
      </p>
      <h3>2.4 Cancelación</h3>
      <p>
        Las membresías mensuales pueden cancelarse con un preaviso escrito de 30
        días. Las membresías anuales no podrán cancelarse a mitad de periodo,
        salvo en circunstancias excepcionales a la entera discreción de
        Essentia. Las solicitudes de cancelación deben enviarse a{" "}
        <a href="mailto:info@essentiawellnessclub.com">
          info@essentiawellnessclub.com
        </a>
        .
      </p>

      <h2>3. Reservas</h2>
      <h3>3.1 Reservaciones y pago anticipado</h3>
      <p>
        Determinados servicios e instalaciones requieren reserva previa. Las
        reservas pueden realizarse a través de nuestro sitio web o contactando
        directamente con nosotros.
      </p>
      <p>
        Las reservas realizadas a través del sitio web requieren el pago del
        importe íntegro de la sesión en el momento de reservar, al que podrá
        aplicarse el descuento que se muestre en ese momento. La reserva queda
        confirmada únicamente cuando el pago ha sido registrado; si el pago no
        se completa en un plazo de 30 minutos, la hora reservada se libera
        automáticamente. En las reservas realizadas por teléfono o
        presencialmente, Essentia podrá requerir igualmente el pago anticipado
        de la sesión.
      </p>
      {/* REVIEWED 2026-12-09: the payment link (point 2.5 of the corrections).
          The 24 hours are read from the code by payment-policy.test.tsx
          (PAY_LINK_TTL_MS). A proposal for Alex to review in English. */}
      <p>
        Si Essentia hace la reserva por usted y le envía un enlace de pago (por
        ejemplo, por WhatsApp), la hora queda reservada hasta que el enlace
        caduque: como máximo 24 horas desde que se genera y nunca más allá del
        comienzo de la sesión. La reserva queda confirmada cuando el pago
        realizado a través del enlace ha sido registrado; si el enlace caduca
        sin pago, la hora se libera automáticamente. El importe que se cobra es
        el que se muestra en la página de pago antes de pagar.
      </p>
      <h3>3.2 Política de cancelación y no presentación</h3>
      <p>
        Las reservas pueden cancelarse o reprogramarse sin cargo hasta 24 horas
        antes de la hora programada. Si la reserva se cancela con al menos 24
        horas de antelación, se le reembolsará íntegramente el importe abonado
        por adelantado. Las cancelaciones en las 24 horas previas o la no
        presentación no darán derecho al reembolso del importe abonado por
        adelantado y, en su defecto, podrán facturarse al precio íntegro de la
        sesión o deducirse del saldo de sesiones disponible. Lo anterior se
        entiende sin perjuicio de los derechos que le reconozca la legislación
        de consumo.
      </p>
      <h3>3.3 Pagos</h3>
      <p>
        Los pagos en línea se tramitan mediante la pasarela de pago segura
        Redsys, de Banco Santander, con tarjeta de crédito o débito. Essentia no
        almacena los datos de su tarjeta. Todos los precios se expresan en euros
        e incluyen los impuestos aplicables. Recibirá por correo electrónico la
        confirmación de cada pago.
      </p>
      <h3>3.4 Bonos de sesiones</h3>
      <p>
        Essentia ofrece bonos de varias sesiones para determinados tratamientos.
        Cada bono indica el tratamiento al que corresponde, el número de
        sesiones incluidas, su precio y su periodo de validez, contado desde la
        fecha de compra. Los bonos se abonan íntegramente por adelantado, son
        personales e intransferibles y pueden adquirirse en el centro o a través
        del sitio web. Las sesiones no utilizadas al vencer el periodo de
        validez se perderán. Cada sesión reservada con cargo a un bono se
        descuenta del mismo. Si la reserva se cancela con al menos 24 horas de
        antelación, la sesión se devuelve al bono; una sesión cancelada en las
        24 horas previas o a la que no se asista se pierde y se considera
        consumida, conforme al apartado 3.2. Si adquiere un bono a distancia,
        dispone de 14 días naturales para desistir de la compra siempre que no
        haya consumido ninguna sesión; fuera de ese supuesto, los bonos no son
        reembolsables salvo cuando así lo exija la legislación aplicable.
      </p>
      <h3>3.5 Cupones de descuento</h3>
      <p>
        Essentia podrá ofrecer cupones de descuento para las reservas pagadas a
        través del sitio web. Solo puede utilizarse un cupón por reserva. Los
        cupones no se aplican a la compra de bonos ni a las sesiones reservadas
        con cargo a un bono. Si además se aplica el descuento por pago en línea,
        se aplicará el más bajo de los dos precios; los descuentos no se suman.
        El cupón no tiene valor en efectivo ni puede canjearse por dinero. Puede
        limitarse a determinados tratamientos, a un periodo de validez, a un
        número de usos o a determinadas personas (por ejemplo, clientes nuevos o
        suscriptores de nuestro boletín). El cupón se aplica únicamente si
        aparece en el paso de pago antes de pagar, y el precio que se muestra en
        ese paso es el que se le cobra. Si se cancela una reserva pagada con
        cupón, el uso del cupón queda liberado; si además procede el reembolso
        conforme al apartado 3.2, se le devolverá el importe efectivamente
        abonado, es decir, el precio con descuento.
      </p>
      {/* REVIEWED 2026-12-08 (see the privacy page's header: same reviewer, same
          caveat, NOT a lawyer's opinion): the gift cards of the gifts page
          (app/lib/gifts/, docs/plans/2026-12-07-correcciones-web-implementation-notes.md,
          section 9). Facts read from the code: one session of ONE treatment and
          never an amount; the price of the day, fixed at the purchase;
          GIFT_VALID_MONTHS from the day it was paid (rules.ts); redeemed once,
          by the team, with the code (admin.ts); digital only (the e-mail of
          gift-card.ts, with no price). Decisions that are the owner's and are
          written here as proposals: the 3 months (12 until 2026-12-29), the exchange for another
          treatment only if the centre agrees and the difference is paid, and
          the 24-hour rule of 3.2 for the redeemed session. The 14 days follow
          the vouchers' own clause (3.4). */}
      <h3>3.6 Tarjetas regalo</h3>
      <p>
        Essentia vende tarjetas regalo a través del sitio web. Cada tarjeta da
        derecho a una sesión del tratamiento que figura en ella; no es un
        importe en dinero. Se abona íntegramente al comprarla, al precio que
        tiene ese tratamiento ese día, y ese precio queda fijado aunque Essentia
        lo modifique después. La tarjeta que recibe la persona obsequiada no
        muestra el precio. Solo se entrega en formato digital, por correo
        electrónico: no hay tarjeta física ni envío postal.
      </p>
      {/* REVIEWED 2026-12-09 (same reviewer, same caveat, NOT a lawyer's
          opinion): the delivery day may be set at most GIFT_DELIVERY_MAX_MONTHS
          (1 since 2026-12-29, 3 before) after the purchase, owner's decision (schema.ts,
          deliverOnBounds); the rest of the paragraph is as reviewed on
          2026-12-08. */}
      <p>
        Quien compra indica el nombre y el correo electrónico de la persona que
        recibe el regalo, puede añadir una dedicatoria y elegir que se envíe en
        el momento del pago o en un día posterior, como máximo 1 mes después de
        la compra, y recibe un justificante por correo electrónico. Quien compra
        declara que puede facilitarnos los datos de la persona obsequiada y es
        responsable de escribir bien su correo; si el mensaje no llega,
        escríbanos y se lo reenviaremos.
      </p>
      <p>
        Cada tarjeta lleva un código único y es válida durante 3 meses desde el
        día del pago; su último día de validez figura en la tarjeta y en el
        justificante. Para usarla, quien la recibe puede reservar la sesión en
        el sitio web e indicar el código en el paso del pago, o contactar con
        Essentia por correo electrónico o por teléfono e indicar el código para
        que el equipo reserve la sesión y registre el canje. Cada tarjeta se
        canjea una sola vez, y el código es lo que da derecho al canje: debe
        guardarse y no compartirse con quien no corresponda, porque Essentia no
        puede reponer una tarjeta ya canjeada. Pasado su último día de validez,
        la tarjeta caduca y no puede canjearse ni reembolsarse, salvo cuando así
        lo exija la legislación aplicable.
      </p>
      <p>
        La tarjeta no tiene valor en efectivo ni puede canjearse por dinero, no
        se beneficia de cupones de descuento ni del descuento por pago en línea,
        y la sesión canjeada con ella no admite cupón ni bono. Solo si Essentia
        lo acepta, a petición en el centro, podrá cambiarse por otro
        tratamiento, abonando la diferencia de precio si el nuevo cuesta más.
      </p>
      {/* Owner's decision of 2026-12-25; not reviewed by a lawyer. */}
      <p>
        Si la tarjeta es de una sesión intravenosa y la valoración médica
        concluye que la persona obsequiada no puede recibirla, el importe de la
        tarjeta se usará en cualquier otro tratamiento, abonando la diferencia
        si cuesta más; no se devuelve en dinero. Esto no afecta al derecho de
        desistimiento que se indica más abajo ni a lo que exija la legislación
        aplicable.
      </p>
      <p>
        La sesión canjeada se rige por el apartado 3.2: si se cambia o se
        cancela con al menos 24 horas de antelación, la tarjeta queda disponible
        para reservar otra hora dentro de su plazo de validez; si se cancela en
        las 24 horas previas o no se asiste, la sesión se considera consumida y
        la tarjeta no se repone. Se aplica también el apartado 4: si el
        tratamiento no puede realizarse por motivos de salud, Essentia podrá
        proponer otro tratamiento adecuado.
      </p>
      {/* REVIEWED 2026-12-09 (same reviewer, same caveat, NOT a lawyer's
          opinion): the withdrawal asks for what the BUYER has, the e-mail
          address she bought with and the day of the purchase (her receipt,
          gift-receipt.ts, carries no code: the code goes only to the
          recipient). The 14 days are GIFT_WITHDRAWAL_DAYS (rules.ts). */}
      <p>
        Si adquiere la tarjeta a distancia, dispone de 14 días naturales desde
        la compra para desistir, siempre que la tarjeta no se haya canjeado.
        Para ejercer ese derecho escriba a{" "}
        <a href="mailto:info@essentiawellnessclub.com">
          info@essentiawellnessclub.com
        </a>{" "}
        indicando el correo electrónico con el que la compró y la fecha de la
        compra; se le devolverá el importe por el mismo medio de pago y la
        tarjeta quedará sin efecto. Fuera de ese supuesto, las tarjetas no son
        reembolsables salvo cuando así lo exija la legislación aplicable.
      </p>

      <h2>4. Salud y seguridad</h2>
      <p>
        Usted reconoce que determinados servicios de Essentia pueden conllevar
        riesgos para la salud. Acepta revelar cualquier condición médica, lesión
        o contraindicación relevante para el uso previsto de nuestros servicios.
        Essentia se reserva el derecho de denegar el servicio a cualquier socio
        cuya participación pueda suponer un riesgo para la salud o la seguridad.
      </p>
      <p>
        Antes de su primera sesión deberá cumplimentar y firmar nuestro
        consentimiento informado, que incluye un cuestionario de salud. Podrá
        hacerlo desde el enlace que le enviamos por correo electrónico al
        confirmar su reserva, o en el propio centro. La firma se recoge por
        medios electrónicos y tiene la misma validez que la manuscrita. Se
        compromete a mantener esa información actualizada y a comunicarnos
        cualquier cambio relevante antes de sesiones posteriores. La
        autorización para fotografiar el área tratada es opcional e
        independiente, y podrá revocarla en cualquier momento.
      </p>
      <p>
        Usted utiliza todas las instalaciones bajo su propia responsabilidad.
        Essentia no será responsable de ninguna lesión, enfermedad o pérdida
        sufrida durante el uso de nuestros servicios, salvo en la medida en que
        sea causada por nuestra propia negligencia o conducta dolosa.
      </p>

      <h2>5. Código de conducta</h2>
      <p>Los socios y visitantes se comprometen a:</p>
      <ul>
        <li>
          Tratar al personal y a los demás socios con respeto en todo momento.
        </li>
        <li>
          Cumplir todas las normas de las instalaciones y las instrucciones del
          personal.
        </li>
        <li>
          Mantener los estándares de higiene adecuados al utilizar las
          instalaciones compartidas.
        </li>
        <li>
          No incurrir en comportamientos perturbadores, ofensivos o
          perjudiciales para terceros.
        </li>
      </ul>
      <p>
        El incumplimiento del código de conducta podrá dar lugar a la suspensión
        o cancelación inmediata de la membresía sin derecho a reembolso.
      </p>

      <h2>6. Propiedad intelectual</h2>
      <p>
        Todos los derechos de propiedad intelectual sobre nuestro sitio web,
        marca, programas y materiales pertenecen a Essentia Social Wellness
        Club. No podrá reproducirlos ni utilizarlos sin consentimiento previo y
        por escrito.
      </p>

      <h2>7. Limitación de responsabilidad</h2>
      <p>
        En la máxima medida permitida por la ley, la responsabilidad total de
        Essentia frente a usted por cualquier reclamación derivada de o en
        relación con estos Términos no excederá el importe total de las cuotas
        de membresía, reservas y bonos abonados por usted en los tres meses
        anteriores al acontecimiento que dio lugar a la reclamación.
      </p>

      <h2>8. Modificaciones de los Términos</h2>
      <p>
        Podemos actualizar estos Términos periódicamente. Los cambios
        sustanciales se comunicarán con un preaviso mínimo de 30 días por correo
        electrónico o a través de nuestro sitio web. El uso continuado de
        nuestros servicios tras la fecha de entrada en vigor implica la
        aceptación de los Términos revisados.
      </p>

      <h2>9. Ley aplicable y jurisdicción</h2>
      <p>
        Estos Términos se rigen por la legislación española. Cualquier
        controversia estará sometida a la jurisdicción exclusiva de los Juzgados
        y Tribunales de Santa Cruz de Tenerife, España, salvo que las
        disposiciones imperativas de protección al consumidor establezcan otra
        cosa.
      </p>

      <h2>10. Contacto</h2>
      <p>
        Para cualquier consulta sobre estos Términos, contáctenos en{" "}
        <a href="mailto:info@essentiawellnessclub.com">
          info@essentiawellnessclub.com
        </a>{" "}
        o por teléfono en <a href="tel:+34683240986">+34 683 24 09 86</a>.
      </p>
    </>
  );
}
