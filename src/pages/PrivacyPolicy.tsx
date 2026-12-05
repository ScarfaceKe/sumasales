import { motion } from "framer-motion";
import {
  Shield,
  Database,
  Share2,
  Scale,
  Trash2,
  Clock,
  Cookie,
  Lock,
  UserX,
  ArrowLeft,
  MessageCircle,
  Mail,
} from "lucide-react";
import { Link, useNavigate } from "react-router";
import { BrandMark } from "@/components/BrandMark";
import { whatsappSupportLink } from "@/components/GlobalWidgets";
import { buildInfoPageSeo, usePageSeo } from "@/lib/seo";

/**
 * Privacy Policy for Sumasales AI Assistant — written for the way this app
 * actually works, under the Kenya Data Protection Act, 2019 (the ODPC is the
 * regulator). Every section below mirrors real data flows in the product:
 * Convex (database/storage, EU), Gemini (AI), Meta + TikTok (social posting),
 * Resend (email), Megapay (M-Pesa STK), the WhatsApp bridge (opt-in alerts).
 */

const APP_NAME = "SumaSales AI Assistant";
const CONTACT_EMAIL = "privacy@sumasales.co.ke";
const DPO_LINE =
  "Data Protection Officer, Sumasales — " + CONTACT_EMAIL;

