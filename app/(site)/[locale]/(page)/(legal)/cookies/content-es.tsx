/**
 * The cookies page in Spanish.
 *
 * Prose, and a lot of it. It shared a file with the other language, which put
 * two full legal documents in one component and made finding a clause a matter
 * of scrolling past the version you were not looking for.
 */
export function CookiesES() {
  return (
    <>
      <h1>Política de Cookies</h1>
      <p className="text-petroleum-400 mt-1 mb-8 text-xs tracking-widest uppercase">
        Última actualización: noviembre 2026
      </p>

      <p>
        La presente Política de Cookies explica cómo Essentia Social Wellness
        Club (&quot;Essentia&quot;, &quot;nosotros&quot;, &quot;nos&quot;)
        utiliza cookies y tecnologías de seguimiento similares en nuestro sitio
        web (essentiawellnessclub.com), y cómo puede gestionar sus preferencias.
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

      <h3>2.1 Cookies estrictamente necesarias</h3>
      <p>
        Estas cookies son imprescindibles para el correcto funcionamiento del
        sitio web. Habilitan funciones básicas como la navegación entre páginas,
        las áreas seguras y el envío de formularios. Sin ellas, el sitio no
        puede funcionar correctamente. No se requiere consentimiento para estas
        cookies.
      </p>

      <h3>2.2 Cookies analíticas</h3>
      <p>
        Utilizamos herramientas de análisis (como Google Analytics) para
        comprender cómo interactúan los visitantes con nuestro sitio web: qué
        páginas se visitan, cuánto tiempo permanecen los usuarios y qué acciones
        realizan. Estos datos se agregan y anonimizan en la medida de lo
        posible, y se utilizan únicamente para mejorar nuestro sitio web.
      </p>
      <p>
        Estas cookies solo se instalan con su consentimiento. Puede retirar su
        consentimiento en cualquier momento a través de sus preferencias de
        cookies.
      </p>

      <h3>2.3 Cookies funcionales</h3>
      <p>
        Las cookies funcionales recuerdan sus preferencias, como el idioma, la
        región y las opciones de interfaz de usuario, para ofrecer una
        experiencia más personalizada. No son estrictamente necesarias, pero
        mejoran la usabilidad.
      </p>

      <h3>2.4 Cookies de marketing y de terceros</h3>
      <p>
        Podemos utilizar cookies de marketing de terceros para mostrar anuncios
        relevantes y medir la eficacia de las campañas. Estas cookies rastrean
        su navegación en distintos sitios web. Solo se instalan con su
        consentimiento explícito.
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
            <tr>
              <td>
                <code>_session</code>
              </td>
              <td>Essentia</td>
              <td>Gestión de sesión de usuario</td>
              <td>Sesión</td>
              <td>Estrictamente necesaria</td>
            </tr>
            {/* DRAFT, pending legal review: the two session cookies were renamed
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
                <code>_ga</code>
              </td>
              <td>Google Analytics</td>
              <td>Distingue usuarios únicos</td>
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
                <code>_fbp</code>
              </td>
              <td>Meta (Facebook)</td>
              <td>Entrega y medición de anuncios</td>
              <td>90 días</td>
              <td>Marketing</td>
            </tr>
            <tr>
              <td>
                <code>consent</code>
              </td>
              <td>Essentia</td>
              <td>Almacena las preferencias de consentimiento de cookies</td>
              <td>1 año</td>
              <td>Funcional</td>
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

      <h2>4. Gestión de sus preferencias de cookies</h2>
      <p>
        Puede gestionar sus preferencias de cookies en cualquier momento
        haciendo clic en el enlace &quot;Configuración de cookies&quot; en el
        pie de página. También puede controlar las cookies a través de la
        configuración de su navegador:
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
          <strong>Safari:</strong> Preferencias &gt; Privacidad
        </li>
        <li>
          <strong>Edge:</strong> Configuración &gt; Cookies y permisos del sitio
        </li>
      </ul>
      <p>
        Tenga en cuenta que deshabilitar determinadas cookies puede afectar la
        funcionalidad de nuestro sitio web.
      </p>

      <h2>5. Cookies de terceros</h2>
      <p>
        Algunas cookies de nuestro sitio web son establecidas por proveedores
        externos. No tenemos control sobre estas cookies. Para más información,
        consulte las políticas de privacidad de los terceros correspondientes:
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
      </ul>

      <h2>6. Actualizaciones de esta política</h2>
      <p>
        Podemos actualizar esta Política de Cookies periódicamente para reflejar
        cambios tecnológicos o en la legislación aplicable. Le notificaremos los
        cambios significativos mediante un aviso en nuestro sitio web.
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
