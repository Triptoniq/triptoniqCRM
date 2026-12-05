// Privacy policy and terms shown at /privacy and /terms (M12, migration 050).
// DRAFT written 2026-10-07 for legal review — NOT reviewed by a lawyer yet.
// Changing the text means bumping `version`: every consent stores the version
// the customer agreed to (consent_records.policy_version).

export type Policy = {
  version: string;
  updated: string; // YYYY-MM-DD
  draft: boolean;
  title: string;
  intro: string;
  sections: { heading: string; body: string[] }[];
};

const CONTACT = "privacy@triptoniq.com";

export const PRIVACY: Policy = {
  version: "privacy-2026-10-07-draft",
  updated: "2026-10-07",
  draft: true,
  title: "Privacy Policy",
  intro:
    "TripToniq Pvt. Ltd. (“TripToniq”, “we”) plans and books holidays, flights and travel services. This policy explains what personal data we collect, why, who we share it with, and the rights you have under India’s Digital Personal Data Protection Act, 2023 (“DPDP Act”). For the purposes of the DPDP Act, TripToniq is the Data Fiduciary for your data.",
  sections: [
    {
      heading: "1. Data we collect",
      body: [
        "Contact details: name, phone number, email address and, for invoices, billing address, state and GSTIN.",
        "Trip details: destinations, dates, number of travellers, preferences and special requests you share with us.",
        "Traveller details needed to book: names as on ID, and for international trips date of birth and passport number and expiry.",
        "Payment records: amounts, dates, method and reference numbers. We do not store card numbers or bank passwords.",
        "If you reach us through a Meta (Facebook/Instagram) lead form, the answers you gave on that form.",
      ],
    },
    {
      heading: "2. Why we use it",
      body: [
        "To prepare quotes and proposals, make and manage your bookings, and look after you before and during the trip.",
        "To issue GST invoices, collect TCS where the law requires, and keep accounting and tax records.",
        "To contact you about your enquiry or trip by phone, WhatsApp or email.",
        "We process your data on the basis of your consent, and where the DPDP Act allows without consent, for example to comply with tax and other laws.",
        "We do not sell your data and do not use it for unrelated marketing without asking you first.",
      ],
    },
    {
      heading: "3. Who we share it with",
      body: [
        "Only what each party needs to deliver your trip: hotels, airlines, transport operators, activity providers, guides, visa and insurance providers.",
        "For international trips, these providers are outside India, so your data is transferred abroad to complete the booking.",
        "Government authorities, tax authorities or courts when the law requires it.",
        "Service providers that run our systems (for example, cloud hosting), under contracts that require them to protect your data.",
      ],
    },
    {
      heading: "4. How long we keep it",
      body: [
        "Enquiry and trip data: as long as needed to serve you and handle any follow-up, then deleted or anonymised.",
        "Invoices, payment and tax records: for as long as tax law requires (currently about six years under GST rules).",
        "Passport and ID details: deleted once the trip is complete and no longer needed, unless the law requires us to keep them.",
      ],
    },
    {
      heading: "5. Your rights",
      body: [
        "Get a summary of the personal data we hold about you and how we use it.",
        "Ask us to correct, complete, update or erase your data (subject to what the law requires us to keep).",
        "Withdraw your consent at any time. This does not affect what we did before, but we may not be able to continue a booking without the data it needs.",
        "Nominate a person to exercise these rights for you in case of death or incapacity.",
        `To use any of these rights, email ${CONTACT} or tell your TripToniq contact. We aim to respond within 30 days.`,
      ],
    },
    {
      heading: "6. Children",
      body: [
        "If a traveller is under 18, a parent or lawful guardian provides their details and consents on their behalf.",
      ],
    },
    {
      heading: "7. Security",
      body: [
        "Access to customer data is limited by role (for example, only operations and administrators can see passport details), and access to sensitive records is logged.",
        "No system is perfectly secure. If a breach affecting your data happens, we will inform you and the Data Protection Board of India as the law requires.",
      ],
    },
    {
      heading: "8. Grievances",
      body: [
        `Write to our grievance officer at ${CONTACT}. If you are not satisfied with our response, you may complain to the Data Protection Board of India.`,
      ],
    },
    {
      heading: "9. Changes to this policy",
      body: [
        "We will post any change here with a new date. If a change affects how we use data you already gave us, we will ask for your consent again where needed.",
      ],
    },
  ],
};

export const TERMS: Policy = {
  version: "terms-2026-10-07-draft",
  updated: "2026-10-07",
  draft: true,
  title: "Terms of Booking",
  intro:
    "These terms apply to holidays, flights and travel services booked with TripToniq Pvt. Ltd. Your proposal may add specific inclusions, payment dates and cancellation charges; where they differ, the proposal applies.",
  sections: [
    {
      heading: "1. Quotes and proposals",
      body: [
        "Prices in a proposal are valid until the date shown on it and depend on availability when you accept.",
        "Accepting a proposal online creates a booking. We confirm the services once the first payment is received.",
      ],
    },
    {
      heading: "2. Prices and taxes",
      body: [
        "Prices include GST as shown. For international packages, TCS is collected where the law requires and can be claimed against your income tax.",
        "Supplier price changes caused by taxes, fuel surcharges or exchange rates after booking may be passed on, and we will tell you before charging them.",
      ],
    },
    {
      heading: "3. Payments",
      body: [
        "Pay the amounts by the dates in your booking’s payment schedule. If a payment is late, we may release the services and cancellation charges may apply.",
        "Share the payment reference with us once paid so we can match it to your booking.",
      ],
    },
    {
      heading: "4. Changes and cancellations",
      body: [
        "Ask for changes or cancellations in writing (email or WhatsApp). Charges follow the policy in your proposal and the suppliers’ rules.",
        "Flight tickets follow the airline’s fare rules; some fares are non-refundable.",
        "Refunds go back to the original payment method after deducting cancellation charges, normally within 30 days of the supplier refunding us.",
      ],
    },
    {
      heading: "5. Travel documents",
      body: [
        "You are responsible for valid passports (normally at least six months beyond return), visas, insurance and health requirements. We help with visa applications but cannot guarantee approval.",
      ],
    },
    {
      heading: "6. Our responsibility",
      body: [
        "We act as your agent in booking services run by independent suppliers. We choose suppliers with care but are not liable for their acts or omissions beyond what the law requires.",
        "We are not liable for events outside our reasonable control, such as weather, strikes, natural disasters or government action. We will help you rearrange plans where we can.",
      ],
    },
    {
      heading: "7. Your data",
      body: ["How we handle your personal data is set out in our Privacy Policy."],
    },
    {
      heading: "8. Law and disputes",
      body: [
        "These terms are governed by Indian law. Disputes are subject to the courts at New Delhi (to be confirmed).",
        `Questions or complaints: ${CONTACT}.`,
      ],
    },
  ],
};
