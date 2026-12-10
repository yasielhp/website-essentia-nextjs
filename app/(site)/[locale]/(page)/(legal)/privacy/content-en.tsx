import Link from "next/link";
import { legalHref } from "@/lib/legal-href";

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
        {/* REVIEWED 2026-12-08 (see the header): the gift cards' data, read
            from the table gift_cards (insforge/migrations/20261207_gift_cards.sql):
            the buyer's name and e-mail, the recipient's name and e-mail, the
            dedication (500 characters at most), the order of the bank. */}
        <li>
          <strong>Gift card data:</strong> from the buyer, their name, email
          address and payment details; from the person receiving the gift, their
          name and email address, which the buyer gives us, and the dedication
          the buyer wrote, if any.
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
        {/* REVIEWED 2026-12-07 (see the header): what the WhatsApp inbox
            stores (app/lib/whatsapp/inbox/: every inbound kind, STOP and BAJA
            included, the sender's number and profile name, and what the team
            answers with its delivery state). */}
        <li>
          <strong>WhatsApp conversations:</strong> the messages you write to the
          centre&apos;s WhatsApp number (text, and also the photos, voice notes,
          audio, videos, documents, locations and contacts you share, reactions
          and button replies; a STOP or BAJA message is stored too), your phone
          number, the name of your WhatsApp profile and what we answer you, with
          the state of each message (sent, delivered, read or failed). We do not
          ask you for health data over WhatsApp and we ask you not to send it
          through this channel; if you tell us some all the same, it is stored
          with the conversation.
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
        {/* REVIEWED 2026-12-08 (see the header): the legal bases of the gift
            cards. The buyer contracts (6.1.b); the recipient is a third party
            whose data the buyer gives: delivering the gift is legitimate
            interest (6.1.f), using it is a booking (6.1.b). */}
        <li>
          <strong>
            Selling and delivering gift cards and handling their use
          </strong>
          : with the buyer, performance of the purchase contract (Art. 6(1)(b));
          with the person receiving the gift, our legitimate interest and the
          giver&apos;s in delivering it to them (Art. 6(1)(f)) and, when they
          use it, performance of the booking of their session (Art. 6(1)(b)).
          They are not subscribed to any list.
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
        {/* REVIEWED 2026-12-07 (see the header): the legal bases of the
            conversations and of the assistant's tests. Health details a
            client volunteers: we ask her not to send them, and sending them
            is her express authorisation for the one purpose of answering. */}
        <li>
          <strong>
            Looking after you on WhatsApp when you write to the centre&apos;s
            number
          </strong>{" "}
          (reading your message and answering it): our legitimate interest in
          looking after the people who contact us on their own initiative and,
          when the message is about an appointment or a service you want to buy,
          taking steps before a contract or performing the contract you ask for
          (Arts. 6(1)(f) and 6(1)(b)); you may object at any time. We do not ask
          for health data through this channel: what we need for a treatment is
          collected only in the informed consent. If you send us health details
          on your own initiative all the same, by doing so you expressly
          authorise us to use them for the sole purpose of answering you (Arts.
          6(1)(a) and 9(2)(a)); we use them for nothing else, and you may
          withdraw that authorisation at any time by asking us to delete the
          conversation.
        </li>
        <li>
          <strong>
            Testing and correcting our automatic WhatsApp customer-care
            assistant
          </strong>
          , which only administrators use: our legitimate interest in the
          quality of our service (Art. 6(1)(f)); you may object at any time. The
          tests are run with invented clients or with the records of the team
          members themselves; another person&apos;s record is used only if that
          person has agreed beforehand (Art. 6(1)(a)).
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
        <li>
          To process bookings, vouchers, gift cards and payments (see the
          paragraph on gift cards below).
        </li>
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
        <li>
          To look after you when you write to us on WhatsApp and to test and
          correct our automatic customer-care assistant (see the two WhatsApp
          paragraphs below).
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
        which stops all our WhatsApp notices, templates and campaigns; with the
        unsubscribe link in our emails; or by writing to{" "}
        <a href="mailto:info@essentiawellnessclub.com">
          info@essentiawellnessclub.com
        </a>
        . If you reply STOP we keep your number on a suppression list so that we
        do not write to it again, even if somebody else later enters it in a
        form. We keep your consent and your number until you opt out, and the
        suppression list for as long as it is needed to respect your decision.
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
        <strong>Subscribing from the website.</strong> You can also subscribe to
        our news by giving us your email address and ticking the consent box in
        the website&apos;s footer or, when it is on, in the welcome window. We
        then process your email to subscribe you to the newsletter and, if the
        window offers it, to email you the welcome code it announces: the code
        is not shown in the window, it is sent only to that address. We do not
        ask for your name or any other data. The legal basis is your consent
        (Art. 6(1)(a) GDPR and Art. 21 of Law 34/2002, LSSI), which you can
        withdraw at any time with the unsubscribe link in every email, the one
        with the code included, or by writing to us at{" "}
        <a href="mailto:info@essentiawellnessclub.com">
          info@essentiawellnessclub.com
        </a>
        ; somebody who unsubscribed before is not subscribed again this way and
        does not receive the code. Resend sends it, as a data processor.
      </p>
      {/* REVIEWED 2026-12-08 (see the header): what the gift cards do with the
          recipient's data, and the information Art. 14 asks for when the data
          did not come from her: the source (the buyer), the purpose, the
          processors (Resend sends both e-mails, Redsys takes the payment), that
          she is subscribed to nothing, her rights. The card's e-mail
          (app/emails/templates/gift-card.ts) repeats the source and links
          here. */}
      <p>
        <strong>Gift cards.</strong> If somebody has given you a gift card, we
        write to you because that person gave us your name and email address
        and, if they wished, a dedication. We use that data only to send you the
        card on the day the giver chose and to handle its use when you contact
        us with the code; we do not subscribe you to the newsletter or send you
        anything else, and the card you receive does not show the price. The
        giver receives a receipt by email and gives us their own details as in
        any purchase. Resend sends both emails and Redsys takes the payment, as
        processors. If you do not want to receive the card or want us to erase
        your data, write to{" "}
        <a href="mailto:info@essentiawellnessclub.com">
          info@essentiawellnessclub.com
        </a>{" "}
        and we will do so; you can also exercise your other rights as explained
        in section 8. Please do not write health details in the dedication.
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
        <strong>WhatsApp customer care.</strong> If you write to the
        centre&apos;s WhatsApp number, we store your message and what we answer
        you in order to look after you. Only administrators read and answer
        them, from our management panel; the rest of the staff and our partners
        have no access. The files you send us are copied to a private store with
        no public address, and are opened only through a link that expires after
        60 seconds and that the system gives only to an administrator. If a
        person waits 15 minutes or more for an answer during the centre&apos;s
        opening hours (08:00 to 17:00, Canary Islands time), we send an internal
        email to the office, through Resend, with how many conversations are
        waiting, the name we know each person by (the one on her record, or her
        WhatsApp profile name, or her number) and since when; that email never
        includes the text of your messages. Like any WhatsApp message, yours
        passes through Meta, which carries it as a data processor and keeps the
        files you send only temporarily, so that we can collect them. Your own
        use of the WhatsApp application is also governed by WhatsApp&apos;s
        terms and privacy policy.
      </p>
      <p>
        We answer you in free text during the 24 hours that follow your last
        message and, after that, only with an approved WhatsApp template. If you
        have sent STOP or BAJA, we send you no template, notice or campaign, no
        matter how much time passes; we can only answer you in free text, within
        those 24 hours, to a message you have written to us.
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
        <strong>Buttons that open WhatsApp.</strong> On the booking page there
        are buttons (&quot;Ask us on WhatsApp&quot; and &quot;Need help?&quot;)
        that open WhatsApp in a new tab, with the centre&apos;s number and a
        first message already written: a request for personalised advice or, on
        the help button, the name of the booking step you are on. The page where
        you pay a booking with the link we send you has similar buttons
        (&quot;Any questions? Write to us on WhatsApp&quot;, &quot;Ask for a new
        link&quot; or &quot;Write to us on WhatsApp&quot;), with a fixed first
        message that does not name your booking nor contain the payment link.
        They are only a link (wa.me, a WhatsApp service that belongs to Meta and
        is governed by its own terms and privacy policy): our website does not
        send that message nor puts into it anything you have typed in the form,
        and it does not go out until you send it from the WhatsApp application.
        If you send it, it is a message like any other described in this section
        and is treated the same way.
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
        <strong>Automatic welcome message.</strong> The centre may have a
        welcome message switched on: if you write to our number for the first
        time, or after 30 days with no message at all between you and us, the
        system answers you by itself, once, with a fixed text that an
        administrator writes and that is the same for everybody who uses your
        language. It is not a personal answer: it contains neither your name nor
        any other data of yours, and to send it only your number is taken into
        account and, if you have a record, the language on it to choose the
        text; and it is not sent to anybody who has written BAJA or STOP. It is
        stored in the conversation like any other message, and a member of the
        team goes on looking after your message as usual.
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
          Automatic WhatsApp customer-care assistant (in testing).
        </strong>{" "}
        We are preparing an artificial intelligence assistant to look after the
        centre&apos;s WhatsApp. Today it is not connected to WhatsApp: it
        answers no one, and the messages you write to us are not sent to its
        provider. Before we connect it we will update this Policy; once it is
        connected, it will always introduce itself as an automatic assistant and
        you will be able to ask at any time to be looked after by a person. Only
        administrators try it out, from the panel, pretending to be an invented
        client or, if they choose, a contact that already exists: their own
        record or that of another team member, and anybody else&apos;s only if
        that person has agreed beforehand. Its provider is Anthropic (Anthropic
        Ireland, Limited; the model runs in the United States), which acts as a
        data processor under its data processing addendum, which incorporates
        the European Commission&apos;s standard contractual clauses (see section
        6). Under its terms, Anthropic does not use this data to train its
        models and deletes it from its systems within 30 days, unless it must
        keep it longer by law or to investigate misuse. In a test, Anthropic
        receives the assistant&apos;s instructions, the messages the
        administrator writes as if she were the client, the assistant&apos;s
        earlier answers and what the assistant looks up: the treatments with
        their length and price, the free slots, the booking link and the reason
        it writes when it would hand a conversation over to a person. With an
        invented client no data of any real person is sent. If an existing
        contact has been chosen, her first name and her upcoming and most recent
        past appointments are also sent, each with only the treatment, the day,
        the time and the status; never her notes, surname, address, phone, email
        or payment details. Administrators can also ask Anthropic to propose
        changes to the assistant&apos;s instructions from rated test
        conversations, or to repeat saved test conversations: those
        conversations are then sent, and they may repeat appointment details if
        the assistant wrote them in an answer, and a conversation held with an
        existing contact reads her appointments again. We store on our server
        the test conversations (with what the assistant looked up) and the
        administrators&apos; ratings (with a copy of the conversation up to the
        rated answer): each test conversation is seen only by the person who
        held it, and the ratings and their copy are seen by all administrators.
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
        {/* REVIEWED 2026-12-08 (see the header): gift_cards has no DELETE and
            nothing purges it (the plan's question 7): the recipient's name,
            e-mail and dedication have NO automatic period, so the text gives
            the criterion and the right to ask. When a purge exists, write its
            figure here and have the test read it from the code. */}
        <li>
          <strong>Gift cards:</strong> the record of the sale (the buyer, the
          amount and the bank&apos;s order), for the same periods as other
          bookings, payments and invoices. The name, email and dedication of the
          person receiving the gift, while the card can still be redeemed and,
          after that, while liabilities arising from the sale can still be
          claimed; they have no automatic deletion period, and if the person who
          received the gift asks us to erase them, we erase them from the card.
        </li>
        <li>
          <strong>Marketing data:</strong> until you withdraw your consent; the
          WhatsApp suppression list, for as long as it is needed to respect your
          opt-out.
        </li>
        {/* REVIEWED 2026-12-07 (see the header): RETENTION_MONTHS = 12 in
            app/lib/whatsapp/inbox/retention.ts, run by the cron of the inbox;
            the list of numbers that said BAJA or STOP
            (whatsapp_suppressed_phones) is not touched by that purge and has
            no expiry; nothing purges the assistant's tables: the text gives the
            criterion, not a period. */}
        <li>
          <strong>WhatsApp conversations:</strong> 12 months from the last
          message of each conversation; after that the conversation, its
          messages and its files are deleted automatically. Encrypted backups
          made before the deletion keep that data until they expire (see below).
          The list of numbers that have sent STOP or BAJA is not touched by that
          deletion and does not expire, so that we never send them notices or
          campaigns again. If you want us to delete a conversation before that
          period, ask us as explained in section 8 and we will delete it.
        </li>
        <li>
          <strong>Tests and ratings of the automatic assistant:</strong> the
          test conversations, the ratings and the versions of its instructions
          are kept while the assistant is being tested or is in use, because
          they are the history it is corrected from; they have no automatic
          deletion period. If a test was held with your contact record, you can
          ask us at any time to delete it, and we will.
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
          calendar), Meta (WhatsApp Business Platform: notices to our staff,
          messages to clients and the conversations you start with us),
          Cloudflare (encrypted backups, stored in the European Union;
          Cloudflare cannot read them), Hostinger (the virtual private server
          that hosts our database, see below), Vercel (website hosting) and
          Sentry (technical error monitoring, with servers in Germany).
        </li>
        <li>
          <strong>AI assistants</strong> (OpenAI / ChatGPT and Anthropic /
          Claude), only when our staff connect them to our management system to
          look up bookings or contact details or to prepare content. These
          assistants never receive your health answers, your signature or your
          payment details. In addition, Anthropic is the provider of the
          automatic WhatsApp customer-care assistant we are testing: it receives
          only what is described in section 4.
        </li>
        <li>
          <strong>Google, Microsoft and Meta, through cookies</strong>, only if
          you accept them in the cookie notice: Google Analytics and Microsoft
          Clarity (measuring the use of the website) and the Meta pixel
          (measuring ads). Meta and Essentia are joint controllers for
          collecting that data and passing it to Meta; each is responsible for
          its own later use. The details are in the{" "}
          <Link href={legalHref("en", "/cookies")}>Cookie Policy</Link>.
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
        about you (your account, your contact details, your bookings, your
        signed informed consents and your WhatsApp conversations with us) is
        stored in our own database, a Supabase installation that we operate on a
        virtual private server contracted from Hostinger. That server is located
        in Paris (France), inside the European Economic Area. Its encrypted
        backups are kept on that same server and on Cloudflare, inside the
        European Union. The files you send us over WhatsApp are kept in a
        private store on that same server.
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
        details, please read our{" "}
        <Link href={legalHref("en", "/cookies")}>Cookie Policy</Link>.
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
