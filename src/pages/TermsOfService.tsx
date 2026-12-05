import { motion } from "framer-motion";
import {
  FileText,
  UserCheck,
  CreditCard,
  PlayCircle,
  ShieldAlert,
  HeartPulse,
  Bot,
  Ban,
  Scale,
  ArrowLeft,
  MessageCircle,
  Mail,
} from "lucide-react";
import { Link, useNavigate } from "react-router";
import { BrandMark } from "@/components/BrandMark";
import { whatsappSupportLink } from "@/components/GlobalWidgets";
import { buildInfoPageSeo, usePageSeo } from "@/lib/seo";

/**
 * Terms & Conditions for SumaSales AI Assistant — written for what this
 * product actually is: a social-media automation and AI-content platform for
 * independent BF Suma distributors in Kenya, with M-Pesa (Megapay) prepaid
 * subscriptions, per-distributor content isolation, and supplement marketing
 * compliance rules. No template boilerplate — every clause maps to a real
 * mechanism in the app.
 */

const APP_NAME = "SumaSales AI Assistant";
const CONTACT_EMAIL = "support@sumasales.co.ke";

const SECTIONS: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  body: React.ReactNode;
}[] = [
  {
    icon: FileText,
    title: "1. What SumaSales is",
    body: (
      <p>
        {APP_NAME} ("SumaSales", "we", "the Service") is a software tool for
        independent BF Suma distributors. It helps you connect your own social
        media accounts, generate AI-assisted promotional content for BF Suma
        products you legitimately promote, schedule and publish that content to
        your own pages, manage leads and follow-ups, and run a personal
        mini-store. SumaSales is an independent tool — it is not owned by,
        operated by, or endorsed by BF Suma.
      </p>
    ),
  },
  {
    icon: UserCheck,
    title: "2. Your account",
    body: (
      <ul className="list-disc pl-5 space-y-2">
        <li>
          You must be at least 18 years old and provide accurate sign-up
          information. One person, one account — duplicate or fraudulent
          accounts may be suspended.
        </li>
        <li>
          Keep your credentials safe. Activity on your account is your
          responsibility.
        </li>
        <li>
          You confirm you are authorised to promote the BF Suma products you
          select, consistent with your distributorship.
        </li>
      </ul>
    ),
  },
  {
    icon: PlayCircle,
    title: "3. Free trial — one per person",
    body: (
      <p>
        New accounts get a single 7-day free trial with Basic-plan features. The
        trial runs once per person: our system evaluates combined signals
        (phone, device, network) to stop trial farming. Shared WiFi, offices,
        or mobile networks never by themselves count against you — but creating
        multiple identities to farm trials, or a linked account caught farming,
        can be suspended. Suspected mistakes can always be appealed via the
        contact channels below.
      </p>
    ),
  },
  {
    icon: CreditCard,
    title: "4. Subscriptions and payments",
    body: (
      <ul className="list-disc pl-5 space-y-2">
        <li>
          Plans are <strong className="text-foreground">Basic</strong> and{" "}
          <strong className="text-foreground">Premium</strong>, priced in Kenyan
          shillings and paid via <strong className="text-foreground">M-Pesa
          STK Push</strong> processed by Megapay. You approve the payment on
          your phone; your subscription activates on confirmation.
        </li>
        <li>
          Subscriptions are <strong className="text-foreground">prepaid
          30-day periods</strong>. There is no automatic card billing — when a
          period ends you choose to pay again. We never store your M-Pesa PIN.
        </li>
        <li>
          Billing problems (double charge, failed activation after payment):
          contact us within 7 days of the charge via WhatsApp or{" "}
          {CONTACT_EMAIL} and we will investigate and resolve or refund
          appropriately.
        </li>
        <li>
          Fair-use limits apply per plan (for example daily upload caps and
          AI usage budgets) to keep the service fast and affordable for
          everyone.
        </li>
      </ul>
    ),
  },
  {
    icon: ShieldAlert,
    title: "5. Your accounts, content and conduct",
    body: (
      <ul className="list-disc pl-5 space-y-2">
        <li>
          <strong className="text-foreground">Connect only your own</strong>{" "}
          Facebook, Instagram, and TikTok accounts. Content published through
          SumaSales goes strictly to <em>your</em> connected pages — each
          distributor's content is technically isolated from every other
          distributor's accounts, and attempting to route your content (or AI
          actions) to someone else's account is prohibited and blocked.
        </li>
        <li>
          <strong className="text-foreground">You own what you upload.</strong>{" "}
          You confirm you have the rights to photos, videos, and text you
          upload, and you grant SumaSales the limited licence needed to store
          and publish them on your instructions.
        </li>
        <li>
          <strong className="text-foreground">No spam, abuse, or illegal
          content.</strong> No misleading claims, no impersonation, no content
          that violates Meta's or TikTok's rules or Kenyan law. Abuse may lead
          to suspension of the offending account.
        </li>
        <li>
          Removed items: you can delete your videos and media at any time from
          the dashboard; deletion removes them from storage.
        </li>
      </ul>
    ),
  },
  {
    icon: HeartPulse,
    title: "6. Health and marketing compliance (supplements)",
    body: (
      <p>
        BF Suma products are health and nutrition supplements. You must market
        them truthfully and within your distributor agreement: no claims that
        supplements diagnose, treat, cure, or prevent disease, no guaranteed
        results, and no medical advice. SumaSales enforces approved product
        dosage and usage text in generated content, but you remain responsible
        for what you publish on your own pages and for compliance with your BF
        Suma distributor terms and Kenyan advertising law.
      </p>
    ),
  },
  {
    icon: Bot,
    title: "7. AI-assisted content",
    body: (
      <p>
        Captions, drafts, replies, and recommendations are generated by AI
        (Google Gemini) using your product information and instructions. AI
        output can contain mistakes — review before publishing where the
        workflow lets you, and use the editing tools we provide. Do not rely on
        AI output as professional, medical, or financial advice.
      </p>
    ),
  },
  {
    icon: Ban,
    title: "8. Suspension and termination",
    body: (
      <ul className="list-disc pl-5 space-y-2">
        <li>
          You can stop using the Service at any time and request account and
          data deletion via the{" "}
          <Link
            to="/data-deletion"
            className="text-emerald-600 underline underline-offset-2 hover:text-emerald-700"
          >
            data deletion page
          </Link>{" "}
          or the contacts below.
        </li>
        <li>
          We may suspend or terminate accounts for trial farming, payment
          fraud, spam, illegal content, or conduct that harms the platform or
          other distributors. Where the reason is appealable (for example a
          fraud flag), you can contact us and we will review it.
        </li>
        <li>
          On termination, your prepaid period is not refunded except where we
          terminate you without cause, in which case unused full months are
          refunded pro-rata.
        </li>
      </ul>
    ),
  },
  {
    icon: Scale,
    title: "9. Disclaimers and liability",
    body: (
      <p>
        The Service is provided "as is" and "as available". We depend on
        third-party platforms (Meta, TikTok, WhatsApp, Gemini, Megapay, hosting
        providers); their outages or rule changes can interrupt features, and
        we are not liable for their acts. To the maximum extent permitted by
        Kenyan law, SumaSales's total liability for any claim is limited to the
        amount you paid us in the 30 days before the claim. Nothing in these
        Terms excludes liability that cannot be excluded under Kenyan law.
      </p>
    ),
  },
  {
    icon: Scale,
    title: "10. Governing law",
    body: (
      <p>
        These Terms are governed by the laws of the Republic of Kenya. Any
        dispute will first be raised with us directly (we commit to a good-faith
        resolution attempt within 14 days); if unresolved, it is subject to the
        exclusive jurisdiction of Kenyan courts.
      </p>
    ),
  },
  {
    icon: FileText,
    title: "11. Changes and contact",
    body: (
      <p>
        We may update these Terms as the product evolves; material changes are
        announced in the dashboard and the "last updated" date below changes.
        Continued use after notice means acceptance. Questions, billing issues,
        or appeals: WhatsApp support or {CONTACT_EMAIL}. See also our{" "}
        <Link
          to="/accessibility"
          className="text-emerald-600 underline underline-offset-2 hover:text-emerald-700"
        >
          Accessibility Statement
        </Link>
        .
      </p>
    ),
  },
];

