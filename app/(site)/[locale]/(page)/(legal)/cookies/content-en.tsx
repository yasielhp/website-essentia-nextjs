/**
 * The cookies page in English.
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
 * this table, the Spanish one and the banner (consent-manager/provider.tsx).
 */
export function CookiesEN() {
  return (
    <>
      <h1>Cookie Policy</h1>
      <p className="text-petroleum-400 mt-1 mb-8 text-xs tracking-widest uppercase">
        Last updated: December 2026
      </p>

      <p>
        This Cookie Policy explains how Essentia Social Wellness Club
        (&quot;Essentia&quot;, &quot;we&quot;, &quot;us&quot;) uses cookies and
        similar tracking technologies on our website (essentiawellnessclub.com),
        and how you can manage your preferences. The controller is Yusleidy
        Caridad Jiménez Pérez (Essentia Social Wellness Club); her full details
        are in the Privacy Policy.
      </p>

      <h2>1. What Are Cookies</h2>
      <p>
        Cookies are small text files placed on your device when you visit a
        website. They allow the site to remember your actions and preferences
        over a period of time, so you do not have to re-enter them each time you
        visit. Cookies can be &quot;session&quot; (deleted when you close your
        browser) or &quot;persistent&quot; (remain on your device for a set
        period).
      </p>

      <h2>2. Types of Cookies We Use</h2>

      <h3>2.1 Technical and Preference Cookies (no consent needed)</h3>
      <p>
        They are essential to provide the service you ask for or to remember a
        choice you made: keeping you signed in, linking the booking you are
        making to your browser, remembering the language you chose and your
        cookie choice. That is why they do not need your consent (Article 22(2)
        of Spanish Law 34/2002, LSSI). All of them are our own: only our website
        uses them.
      </p>

      <h3>2.2 Analytics Cookies (only with your consent)</h3>
      {/* REVIEWED 2026-12-09: the English of the Spanish paragraph (the gift
          cards page added to the pages where the scripts never load), see
          the note there. */}
      <p>
        If you accept them, we use Google Analytics for usage statistics (which
        pages are visited, for how long and from what kind of device) and
        Microsoft Clarity, which also records anonymously how the website is
        browsed (clicks, scrolling and mouse movements) and builds heatmaps,
        without collecting what you type into forms. We use them only to improve
        the website. Clarity never loads on the informed consent page, on the
        page where a booking is paid by link, on the gift cards page or in your
        client area.
      </p>

      <h3>2.3 Advertising Cookies (only with your consent)</h3>
      <p>
        If you accept them, the Meta pixel lets us know which visits come from
        our ads on Facebook and Instagram and measure how well they work. Meta
        may link this information to your Facebook or Instagram account if you
        are signed in on that browser.
      </p>
      <p>
        Until you accept, no analytics or advertising cookie is placed.
        Rejecting them does not affect browsing or your bookings.
      </p>

      <h2>3. Cookie Table</h2>
      <div className="overflow-x-auto">
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Provider</th>
              <th>Purpose</th>
              <th>Duration</th>
              <th>Type</th>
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
                Keeps you signed in to your account or the dashboard: it carries
                your signed-in session and can be read by the pages of our
                website
              </td>
              <td>
                1 hour (until the access token it carries expires), or until you
                sign out
              </td>
              <td>Strictly necessary</td>
            </tr>
            <tr>
              <td>
                <code>essentia_refresh_token</code>
              </td>
              <td>Essentia</td>
              <td>
                Keeps you signed in to your account or the dashboard: it is used
                only to renew your session, and it cannot be read by scripts
                (HttpOnly)
              </td>
              <td>
                7 days from the last renewal of your session, or until you sign
                out
              </td>
              <td>Strictly necessary</td>
            </tr>
            <tr>
              <td>
                <code>NEXT_LOCALE</code>
              </td>
              <td>Essentia</td>
              <td>Remembers the language you chose</td>
              <td>1 year</td>
              <td>Functional</td>
            </tr>
            <tr>
              <td>
                <code>essentia_booking_claims</code>
              </td>
              <td>Essentia</td>
              <td>
                Links the booking you are making on the website to your browser,
                so that only you can complete and pay for it; it cannot be read
                by scripts (HttpOnly)
              </td>
              <td>24 hours</td>
              <td>Strictly necessary</td>
            </tr>
            <tr>
              <td>
                <code>c15t</code>
              </td>
              <td>Essentia</td>
              <td>
                Stores your cookie choice, so that we do not ask you again
                (cookie and local storage of your browser)
              </td>
              <td>1 year</td>
              <td>Strictly necessary</td>
            </tr>
            <tr>
              <td>
                <code>_ga</code>
              </td>
              <td>Google Analytics</td>
              <td>Distinguishes unique users anonymously</td>
              <td>2 years</td>
              <td>Analytics</td>
            </tr>
            <tr>
              <td>
                <code>_ga_*</code>
              </td>
              <td>Google Analytics</td>
              <td>Maintains session state</td>
              <td>2 years</td>
              <td>Analytics</td>
            </tr>
            <tr>
              <td>
                <code>_clck</code>
              </td>
              <td>Microsoft Clarity</td>
              <td>
                Identifies your browser anonymously between visits to our
                website
              </td>
              <td>1 year</td>
              <td>Analytics</td>
            </tr>
            <tr>
              <td>
                <code>_clsk</code>
              </td>
              <td>Microsoft Clarity</td>
              <td>Joins the pages of one visit into a single recording</td>
              <td>1 day</td>
              <td>Analytics</td>
            </tr>
            <tr>
              <td>
                <code>CLID</code>, <code>MUID</code> and others (
                <code>ANONCHK</code>, <code>MR</code>, <code>SM</code>)
              </td>
              <td>Microsoft (clarity.ms, bing.com)</td>
              <td>
                Identify your browser across Microsoft services and keep that
                identifier in sync between them
              </td>
              <td>Up to 1 year</td>
              <td>Analytics</td>
            </tr>
            <tr>
              <td>
                <code>_fbp</code>
              </td>
              <td>Meta (Facebook)</td>
              <td>Ad delivery and measurement</td>
              <td>90 days</td>
              <td>Advertising</td>
            </tr>
            <tr>
              <td>
                <code>fr</code>
              </td>
              <td>Meta (facebook.com)</td>
              <td>
                Meta advertising and ad measurement, if you use Facebook or
                Instagram on that browser
              </td>
              <td>90 days</td>
              <td>Advertising</td>
            </tr>
            <tr>
              <td>
                <code>essentia_promo:v1</code>
              </td>
              <td>Essentia</td>
              <td>
                Remembers which versions of our promotional window you have
                closed or used, so that it is not shown to you again, and
                whether you have hidden the button that opens it again (local
                storage of your browser, not a cookie)
              </td>
              <td>No expiry: kept until you clear your browser data</td>
              <td>Functional</td>
            </tr>
            <tr>
              <td>
                <code>essentia_coupon:v1</code>
              </td>
              <td>Essentia</td>
              <td>
                Keeps the discount coupon code you applied, to carry it to the
                payment step of your booking (local storage of your browser, not
                a cookie)
              </td>
              <td>No expiry: kept until you clear your browser data</td>
              <td>Functional</td>
            </tr>
            <tr>
              <td>
                <code>essentia_coupon_used:v1</code>
              </td>
              <td>Essentia</td>
              <td>
                Remembers the coupon code used in your last payment until the
                confirmation page, so that it is cleared there (local storage of
                your browser, not a cookie)
              </td>
              <td>No expiry: kept until you clear your browser data</td>
              <td>Functional</td>
            </tr>
            <tr>
              <td>
                <code>essentia_booking:v1</code>
              </td>
              <td>Essentia</td>
              <td>
                Saves the booking you are making (treatment, date and time,
                professional and the details you typed, such as name, email and
                phone) so that it is not lost if you reload the page (local
                storage of your browser, not a cookie)
              </td>
              <td>
                Removed as soon as the booking is made; otherwise kept until you
                clear your browser data
              </td>
              <td>Functional</td>
            </tr>
            <tr>
              <td>
                <code>essentia_bonus_buyer:v1</code>
              </td>
              <td>Essentia</td>
              <td>
                Remembers the name, email and phone you typed when buying a
                session voucher, so that you do not have to type them again
                after reloading the page or returning from the bank; nothing
                about the price, the acceptance of the terms or the payment is
                kept (local storage of your browser, not a cookie)
              </td>
              <td>
                Removed when the voucher purchase is confirmed; otherwise kept
                until you clear your browser data
              </td>
              <td>Functional</td>
            </tr>
          </tbody>
        </table>
      </div>

      <p>
        The five entries whose name ends in <code>:v1</code> are not cookies:
        they are kept in the local storage of your browser, are used only by our
        own website, and are removed when you clear your browser data.
      </p>

      <p>
        The duration of the third-party cookies is the one Google, Microsoft and
        Meta state, and they may change it.
      </p>

      <h2>4. Managing Your Cookie Preferences</h2>
      <p>
        You can accept, reject or choose cookies in the notice shown on your
        first visit, and change your choice at any time, just as easily, with
        the fingerprint button at the bottom left of every page. We keep your
        choice for one year and then ask you again. If you withdraw your
        consent, the third-party cookies already placed remain until they expire
        or until you delete them in your browser. You can also control cookies
        through your browser settings:
      </p>
      <ul>
        <li>
          <strong>Chrome:</strong> Settings &gt; Privacy and Security &gt;
          Cookies
        </li>
        <li>
          <strong>Firefox:</strong> Preferences &gt; Privacy &amp; Security
        </li>
        <li>
          <strong>Safari:</strong> Settings &gt; Privacy
        </li>
        <li>
          <strong>Edge:</strong> Settings &gt; Cookies and site permissions
        </li>
      </ul>
      <p>
        Please note that disabling certain cookies may affect the functionality
        of our website.
      </p>

      <h2>5. Third-Party Cookies and International Transfers</h2>
      <p>
        The analytics and advertising cookies are placed by Google, Microsoft
        and Meta, which process the data they obtain with them under their own
        policies. They are United States companies: transfers of data to that
        country rely on the European Commission&apos;s adequacy decision on the
        EU-US Data Privacy Framework, under which they are certified, or on the
        Commission&apos;s standard contractual clauses. You can read their
        policies here:
      </p>
      <ul>
        <li>
          <a
            href="https://policies.google.com/privacy"
            target="_blank"
            rel="noopener noreferrer"
          >
            Google Privacy Policy
          </a>
        </li>
        <li>
          <a
            href="https://www.facebook.com/privacy/policy/"
            target="_blank"
            rel="noopener noreferrer"
          >
            Meta Privacy Policy
          </a>
        </li>
        <li>
          <a
            href="https://www.microsoft.com/en-gb/privacy/privacystatement"
            target="_blank"
            rel="noopener noreferrer"
          >
            Microsoft Privacy Statement
          </a>
        </li>
      </ul>

      <h2>6. Updates to This Policy</h2>
      <p>
        We may update this Cookie Policy from time to time to reflect changes in
        technology or applicable law. We will notify you of significant changes
        by posting a notice on our website and, if we add cookies that need your
        consent, we will ask for it again.
      </p>

      <h2>7. Contact</h2>
      <p>
        For any questions about our use of cookies, please contact us at{" "}
        <a href="mailto:info@essentiawellnessclub.com">
          info@essentiawellnessclub.com
        </a>
        .
      </p>
    </>
  );
}
