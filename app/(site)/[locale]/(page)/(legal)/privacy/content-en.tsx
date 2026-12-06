import Link from "next/link";

/**
 * The privacy page in English.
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
export function PrivacyEN() {
  return (
    <>
      <h1>Privacy Policy</h1>
      <p className="text-petroleum-400 mt-1 mb-8 text-xs tracking-widest uppercase">
        Last updated: December 2026
      </p>

      <p>
        Essentia Social Wellness Club (&quot;Essentia&quot;, &quot;we&quot;,
        &quot;us&quot;, or &quot;our&quot;) is committed to protecting your
        personal data. This Privacy Policy explains how we collect, use, store,
        and protect your information when you visit our website or use our
        services, in accordance with Regulation (EU) 2016/679 (GDPR) and Spanish
        Organic Law 3/2018 (LOPDGDD).
      </p>

      <h2>1. Data Controller</h2>
      <p>
        <strong>Yusleidy Caridad Jiménez Pérez</strong>
        <br />
        NIE: Y8199130N
        <br />
        Trading name: Essentia Social Wellness Club
        <br />
        Calle Arure 29, San Isidro, 38611 Santa Cruz de Tenerife, Canary
        Islands, Spain
        <br />
        <a href="mailto:info@essentiawellnessclub.com">
          info@essentiawellnessclub.com
        </a>
      </p>
      <p>
        We are not required to appoint a data protection officer. For any
        question about your data, write to the address above.
      </p>

      <h2>2. Data We Collect</h2>
      <p>We may collect the following categories of personal data:</p>
      <ul>
        <li>
          <strong>Identity data:</strong> name, surname, date of birth.
        </li>
        <li>
          <strong>Contact data:</strong> email address, phone number, postal
          address.
        </li>
        <li>
          <strong>Health data:</strong> the health information you give in our
          informed consent before using certain wellness services, together with
          your signature, which is collected electronically (treated as special
          category data with your explicit consent).
        </li>
        <li>
          <strong>Image data:</strong> photographs of the treated area to
          document its progress, only with your express and separate permission
          and never for public use.
        </li>
        <li>
          <strong>Booking and transaction data:</strong> session bookings,
          advance payments and their refunds, session vouchers bought and used,
          discount coupons used and payment records. Card payments are handled
          by the Redsys gateway; we do not store your card number.
        </li>
        <li>
          <strong>Account data:</strong> your email address, your password
          (which we store irreversibly encrypted and nobody at Essentia can
          read), your preferred language and your communication preferences.
        </li>
        <li>
          <strong>Communications data:</strong> messages sent via our contact
          form, by email or by WhatsApp.
        </li>
        <li>
          <strong>Technical data:</strong> IP address, browser type, device
          information, and cookie identifiers when you use our website, and the
          security logs of your account (each sign-in or code request, with its
          IP address, browser and outcome).
        </li>
      </ul>
      <p>
        The data marked as required on our forms is needed to manage your
        booking, your purchase or your account; without it we cannot provide the
        service. If you book for somebody else, you must have told them and have
        their permission to give us their details.
      </p>

      <h2>3. Purposes and Legal Basis</h2>
      <p>
        We process your data for the following purposes, each with its legal
        basis under Article 6 GDPR (and Article 9 for health data):
      </p>
      <ul>
        <li>
          <strong>
            Managing your bookings, vouchers, payments and account
          </strong>
          , and sending you your appointment notices: performance of the
          contract you ask for (Art. 6(1)(b)).
        </li>
        <li>
          <strong>
            Assessing the suitability and safety of a treatment from your
            informed consent, and documenting its progress with photographs
          </strong>
          : your explicit consent (Arts. 6(1)(a) and 9(2)(a)), which you may
          withdraw at any time; if you do, we cannot provide the treatments that
          require it.
        </li>
        <li>
          <strong>Sending you news and offers</strong> by email and WhatsApp:
          your consent (Art. 6(1)(a) and Article 21 of Spanish Law 34/2002,
          LSSI).
        </li>
        <li>
          <strong>
            Sending you, after your first session, aftercare instructions and an
            invitation to review our service
          </strong>
          : our legitimate interest in following up the service provided (Art.
          6(1)(f)); you may object at any time.
        </li>
        <li>
          <strong>
            Protecting accounts and the website and preventing fraud
          </strong>{" "}
          (attempt limits, locks and security logs, technical error monitoring):
          our legitimate interest in information security (Art. 6(1)(f) and
          Recital 49 GDPR).
        </li>
        <li>
          <strong>
            Measuring the use of the website and the effectiveness of our ads
          </strong>{" "}
          with third-party cookies: your consent (Art. 6(1)(a) and Article 22(2)
          LSSI), which you give or refuse in the cookie notice.
        </li>
        <li>
          <strong>Meeting our legal obligations</strong> on tax, accounting and
          handling your rights: legal obligation (Art. 6(1)(c)).
        </li>
      </ul>

      <h2>4. How We Use Your Data</h2>
      <ul>
        <li>To process bookings, vouchers and payments.</li>
        <li>To communicate service updates and appointment confirmations.</li>
        <li>
          To assess the suitability and safety of a treatment from your informed
          consent.
        </li>
        <li>
          To send you, after your first session, aftercare instructions and an
          invitation to review our service (legitimate interest; you may object
          at any time).
        </li>
        <li>To send newsletters and promotional offers (with your consent).</li>
        {/* REVIEWED 2026-12-06 (see the header): the purpose of the coupon
            checks (docs/plans/2026-11-28-coupons-apply.md). Its legal basis is
            the booking's own (section 3, contract performance): the check
            decides the price of the booking she is asking for, and reads only
            what is named here. */}
        <li>
          To check, when you apply a discount coupon, that you meet its
          conditions (for example, being a new client or a newsletter
          subscriber), using your booking email address, your booking history,
          your newsletter preference, your preferred language and whether you
          are on a list of clients selected for that offer, and to record the
          coupon used on your booking.
        </li>
        <li>To improve our website experience and services.</li>
        <li>To comply with legal and regulatory obligations.</li>
      </ul>
      <p>
        We do not make decisions based solely on automated processing that have
        legal effects on you, nor do we profile you for that purpose. The coupon
        check applies the offer&apos;s published conditions; if you disagree
        with its result, write to us and a person will review it.
      </p>
      {/* REVIEWED 2026-12-06 (see the header): see
          docs/plans/2026-11-17-whatsapp-go-live.md (section 6). */}
      <p>
        <strong>
          Appointment notices and WhatsApp and email communications.
        </strong>{" "}
        When you book, we use your phone number and your email address to send
        you the confirmation and the reminder of your appointment by email and
        by WhatsApp. Accepting the Terms and this Policy on the booking form is
        what allows it; the legal basis is the performance of the service you
        have booked. Separately, and only if you tick the optional box on the
        form, we will send you news and offers from Essentia by email and by
        WhatsApp, on the basis of your consent, which is not required and does
        not affect your booking. You can opt out at any time: by replying{" "}
        <strong>STOP</strong> (or <strong>BAJA</strong>) to a WhatsApp message,
        which stops all our WhatsApp messages; with the unsubscribe link in our
        emails; or by writing to{" "}
        <a href="mailto:info@essentiawellnessclub.com">
          info@essentiawellnessclub.com
        </a>
        . If you reply STOP we keep your number on a suppression list so that we
        do not write to it again, even if somebody else later enters it in a
        form. We keep your consent and your number until you opt out, and the
        suppression list for as long as it is needed to respect your decision.
      </p>

      <h2>5. Data Retention</h2>
      <p>
        We keep personal data only for as long as necessary for the purposes
        described above and, after that, blocked for the periods in which
        liability may be claimed:
      </p>
      <ul>
        <li>
          <strong>Bookings, payments, vouchers and invoices:</strong> while the
          relationship lasts and, after it, for the legal periods: four years
          for tax purposes (Spanish General Tax Law 58/2003) and six years for
          accounting records (Article 30 of the Spanish Commercial Code).
        </li>
        <li>
          <strong>Signed informed consents and photographs:</strong> five years
          from your last session, including earlier versions when they are
          updated, as a record of the consent given (the general limitation
          period for personal claims, Article 1964 of the Spanish Civil Code).
        </li>
        <li>
          <strong>Your account:</strong> until you close it. If you ask us to
          close it, we delete it and keep only what the law requires us to keep.
        </li>
        <li>
          <strong>Account security logs:</strong> 12 months; they are deleted
          automatically after that.
        </li>
        <li>
          <strong>Contact form messages:</strong> two years.
        </li>
        <li>
          <strong>Marketing data:</strong> until you withdraw your consent; the
          WhatsApp suppression list, for as long as it is needed to respect your
          opt-out.
        </li>
        <li>
          <strong>Backups:</strong> the database is copied every day, encrypted.
          Daily copies are kept for 14 days, weekly copies for 70 days and the
          copies outside the server for 35 days; data we delete disappears from
          the backups when they expire.
        </li>
      </ul>

      <h2>6. Data Sharing</h2>
      <p>We do not sell your personal data. We may share your data with:</p>
      <ul>
        {/* REVIEWED 2026-12-06 (see the header): the database moves from
            Insforge to our own Supabase installation on a Hostinger server
            (docs/plans/2026-12-02-insforge-to-supabase-migration.md); the
            encrypted offsite backups are on Cloudflare R2 in the EU
            jurisdiction; Sentry's account is in its EU region (Germany). */}
        <li>
          <strong>Service providers</strong> acting as data processors under
          binding agreements (Art. 28 GDPR): Redsys and Banco Santander (card
          payments), Resend (email delivery), Google (our staff&apos;s
          calendar), Meta (WhatsApp Business Platform: notices to our staff and
          messages to clients), Cloudflare (encrypted backups, stored in the
          European Union; Cloudflare cannot read them), Hostinger (the virtual
          private server that hosts our database, see below), Vercel (website
          hosting) and Sentry (technical error monitoring, with servers in
          Germany).
        </li>
        <li>
          <strong>AI assistants</strong> (OpenAI / ChatGPT and Anthropic /
          Claude), only when our staff connect them to our management system to
          look up bookings or contact details or to prepare content. These
          assistants never receive your health answers, your signature or your
          payment details.
        </li>
        <li>
          <strong>Google, Microsoft and Meta, through cookies</strong>, only if
          you accept them in the cookie notice: Google Analytics and Microsoft
          Clarity (measuring the use of the website) and the Meta pixel
          (measuring ads). Meta and Essentia are joint controllers for
          collecting that data and passing it to Meta; each is responsible for
          its own later use. The details are in the{" "}
          <Link href="/cookies">Cookie Policy</Link>.
        </li>
        <li>
          <strong>Legal authorities:</strong> where required by law or court
          order.
        </li>
      </ul>
      {/* REVIEWED 2026-12-06 (see the header). The location of the server is
          Paris, France (owner, 2026-12-04, read in Hostinger's panel), inside
          the EEA. If the server moves, change this paragraph and its test. */}
      <p>
        <strong>Where your data is stored.</strong> The personal data we hold
        about you (your account, your contact details, your bookings and your
        signed informed consents) is stored in our own database, a Supabase
        installation that we operate on a virtual private server contracted from
        Hostinger. That server is located in Paris (France), inside the European
        Economic Area. Its encrypted backups are kept on that same server and on
        Cloudflare, inside the European Union.
      </p>
      <p>
        <strong>International transfers.</strong> Some providers (Google, Meta,
        Microsoft, Vercel, Resend, OpenAI and Anthropic) are United States
        companies or may access the data from there. Those transfers rely on the
        European Commission&apos;s adequacy decision on the EU-US Data Privacy
        Framework, where the company is certified under it, or on the standard
        contractual clauses approved by the Commission. You can ask us for a
        copy of these safeguards by writing to{" "}
        <a href="mailto:info@essentiawellnessclub.com">
          info@essentiawellnessclub.com
        </a>
        .
      </p>

      <h2>7. Security</h2>
      <p>
        We apply technical and organisational measures suited to the risk: an
        encrypted connection (HTTPS), passwords stored irreversibly encrypted,
        access to the management system only for authorised staff and according
        to their role, limits on sign-in attempts, encrypted daily backups and
        servers in the European Union.
      </p>

      <h2>8. Your Rights</h2>
      <p>Under GDPR, you have the right to:</p>
      <ul>
        <li>
          <strong>Access</strong> the personal data we hold about you.
        </li>
        <li>
          <strong>Rectify</strong> inaccurate or incomplete data.
        </li>
        <li>
          <strong>Erase</strong> your data (&quot;right to be forgotten&quot;)
          where no legal basis remains for retention.
        </li>
        <li>
          <strong>Restrict</strong> processing in the cases set out in Article
          18 GDPR.
        </li>
        <li>
          <strong>Data portability:</strong> receive your data in a structured,
          machine-readable format.
        </li>
        <li>
          <strong>Object</strong> to processing based on legitimate interests or
          for direct marketing.
        </li>
        <li>
          <strong>Withdraw consent</strong> at any time without affecting the
          lawfulness of prior processing.
        </li>
      </ul>
      <p>
        To exercise any of these rights, write to us at{" "}
        <a href="mailto:info@essentiawellnessclub.com">
          info@essentiawellnessclub.com
        </a>{" "}
        or by post to the address in section 1. If we have reasonable doubts
        about your identity, we may ask for further information to confirm it.
        We will respond within one month, which may be extended by two further
        months for complex requests; we will tell you if so. You also have the
        right to lodge a complaint with the Spanish Data Protection Agency (
        <a href="https://www.aepd.es" target="_blank" rel="noopener noreferrer">
          aepd.es
        </a>
        ).
      </p>

      <h2>9. Minors</h2>
      <p>
        Our services are for adults. We do not knowingly process the data of
        children under 14 without the consent of their parents or guardians
        (Article 7 LOPDGDD). If you believe a child has given us their data,
        write to us and we will delete it.
      </p>

      <h2>10. Cookies</h2>
      <p>
        We use cookies and similar technologies on our website. For full
        details, please read our <Link href="/cookies">Cookie Policy</Link>.
      </p>

      <h2>11. Updates to This Policy</h2>
      <p>
        We may update this Privacy Policy to reflect changes in our services or
        in the law. The date above shows the last update, and we will tell you
        about significant changes by email or by a notice on our website. If a
        change needs your consent, we will ask for it.
      </p>

      <h2>12. Contact</h2>
      <p>
        For any privacy-related questions, please write to us at{" "}
        <a href="mailto:info@essentiawellnessclub.com">
          info@essentiawellnessclub.com
        </a>{" "}
        or by post to Calle Arure 29, San Isidro, 38611 Santa Cruz de Tenerife,
        Canary Islands, Spain.
      </p>
    </>
  );
}