export default function TermsOfService() {
  const navigate = useNavigate();
  usePageSeo(buildInfoPageSeo("/terms"));

  return (
    <div className="min-h-screen gradient-mesh">
      {/* Top Bar — same pattern as the data-deletion page */}
      <div className="px-4 sm:px-6 lg:px-8 py-4">
        <div className="mx-auto max-w-3xl">
          <div className="glass-strong rounded-2xl px-6 py-3 flex items-center justify-between">
            <button
              onClick={() => navigate("/")}
              className="flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
            >
              <ArrowLeft className="h-4 w-4" />
              Home
            </button>
            <div className="flex items-center gap-2">
              <BrandMark size="sm" />
              <span className="text-sm font-bold text-foreground hidden sm:block">
                Sumasales <span className="text-gradient">AI Assistant</span>
              </span>
            </div>
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-2xl px-4 sm:px-6 lg:px-8 pb-16">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="text-center mb-10"
        >
          <div className="flex justify-center mb-4">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-600 to-teal-700 shadow-xl shadow-emerald-500/25">
              <FileText className="h-7 w-7 text-white" />
            </div>
          </div>
          <h1 className="text-3xl sm:text-4xl font-black text-foreground mb-3">
            Terms &amp; <span className="text-gradient">Conditions</span>
          </h1>
          <p className="text-muted-foreground leading-relaxed">
            The agreement between you and {APP_NAME} — covering trials, M-Pesa
            subscriptions, your content, and the rules that keep the platform
            safe and fair for every distributor.
          </p>
        </motion.div>

        <div className="space-y-5">
          {SECTIONS.map(({ icon: Icon, title, body }, i) => (
            <motion.section
              key={title}
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: Math.min(i * 0.04, 0.3) }}
              className="glass-strong rounded-2xl p-6 sm:p-8"
              aria-labelledby={`terms-${i}`}
            >
              <h2
                id={`terms-${i}`}
                className="text-lg font-bold text-foreground mb-3 flex items-center gap-2"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-600/10 border border-emerald-600/20">
                  <Icon className="h-4 w-4 text-emerald-600" />
                </span>
                {title}
              </h2>
              <div className="text-sm text-muted-foreground leading-relaxed space-y-2">
                {body}
              </div>
            </motion.section>
          ))}
        </div>

        {/* Contact block */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2 }}
          className="glass-strong rounded-2xl p-6 sm:p-8 mt-6"
        >
          <h2 className="text-lg font-bold text-foreground mb-3 flex items-center gap-2">
            <MessageCircle className="h-5 w-5 text-emerald-600" />
            Questions or appeals
          </h2>
          <p className="text-sm text-muted-foreground leading-relaxed mb-5">
            Billing problems, account appeals, or anything in these Terms you
            want explained in plain language — reach us directly. We commit to
            a first response within 2 business days.
          </p>
          <div className="flex flex-wrap gap-3">
            <a
              href={`mailto:${CONTACT_EMAIL}`}
              className="inline-flex items-center gap-2 rounded-xl border border-border px-5 py-3 text-sm font-semibold text-foreground transition-colors hover:bg-accent"
            >
              <Mail className="h-4 w-4" />
              {CONTACT_EMAIL}
            </a>
            <a
              href={whatsappSupportLink(
                "Hi! I have a question about the Sumasales Terms & Conditions.",
              )}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-br from-emerald-600 to-teal-700 px-5 py-3 text-sm font-bold text-white shadow-lg shadow-emerald-600/25 transition-transform hover:scale-[1.02]"
            >
              <MessageCircle className="h-4 w-4" />
              WhatsApp us
            </a>
          </div>
        </motion.div>

        <p className="text-center text-xs text-muted-foreground mt-8">
          Last updated: September 2026 · Governed by the laws of the Republic
          of Kenya.
        </p>
      </div>
    </div>
  );
}
