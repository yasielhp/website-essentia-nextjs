/**
 * The cookies page in Spanish.
 *
 * Prose, and a lot of it. It shared a file with the other language, which put
 * two full legal documents in one component and made finding a clause a matter
 * of scrolling past the version you were not looking for.
 *
 * REVIEWED 2026-12-06 against the LSSI (art. 22.2), the GDPR and the AEPD
 * cookie guide (2023), by the assistant at the owner's request: not a lawyer's
 * opinion. The table is the site's real inventory that day: the cookies the
 * code writes, the browser storage it keeps, and the tags of the public GTM
 * container GTM-PG2XXVKW (Google tag G-3FV2WL6DDM, Microsoft Clarity, Meta
 * pixel). A tag added to the container, or a cookie added to the code, changes
 * this table, the English one and the banner (consent-manager/provider.tsx).
 */
export function CookiesES() {
  return (
    <>
      <h1>Política de Cookies</h1>
      <p className="text-petroleum-400 mt-1 mb-8 text-xs tracking-widest uppercase">
        Última actualización: diciembre 2026
      </p>

      <p>
        La presente Política de Cookies explica cómo Essentia Social Wellness
        Club (&quot;Essentia&quot;, &quot;nosotros&quot;, &quot;nos&quot;)
        utiliza cookies y tecnologías de seguimiento similares en nuestro sitio
        web (essentiawellnessclub.com), y cómo puede gestionar sus preferencias.
        El responsable es Yusleidy Caridad Jiménez Pérez (Essentia Social
        Wellness Club); sus datos completos están en la Política de Privacidad.
      </p>

      <h2>1. ¿Qué son las cookies?</h2>
      <p>
        Las cookies son pequeños archivos de texto que se almacenan en su
        dispositivo cuando visita un sitio web. Permiten que el sitio recuerde
        sus acciones y preferencias durante un período de tiempo, de modo que no
        tenga que volver a introducirlas cada vez que lo visite. Las cookies
        pueden ser &quot;de sesión&quot; (se eliminan al cerrar el navegador) o
        &quot;persistentes&quot; (permanecen en su dispositivo durante un
        período determinado).
      </p>

      <h2>2. Tipos de cookies que utilizamos</h2>

      <h3>2.1 Cookies técnicas y de preferencias (sin consentimiento)</h3>
      <p>
        Son imprescindibles para prestar el servicio que usted pide o para
        recordar una elección suya: mantener su sesión iniciada, vincular a su
        navegador la reserva que está haciendo, recordar el idioma que ha
        elegido y su decisión sobre las cookies. Por eso no necesitan su
        consentimiento (artículo 22.2 de la Ley 34/2002, LSSI). Todas son
        propias: solo las usa nuestro sitio web.
      </p>

      <h3>2.2 Cookies analíticas (solo con su consentimiento)</h3>
      {/* REVIEWED 2026-12-09 (same reviewer and caveat as the header, NOT a
          lawyer's opinion): the gift cards page joins the pages where the
          third-party scripts never load (NO_THIRD_PARTY in
          components/consent-manager/third-party-scripts.ts; a navigation to it
          inside the site reloads it, mustReloadWithoutScripts). */}
      <p>
        Si las acepta, usamos Google Analytics para obtener estadísticas de uso
        (qué páginas se visitan, cuánto tiempo y desde qué tipo de dispositivo)
        y Microsoft Clarity, que además graba de forma anónima cómo se navega
        por la web (clics, desplazamientos y movimientos del ratón) y elabora
        mapas de calor, sin recoger lo que escribe en los formularios. Las
        usamos solo para mejorar el sitio web. Clarity no se carga nunca en la
        página del consentimiento informado, en la página de pago de una reserva
        por enlace, en la página de tarjetas regalo ni en su área de cliente.
      </p>

      <h3>2.3 Cookies publicitarias (solo con su consentimiento)</h3>
      <p>
        Si las acepta, el píxel de Meta nos permite saber qué visitas llegan
        desde nuestros anuncios en Facebook e Instagram y medir su eficacia.
        Meta puede relacionar esta información con su cuenta de Facebook o
        Instagram si ha iniciado sesión en ese navegador.
      </p>
      <p>
        Hasta que usted acepta, ninguna cookie analítica ni publicitaria se
        instala. Rechazarlas no afecta a la navegación ni a sus reservas.
      </p>

      <h2>3. Tabla de cookies</h2>
      <div className="overflow-x-auto">
        <table>
          <thead>
            <tr>
              <th>Nombre</th>
              <th>Proveedor</th>
              <th>Finalidad</th>
              <th>Duración</th>
              <th>Tipo</th>
            </tr>
          </thead>
          <tbody>
            {/* REVIEWED 2026-12-06 (see the header): the two session cookies were renamed
                with the move from Insforge to our own Supabase installation
                (docs/plans/2026-12-02-insforge-to-supabase-migration.md). Their
                purpose and type are the ones the page already had. The
                DURATIONS are new and are the ones the code sets, not "until you
                sign out" as the page said before: the access cookie expires
                with the access token it carries (1 hour: the Auth server's
                GOTRUE_JWT_EXP is set to 3600 on purpose, plan phase 1), and the
                refresh cookie lasts REFRESH_COOKIE_MAX_AGE_SECONDS (7 days) from
                the last renewal; both are deleted at sign-out. If either
                changes, change this page; payment-policy.test.tsx reads the
                7 days from app/lib/auth-session.ts. */}
            <tr>
              <td>
                <code>essentia_access_token</code>
              </td>
              <td>Essentia</td>
              <td>
                Mantiene la sesión iniciada en su cuenta o en el panel: lleva su
                sesión iniciada y las páginas de nuestro sitio web pueden leerla
              </td>
              <td>
                1 hora (hasta que caduca el token de acceso que contiene), o
                hasta cerrar sesión
              </td>
              <td>Estrictamente necesaria</td>
            </tr>
            <tr>
              <td>
                <code>essentia_refresh_token</code>
              </td>
              <td>Essentia</td>
              <td>
                Mantiene la sesión iniciada en su cuenta o en el panel: solo se
                utiliza para renovar su sesión y los scripts no pueden leerla
                (HttpOnly)
              </td>
              <td>
                7 días desde la última renovación de su sesión, o hasta cerrar
                sesión
              </td>
              <td>Estrictamente necesaria</td>
            </tr>
            <tr>
              <td>
                <code>NEXT_LOCALE</code>
              </td>
              <td>Essentia</td>
              <td>Recuerda el idioma elegido</td>
              <td>1 año</td>
              <td>Funcional</td>
            </tr>
            <tr>
              <td>
                <code>essentia_booking_claims</code>
              </td>
              <td>Essentia</td>
              <td>
                Vincula a su navegador la reserva que está haciendo en la web,
                para que solo usted pueda completarla y pagarla; los scripts no
                pueden leerla (HttpOnly)
              </td>
              <td>24 horas</td>
              <td>Estrictamente necesaria</td>
            </tr>
            <tr>
              <td>
                <code>c15t</code>
              </td>
              <td>Essentia</td>
              <td>
                Guarda su decisión sobre las cookies, para no volver a
                preguntársela (cookie y almacenamiento local de su navegador)
              </td>
              <td>1 año</td>
              <td>Estrictamente necesaria</td>
            </tr>
            <tr>
              <td>
                <code>_ga</code>
              </td>
              <td>Google Analytics</td>
              <td>Distingue usuarios únicos de forma anónima</td>
              <td>2 años</td>
              <td>Analítica</td>
            </tr>
            <tr>
              <td>
                <code>_ga_*</code>
              </td>
              <td>Google Analytics</td>
              <td>Mantiene el estado de la sesión</td>
              <td>2 años</td>
              <td>Analítica</td>
            </tr>
            <tr>
              <td>
                <code>_clck</code>
              </td>
              <td>Microsoft Clarity</td>
              <td>
                Identifica de forma anónima su navegador entre visitas a nuestra
                web
              </td>
              <td>1 año</td>
              <td>Analítica</td>
            </tr>
            <tr>
              <td>
                <code>_clsk</code>
              </td>
              <td>Microsoft Clarity</td>
              <td>Une las páginas de una misma visita en una sola grabación</td>
              <td>1 día</td>
              <td>Analítica</td>
            </tr>
            <tr>
              <td>
                <code>CLID</code>, <code>MUID</code> y otras (
                <code>ANONCHK</code>, <code>MR</code>, <code>SM</code>)
              </td>
              <td>Microsoft (clarity.ms, bing.com)</td>
              <td>
                Identifican su navegador en los servicios de Microsoft y
                sincronizan ese identificador entre ellos
              </td>
              <td>Hasta 1 año</td>
              <td>Analítica</td>
            </tr>
            <tr>
              <td>
                <code>_fbp</code>
              </td>
              <td>Meta (Facebook)</td>
              <td>Entrega y medición de anuncios</td>
              <td>90 días</td>
              <td>Publicidad</td>
            </tr>
            <tr>
              <td>
                <code>fr</code>
              </td>
              <td>Meta (facebook.com)</td>
              <td>
                Publicidad y medición de anuncios de Meta, si usa Facebook o
                Instagram en ese navegador
              </td>
              <td>90 días</td>
              <td>Publicidad</td>
            </tr>
            <tr>
              <td>
                <code>essentia_promo:v1</code>
              </td>
              <td>Essentia</td>
              <td>
                Recuerda qué versiones de nuestra ventana promocional ha cerrado
                o utilizado, para no volver a mostrársela, y si ha ocultado el
                botón para volver a abrirla (almacenamiento local de su
                navegador, no es una cookie)
              </td>
              <td>
                Sin caducidad: se conserva hasta que borre los datos del
                navegador
              </td>
              <td>Funcional</td>
            </tr>
            <tr>
              <td>
                <code>essentia_coupon:v1</code>
              </td>
              <td>Essentia</td>
              <td>
                Guarda el código del cupón de descuento que ha aplicado, para
                llevarlo al paso de pago de su reserva (almacenamiento local de
                su navegador, no es una cookie)
              </td>
              <td>
                Sin caducidad: se conserva hasta que borre los datos del
                navegador
              </td>
              <td>Funcional</td>
            </tr>
            <tr>
              <td>
                <code>essentia_coupon_used:v1</code>
              </td>
              <td>Essentia</td>
              <td>
                Recuerda el código del cupón usado en su último pago hasta la
                página de confirmación, donde se borra (almacenamiento local de
                su navegador, no es una cookie)
              </td>
              <td>
                Sin caducidad: se conserva hasta que borre los datos del
                navegador
              </td>
              <td>Funcional</td>
            </tr>
            <tr>
              <td>
                <code>essentia_booking:v1</code>
              </td>
              <td>Essentia</td>
              <td>
                Guarda la reserva que está haciendo (tratamiento, fecha y hora,
                profesional y los datos que ha escrito, como nombre, correo y
                teléfono) para que no se pierda si recarga la página
                (almacenamiento local de su navegador, no es una cookie)
              </td>
              <td>
                Se elimina en cuanto se hace la reserva; si no, se conserva
                hasta que borre los datos del navegador
              </td>
              <td>Funcional</td>
            </tr>
            <tr>
              <td>
                <code>essentia_bonus_buyer:v1</code>
              </td>
              <td>Essentia</td>
              <td>
                Recuerda el nombre, el correo y el teléfono que ha escrito al
                comprar un bono de sesiones, para que no tenga que volver a
                escribirlos al recargar la página o al volver del banco; no se
                guarda nada del precio, de la aceptación de los términos ni del
                pago (almacenamiento local de su navegador, no es una cookie)
              </td>
              <td>
                Se elimina al confirmarse la compra del bono; si no, se conserva
                hasta que borre los datos del navegador
              </td>
              <td>Funcional</td>
            </tr>
          </tbody>
        </table>
      </div>

      <p>
        Las cinco entradas cuyo nombre termina en <code>:v1</code> no son
        cookies: se guardan en el almacenamiento local de su navegador, solo las
        utiliza nuestro propio sitio web y se eliminan al borrar los datos del
        navegador.
      </p>

      <p>
        La duración de las cookies de terceros es la que indican Google,
        Microsoft y Meta, y pueden cambiarla.
      </p>

      <h2>4. Gestión de sus preferencias de cookies</h2>
      <p>
        Puede aceptar, rechazar o elegir las cookies en el aviso que aparece en
        su primera visita, y cambiar su decisión en cualquier momento, con la
        misma facilidad, con el botón con el icono de una huella que está abajo
        a la izquierda de todas las páginas. Guardamos su decisión durante un
        año; después se la volvemos a pedir. Si retira su consentimiento, las
        cookies de terceros ya instaladas se mantienen hasta que caduquen o
        hasta que las borre en su navegador. También puede controlar las cookies
        a través de la configuración de su navegador:
      </p>
      <ul>
        <li>
          <strong>Chrome:</strong> Configuración &gt; Privacidad y seguridad
          &gt; Cookies
        </li>
        <li>
          <strong>Firefox:</strong> Preferencias &gt; Privacidad &amp; Seguridad
        </li>
        <li>
          <strong>Safari:</strong> Ajustes &gt; Privacidad
        </li>
        <li>
          <strong>Edge:</strong> Configuración &gt; Cookies y permisos del sitio
        </li>
      </ul>
      <p>
        Tenga en cuenta que deshabilitar determinadas cookies puede afectar la
        funcionalidad de nuestro sitio web.
      </p>

      <h2>5. Cookies de terceros y transferencias internacionales</h2>
      <p>
        Las cookies analíticas y publicitarias las instalan Google, Microsoft y
        Meta, que tratan los datos que obtienen con ellas según sus propias
        políticas. Son empresas de Estados Unidos: las transferencias de datos a
        ese país se amparan en la decisión de adecuación de la Comisión Europea
        sobre el Marco de Privacidad de Datos UE-EE. UU., al que están
        adheridas, o en las cláusulas contractuales tipo de la Comisión. Puede
        consultar sus políticas aquí:
      </p>
      <ul>
        <li>
          <a
            href="https://policies.google.com/privacy"
            target="_blank"
            rel="noopener noreferrer"
          >
            Política de privacidad de Google
          </a>
        </li>
        <li>
          <a
            href="https://www.facebook.com/privacy/policy/"
            target="_blank"
            rel="noopener noreferrer"
          >
            Política de privacidad de Meta
          </a>
        </li>
        <li>
          <a
            href="https://www.microsoft.com/es-es/privacy/privacystatement"
            target="_blank"
            rel="noopener noreferrer"
          >
            Declaración de privacidad de Microsoft
          </a>
        </li>
      </ul>

      <h2>6. Actualizaciones de esta política</h2>
      <p>
        Podemos actualizar esta Política de Cookies periódicamente para reflejar
        cambios tecnológicos o en la legislación aplicable. Le notificaremos los
        cambios significativos mediante un aviso en nuestro sitio web y, si
        añadimos cookies que necesitan su consentimiento, se lo volveremos a
        pedir.
      </p>

      <h2>7. Contacto</h2>
      <p>
        Para cualquier consulta sobre el uso de cookies, contáctenos en{" "}
        <a href="mailto:info@essentiawellnessclub.com">
          info@essentiawellnessclub.com
        </a>
        .
      </p>
    </>
  );
}
