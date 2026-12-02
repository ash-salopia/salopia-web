import type { Metadata } from "next";
import LegalPage, { type LegalSection } from "@/components/LegalPage";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = { title: "Data processing agreement · VIS BUILD" };

// The Article 28 data processing agreement between VIS BUILD (processor)
// and each coach organisation (controller), linked from the Terms of use.
// Keep in step with the Privacy policy's sub-processor list and the
// retention / breach wording there.

const who = `${LEGAL.operator}${LEGAL.companyNumber ? ` (${LEGAL.companyNumber})` : ""}, ${LEGAL.address}, ${LEGAL.email}`;

const SECTIONS: LegalSection[] = [
  {
    heading: "1. Parties and how this agreement applies",
    body: [
      "1.1 This agreement is between:",
      [
        'the Controller: the coach, club or business that holds a VIS BUILD organisation account ("you"); and',
        `the Processor: ${who} ("we", "us").`,
      ],
      "1.2 It applies whenever we process Athlete Data for you. You accept it when you create an organisation account or keep using VIS BUILD after it takes effect.",
      "1.3 It forms part of the Terms of use. If this agreement and the Terms of use conflict on data protection, this agreement wins.",
      "1.4 It does not cover data for which we are the controller, such as coaches' own account and billing details. Our Privacy policy covers that.",
    ],
  },
  {
    heading: "2. Definitions",
    body: [
      "2.1 Data Protection Law means the UK GDPR, the Data Protection Act 2018 and the Privacy and Electronic Communications Regulations, as amended or replaced.",
      "2.2 Athlete Data means personal data about athletes, their parents or guardians, and Online Store buyers that you, your coaches or your athletes put into VIS BUILD, as described in Schedule 1.",
      "2.3 Sub-processor means a third party we use to process Athlete Data, as listed in Schedule 3.",
      "2.4 Personal data breach, controller, processor, data subject and special category data have the meanings given in Data Protection Law.",
    ],
  },
  {
    heading: "3. Your responsibilities as controller",
    body: [
      "3.1 You decide what Athlete Data is collected and why. You must:",
      [
        "have a lawful basis under Data Protection Law for the Athlete Data you put into VIS BUILD;",
        "for health data (for example readiness, soreness, pain, injury or return-to-play information), also meet an Article 9 condition, which for most coaches means the athlete's explicit consent;",
        "for athletes under 18, follow your club's or governing body's safeguarding policy and make sure a parent or guardian knows about, and where needed consents to, the data you record;",
        "tell your athletes, and parents where relevant, how you use VIS BUILD, including that it uses the sub-processors in Schedule 3;",
        "keep Athlete Data accurate, and only give access to coaches who need it; and",
        "make sure your instructions to us are lawful.",
      ],
      "3.2 You are responsible for the coaches you add to your account, the access settings you choose, and the private athlete links and report links you share.",
    ],
  },
  {
    heading: "4. Our obligations as processor",
    body: [
      "4.1 We will process Athlete Data only on your documented instructions. Your instructions are to provide VIS BUILD as you use and configure it, plus any further written instructions you give us. If the law requires us to process it otherwise, we will tell you first unless the law forbids that. We will tell you if we think an instruction breaks Data Protection Law.",
      "4.2 We will make sure anyone we allow to process Athlete Data is bound by confidentiality.",
      "4.3 We will keep Athlete Data secure with the technical and organisational measures in Schedule 2, and keep them under review.",
      "4.4 We will not sell Athlete Data, use it for advertising, or use it to train AI models.",
      "4.5 We will help you, as far as we reasonably can, to meet your obligations on security, breach notification, data protection impact assessments and consultation with the ICO, taking into account the information available to us.",
    ],
  },
  {
    heading: "5. Sub-processors",
    body: [
      "5.1 You give general authorisation for us to use the sub-processors in Schedule 3.",
      "5.2 We will give you at least 14 days' notice by email or in the app before adding or replacing a sub-processor. If you object on reasonable data protection grounds, we will discuss it with you; if we cannot resolve it, you may close your account and we will refund any fees paid in advance for the unused period.",
      "5.3 We will put a written contract in place with each sub-processor giving at least the same protection for Athlete Data as this agreement. We remain responsible to you for their performance.",
    ],
  },
  {
    heading: "6. Transfers outside the UK",
    body: [
      "6.1 Athlete Data is stored in the European Economic Area (Ireland), which the UK recognises as adequate.",
      "6.2 Some sub-processors process Athlete Data in the USA or elsewhere. We will only transfer it under a safeguard allowed by Data Protection Law, such as the UK Extension to the EU-US Data Privacy Framework, the UK International Data Transfer Agreement, or the UK Addendum to the EU Standard Contractual Clauses, with a transfer risk assessment where required.",
    ],
  },
  {
    heading: "7. Personal data breaches",
    body: [
      "7.1 We will tell you without undue delay, and aim to within 48 hours, after becoming aware of a personal data breach affecting your Athlete Data.",
      "7.2 We will give you what we know about the breach, as it becomes available: what happened, the categories and rough number of people and records affected, the likely consequences, and what we have done or propose to do about it.",
      "7.3 We will take reasonable steps to contain the breach and reduce its effects, and help you notify the ICO within 72 hours and tell affected athletes where that is required. Deciding whether to notify is your decision as controller.",
    ],
  },
  {
    heading: "8. Data subjects' rights",
    body: [
      "8.1 VIS BUILD lets you view, correct, export and delete Athlete Data yourself, which covers most requests from athletes.",
      "8.2 If an athlete or parent contacts us directly about their data, we will pass the request to you promptly and not answer it ourselves unless you ask us to. We will help you respond where you cannot do so through VIS BUILD.",
    ],
  },
  {
    heading: "9. Deletion and return at the end",
    body: [
      "9.1 You can export Athlete Data at any time while your account is open.",
      "9.2 When your organisation account closes, we will delete Athlete Data within 90 days, and it will be removed from our backups within a further 30 days. If you ask before the account closes, we will help you export it first.",
      "9.3 We may keep Athlete Data longer only where the law requires us to, and will keep it secure and confidential while we do.",
    ],
  },
  {
    heading: "10. Audits, liability and law",
    body: [
      "10.1 We will give you the information you reasonably need to show that we meet this agreement, including answers to reasonable written security questionnaires. If that is not enough, you may audit our compliance once a year, at your cost, on 30 days' notice, in a way that protects other customers' data and our confidential information.",
      "10.2 Each party's liability under this agreement is subject to the limits in the Terms of use, except where the law does not allow liability to be limited.",
      "10.3 This agreement lasts as long as we process Athlete Data for you. Clauses 7, 9 and 10 continue after it ends.",
      "10.4 This agreement is governed by the law of England and Wales, and the courts of England and Wales have exclusive jurisdiction.",
    ],
  },
  {
    heading: "Schedule 1: Details of the processing",
    body: [
      [
        "Subject matter: providing the VIS BUILD coaching platform to the controller.",
        "Duration: while the controller's organisation account is open, then deletion under clause 9.",
        "Nature and purpose: storing, organising, displaying, analysing and sending Athlete Data so the controller can programme, log and report on training and testing, communicate with athletes, and sell programmes through the Online Store.",
        "Data subjects: athletes (including children under 18); parents or guardians whose contact details are added; Online Store buyers.",
        "Personal data: name, group, sex, date of birth or age group; contact email; training sessions, loads, RPE, personal bests, goals, competitions and reports; physical testing results; messages, comments, voice notes and uploaded files; store purchases; device push tokens.",
        "Special category data: health data where the controller uses these features - readiness check-ins (energy, sleep, soreness), and when enabled, injury and return-to-play status, pain score and location, fatigue and stress; any health details written in free-text notes.",
        "Processing operations: hosting and storage; showing data to authorised coaches and the athlete; calculating progress, norms and reports; sending emails and push notifications; AI processing when a coach uses an AI feature; voice transcription; payments for store sales.",
      ],
    ],
  },
  {
    heading: "Schedule 2: Security measures",
    body: [
      [
        "Separation between organisations: database access rules limit every record to the coach's own organisation; each request is checked against the signed-in coach, and this is tested automatically.",
        "Access within an organisation: owner-controlled coach access to athletes, plus owner settings for data export, contact details and messaging.",
        "Athlete access: athletes use a long random private link, with no password to reuse; every athlete-link request is checked against the athlete the link belongs to, and a coach can reset a link at any time.",
        "Encryption: all traffic uses HTTPS; data is encrypted at rest by our hosting provider.",
        "Deletion controls: permanently deleting an athlete is limited to the owner (or coaches the owner allows) and needs the organisation's delete password.",
        "Shared reports: report links expire after 90 days, can be withdrawn by the coach, and the report page blocks scripts.",
        "Payments: card details are entered on Stripe and never reach VIS BUILD.",
        "AI: data is sent to AI providers only when a coach uses an AI feature, under terms that exclude training on it.",
        "Monitoring and recovery: server error logging; managed database backups.",
        "People: VIS BUILD is run by one person, who accesses Athlete Data only to provide support or fix faults.",
      ],
    ],
  },
  {
    heading: "Schedule 3: Approved sub-processors",
    body: [
      [
        "Supabase - database, file storage, log-in. EU (Ireland).",
        "Vercel - running and serving the app. Dublin servers; US company.",
        "Anthropic - AI features: building sessions from notes, report summaries, help assistant. USA.",
        "OpenAI - voice transcription for voice-built sessions. USA.",
        "Stripe - Online Store payments. EU and USA.",
        "Resend - sending emails: reports, receipts, reminders, support and help requests. USA.",
        "Sentry (when switched on) - error monitoring. EU.",
        "Apple, Google, Mozilla - delivering push notifications the user has switched on. Global.",
      ],
    ],
  },
];

export default function DataProcessingPage() {
  return (
    <LegalPage
      title="Data processing agreement"
      updated={LEGAL.updated}
      intro="How VIS BUILD processes athletes' personal data on behalf of the coaches and clubs that use it, as required by Article 28 of the UK GDPR. It forms part of our Terms of use."
      sections={SECTIONS}
    />
  );
}