const SECTIONS: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  body: React.ReactNode;
}[] = [
  {
    icon: Database,
    title: "1. Who we are and what this policy covers",
    body: (
      <>
        <p>
          {APP_NAME} ("Sumasales", "we") is a social-media automation platform
          for independent BF Suma distributors in Kenya. It connects your
          social accounts, helps you promote BF Suma products with AI-assisted
          content, manages leads, and posts to your own pages on your behalf.
          This policy explains what personal data we collect, why, who we share
          it with, and your rights under the{" "}
          <strong className="text-foreground">
            Kenya Data Protection Act, 2019
          </strong>
          . It applies to sumasales.co.ke, the distributor dashboard, and the
          public mini-stores.
        </p>
      </>
    ),
  },
  {
    icon: UserX,
    title: "2. Data we collect",
    body: (
      <ul className="list-disc pl-5 space-y-2">
        <li>
          <strong className="text-foreground">Account data:</strong> your name,
          email address, and password (passwords are stored only as salted
          hashes; email sign-in uses expiring verification codes).
        </li>
        <li>
          <strong className="text-foreground">Profile & business data:</strong>{" "}
          the products you choose to promote, your public store/username, and
          optional WhatsApp number for order notifications.
        </li>
        <li>
          <strong className="text-foreground">Connected social accounts:</strong>{" "}
          when you link Facebook/Instagram or TikTok we store the connection's
          access tokens, page IDs, and account names — used only to post your
          scheduled content and read interactions on those pages.
        </li>
        <li>
          <strong className="text-foreground">Content you upload:</strong>{" "}
          product photos and promotional videos you or the admin upload. Files
          are stored in encrypted object storage; our database keeps only
          references, never the file contents.
        </li>
        <li>
          <strong className="text-foreground">Payment data:</strong> the
          M-Pesa phone number you enter for a subscription and the transaction
          identifiers Megapay returns. We never see or store your M-Pesa PIN or
          full card details.
        </li>
        <li>
          <strong className="text-foreground">Fraud-prevention signals:</strong>{" "}
          IP address, device fingerprint (browser + screen size), and trial
          attempts — used solely to stop free-trial abuse. Shared networks
          (home WiFi, office, mobile data) are never treated as identity on
          their own.
        </li>
        <li>
          <strong className="text-foreground">Technical logs:</strong> minimal
          server logs needed to run and secure the service.
        </li>
      </ul>
    ),
  },
  {
    icon: Scale,
    title: "3. Why we process it (lawful bases)",
    body: (
      <ul className="list-disc pl-5 space-y-2">
        <li>
          <strong className="text-foreground">Contract</strong> — to provide the
          service you signed up for: your dashboard, AI-generated drafts,
          scheduling, posting, and your mini-store.
        </li>
        <li>
          <strong className="text-foreground">Legitimate interests</strong> —
          securing accounts, preventing trial fraud and abuse, and keeping the
          platform safe for everyone.
        </li>
        <li>
          <strong className="text-foreground">Consent</strong> — optional
          features: connecting a social account, WhatsApp lead alerts
          (opt-in only, and you can opt out at any time), and non-essential
          cookies.
        </li>
        <li>
          <strong className="text-foreground">Legal obligation</strong> —
          keeping transaction records where Kenyan law requires it.
        </li>
      </ul>
    ),
  },
  {
    icon: Share2,
    title: "4. Who we share data with",
    body: (
      <>
        <p className="mb-3">
          We never sell your data. We share it only with the processors needed
          to run the service:
        </p>
        <ul className="list-disc pl-5 space-y-2">
          <li>
            <strong className="text-foreground">Convex</strong> — database,
            object storage and hosting of the app's backend (EU region).
          </li>
          <li>
            <strong className="text-foreground">Freebuff</strong> — hosting of
            the web application.
          </li>
          <li>
            <strong className="text-foreground">Google (Gemini API)</strong> —
            generates the AI drafts, captions, and replies you request. Your
            product info and prompts are sent to generate content; we do not
            use your data to train their models.
          </li>
          <li>
            <strong className="text-foreground">Meta (Facebook / Instagram)</strong>{" "}
            and <strong className="text-foreground">TikTok</strong> — receive
            the content and tokens needed to publish to <em>your own</em> pages
            when you connect them.
          </li>
          <li>
            <strong className="text-foreground">Resend</strong> — delivers
            transactional emails (sign-in codes, account notices).
          </li>
          <li>
            <strong className="text-foreground">Megapay</strong> — processes
            M-Pesa STK Push subscription payments.
          </li>
          <li>
            <strong className="text-foreground">WhatsApp</strong> — the
            business number sends opted-in lead digests and order notifications
            to distributors and their customers.
          </li>
        </ul>
        <p>
          Some processors store data outside Kenya; transfers rely on
          appropriate safeguards as required by the Act.
        </p>
      </>
    ),
  },
  {
    icon: Clock,
    title: "5. How long we keep it",
    body: (
      <ul className="list-disc pl-5 space-y-2">
        <li>Account and content data — while your account is active.</li>
        <li>Payment/subscription records — as required by Kenyan tax and
          commercial law.</li>
        <li>Fraud-prevention signals — up to 12 months, then deleted.</li>
        <li>Server logs — 90 days.</li>
      </ul>
    ),
  },
  {
    icon: Trash2,
    title: "6. Your rights (and how to use them)",
    body: (
      <>
        <p className="mb-3">
          Under the Act you can ask us to: access your data, correct it, delete
          it ("right to erasure"), object to or restrict processing, and
          withdraw consent at any time.
        </p>
        <p className="mb-3">
          <strong className="text-foreground">
            Self-service deletion is built in:
          </strong>{" "}
          our{" "}
          <Link
            to="/data-deletion"
            className="text-emerald-600 underline underline-offset-2 hover:text-emerald-700"
          >
            data deletion page
          </Link>{" "}
          lets you request erasure by email and receive a confirmation code you
          can use to track the request to completion.
        </p>
        <p>
          For anything else — access, correction, objections — email{" "}
          {CONTACT_EMAIL} or use WhatsApp below. We respond within{" "}
          <strong className="text-foreground">7 days</strong>.
        </p>
      </>
    ),
  },
  {
    icon: Cookie,
    title: "7. Cookies",
    body: (
      <p>
        We use a small number of strictly necessary cookies/local storage
        entries for sign-in sessions, theme, and cookie-preference memory —
        nothing promotional. Your consent choice is recorded on your first
        visit and you can change it by clearing site data.
      </p>
    ),
  },
  {
    icon: Lock,
    title: "8. How we protect your data",
    body: (
      <p>
        Passwords are hashed, never stored in plain text. Social tokens are
        scoped to your own pages and stored server-side. Uploads are verified
        and stored in encrypted object storage — the database never holds file
        contents. Payment callbacks are cryptographically verified. Admin
        functions sit behind a server-verified password gate. Access to
        production data is limited to the operator.
      </p>
    ),
  },
  {
    icon: Shield,
    title: "9. Children",
    body: (
      <p>
        The service is for adult BF Suma distributors and their customers. We
        do not knowingly collect data from children; if you believe a minor
        has given us data, contact us and we will delete it.
      </p>
    ),
  },
  {
    icon: Scale,
    title: "10. Complaints",
    body: (
      <p>
        You may complain to us first (we will fix it), and you have the right
        to lodge a complaint with the{" "}
        <strong className="text-foreground">
          Office of the Data Protection Commissioner (ODPC)
        </strong>{" "}
        in Kenya.
      </p>
    ),
  },
  {
    icon: Clock,
    title: "11. Changes to this policy",
    body: (
      <p>
        If we change materially how we handle your data we will update this
        page and notify signed-in users in the dashboard. The "last updated"
        date below always reflects the current version.
      </p>
    ),
  },
];

export default function PrivacyPolicy() {
  const navigate = useNavigate();
  usePageSeo(buildInfoPageSeo("/privacy"));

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
              <Shield className="h-7 w-7 text-white" />
            </div>
          </div>
          <h1 className="text-3xl sm:text-4xl font-black text-foreground mb-3">
            Privacy <span className="text-gradient">Policy</span>
          </h1>
          <p className="text-muted-foreground leading-relaxed">
            How {APP_NAME} collects, uses, and protects your personal data —
            written under the Kenya Data Protection Act, 2019.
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
              aria-labelledby={`policy-${i}`}
            >
              <h2
                id={`policy-${i}`}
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
            <Mail className="h-5 w-5 text-emerald-600" />
            Reach our data team
          </h2>
          <p className="text-sm text-muted-foreground leading-relaxed mb-5">
            {DPO_LINE}. Privacy questions, data requests, or complaints — we
            answer within 7 days. Prefer chat?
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
                "Hi! I have a privacy question about Sumasales.",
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
          Last updated: September 2026 · Applies to sumasales.co.ke and all
          Sumasales web properties.
        </p>
      </div>
    </div>
  );
}
