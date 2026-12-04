import type { Metadata } from "next";
import LegalPage, { type LegalSection } from "@/components/LegalPage";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = { title: "Terms of use · VIS BUILD" };

const who = `${LEGAL.operator}${LEGAL.companyNumber ? ` (${LEGAL.companyNumber})` : ""}, ${LEGAL.address}`;

const SECTIONS: LegalSection[] = [
  {
    heading: "About these terms",
    body: [
      `These terms are an agreement between you (the coach, or the club or business you sign up for) and ${who} ("we", "us"). By creating an account or using VIS BUILD you agree to them. If you sign up on behalf of an organisation, you confirm you're allowed to accept them for it.`,
    ],
  },
  {
    heading: "The free beta",
    body: [
      "VIS BUILD is currently in a free beta. During the beta:",
      [
        "Beta access is free and no card is needed. The standard price of the plan that fits your account is confirmed before you start onboarding. The beta has no fixed end date; we'll give you at least 30 days' notice before it ends.",
        "There is no automatic charge when the beta ends. You only pay if you choose a paid plan; otherwise you can export your data and leave. Fourteen days after the beta ends, accounts without a paid plan become read-only, and are then closed as described under Ending.",
        "Features may change, be added or be removed, and there may be bugs or downtime. Please keep your own copy of anything critical, and tell us about problems at " + LEGAL.email + ".",
        "Which features come with which plan may be refined during the beta. We'll tell you about any change before you subscribe.",
        "We may end the beta, or your access to it, with reasonable notice - or immediately if these terms are broken.",
      ],
    ],
  },
  {
    heading: "Paid plans",
    body: [
      "When you choose a paid plan:",
      [
        "Plans are billed monthly or annually, in advance, in pounds sterling. The price, and any VAT, is shown before you pay. Payments are handled by Stripe.",
        "Your plan renews automatically at the end of each monthly or annual term at the standard price at that time, unless you cancel before the renewal date. You can cancel at any time in Settings; you keep access until the end of the term you've paid for. Except where the law requires otherwise (or clause 5.2 of the Data processing agreement applies), payments aren't refunded for part-used terms.",
        "Each plan includes a number of athlete seats and coaches. Only active athletes use a seat; archived athletes don't. There are no per-athlete overage charges - when you reach a limit, you move to the next plan to add more.",
        "The Student plan is for verified students and eligibility is checked each year. If you're no longer eligible, we'll ask you to move to another plan at your next renewal.",
        "If we change a plan's price, we'll tell you at least 30 days before it applies, and it only applies from your next renewal.",
        "If a payment fails, you'll have 7 days to update your card. After that your account becomes read-only - you can still see and export your data, but not add to it - until payment is made.",
      ],
    ],
  },
  {
    heading: "Founding 20 offer",
    body: [
      [
        "The first 20 eligible beta accounts that subscribe to the Student, Coach or Squad plan can pay for their first 12 months at half the standard annual price.",
        "It's open to beta participants who actively use VIS BUILD, and can be taken up at any time during the beta and up to 14 days after it ends. Taking it up during the beta starts your paid plan, and its 12-month term, straight away. Active use means an account at least 28 days old whose athletes logged at least 10 sessions, across at least 4 different weeks, in the 8 weeks before you subscribe.",
        "We may also offer it, at our discretion, to other beta participants who have used VIS BUILD actively, including after the 20 places have gone.",
        "The founding payment is made upfront and starts a new 12-month term. The plan then renews at the standard annual price unless cancelled.",
        "The offer can't be combined with referral or other cash discounts.",
        "Separately, we offer up to 5 beta partnerships on the Performance, Organisation and Network plans. Their terms are agreed individually and confirmed in writing.",
      ],
    ],
  },
  {
    heading: "Your account",
    body: [
      "Keep your log-in secure and tell us straight away if you think someone else has accessed your account. The organisation owner controls which coaches have access and what they can see. You're responsible for activity in your organisation's account.",
    ],
  },
  {
    heading: "Acceptable use",
    body: [
      "Don't use VIS BUILD to break the law, to upload anything you don't have the right to share, to harass anyone, or to try to access other organisations' data, overload the service or get round its limits (including the daily limits on AI features). Athlete share links are private: share each one only with the athlete it belongs to.",
    ],
  },
  {
    heading: "Your data",
    body: [
      "You own the data you and your athletes put into VIS BUILD. You give us permission to store and process it only to provide the service to you. You can export it at any time, and you can ask us to delete your organisation's account.",
    ],
  },
  {
    heading: "Data processing (athletes' data)",
    body: [
      "For athletes' personal data, you are the controller and we are your processor. Our Data processing agreement (visbuild.co.uk/data-processing) is the contract required by UK GDPR Article 28 and forms part of these terms. It covers how we handle athletes' data on your instructions, the sub-processors we use (with at least 14 days' notice before we add or replace one), breach notification, help with athletes' rights requests, and deleting data when you leave.",
      "You are responsible for having a lawful basis to collect and use your athletes' data (including health data and data about under-18s, where you need appropriate parental knowledge or consent), for telling your athletes how you use VIS BUILD, and for following your club's or governing body's safeguarding policies.",
    ],
  },
  {
    heading: "Selling programmes (Online Store)",
    body: [
      "If you use the Online Store to sell programmes:",
      [
        "You are the seller. The contract for each sale is between you and your buyer - we provide the software and are not a party to it.",
        "Payments are taken by Stripe straight into your own Stripe account, under Stripe's own terms, which you accept when you connect. We don't currently take a fee; we'll give at least 30 days' notice before that changes.",
        "You must give accurate seller details and a refund policy, and you're responsible for meeting consumer law (including the UK Consumer Contracts Regulations), handling refunds and complaints, and for the tax due on your sales.",
        "Buyers become athletes on your account and use a seat. You're responsible for the programmes you sell being accurate, safe and suitable for the people buying them.",
        "We may suspend a store that breaks these terms or the law, or that Stripe tells us to stop.",
      ],
    ],
  },
  {
    heading: "Exercise library and videos",
    body: [
      "Exercise data and videos provided by MuscleWiki.com.",
      "Accounts with the shared exercise library can browse its exercises and show their demo videos to their athletes inside VIS BUILD. The videos stream on demand and can't be downloaded or kept offline. They may be unavailable at times (for example if a monthly limit is reached); exercise steps and training logs keep working without them. You can replace any demo video with your own, and you must have the right to use any video you upload or link.",
    ],
  },
  {
    heading: "Coaching responsibility and AI features",
    body: [
      "VIS BUILD is a tool to support your coaching - it isn't medical, physiotherapy or safeguarding advice. You remain responsible for the programmes you set and the decisions you make about your athletes. Calculated values (such as 1RM estimates, training loads and norm-based test ratings) and anything produced by AI features may be wrong: check them before relying on them.",
    ],
  },
  {
    heading: "Our liability",
    body: [
      "Nothing in these terms limits liability for death or personal injury caused by negligence, for fraud, or for anything else that can't be limited by law. Otherwise, we aren't liable for indirect or consequential loss, or for loss of profit, business or data. Our total liability to you in any 12 months is limited to the greater of £100 and the fees you paid us in that period. During the free beta, VIS BUILD is provided \"as is\".",
    ],
  },
  {
    heading: "Ending",
    body: [
      `You can stop using VIS BUILD at any time. The organisation owner can close the account in Settings → Close account, or ask us to by emailing ${LEGAL.email} from the owner's address. If you're on a paid plan, cancel it first. Closing stops all access straight away; the account's data is then deleted within 90 days, as set out in the Data processing agreement and Privacy policy, and we can reopen it if you ask before then.`,
      "We don't keep accounts that aren't on a paid plan. If your account has been read-only for lack of a paid plan (after the free beta or a trial ends, or after a subscription is cancelled), we'll email the owner, and if no plan is chosen within 30 days of that email the account is closed and its data deleted 14 days later.",
    ],
  },
  {
    heading: "Changes and law",
    body: [
      "We may update these terms as the service develops, and will tell you about significant changes before they take effect. These terms are governed by the law of England and Wales, and the courts of England and Wales have jurisdiction.",
    ],
  },
];

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of use"
      updated={LEGAL.updated}
      intro="The rules for using VIS BUILD - during the free beta and on paid plans. Our Data processing agreement, which covers your athletes' data, forms part of these terms."
      sections={SECTIONS}
    />
  );
}
