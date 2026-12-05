import { motion } from "framer-motion";
import {
  Accessibility,
  Keyboard,
  Eye,
  Volume2,
  Contrast,
  ArrowLeft,
  MessageCircle,
  CheckCircle2,
} from "lucide-react";
import { useNavigate } from "react-router";
import { BrandMark } from "@/components/BrandMark";
import { whatsappSupportLink } from "@/components/GlobalWidgets";
import { buildInfoPageSeo, usePageSeo } from "@/lib/seo";

/**
 * Accessibility statement (ADA/WCAG compliance page) — the reel's mandate.
 * Sumasales is a Kenya-first product: WCAG is the reference standard and the
 * Kenya ICT Accessibility Standards (2019) draw on the same WCAG baseline.
 */

const COMMITMENTS = [
  {
    icon: Keyboard,
    title: "Keyboard navigation",
    body: "Every page works without a mouse. Press Tab to move through links and buttons, press ? anywhere for the full shortcut list, and use g then d to jump to the dashboard (g+s shop, g+h home, g+c chamber, g+a admin). A skip-to-content link is the first stop on every page.",
  },
  {
    icon: Eye,
    title: "Screen reader support",
    body: "Pages use semantic HTML landmarks, every product and profile image carries descriptive alt text, dialogs are announced with proper roles, and form fields are labelled. Dynamic updates (upload progress, toasts) are announced politely.",
  },
  {
    icon: Contrast,
    title: "Color and contrast",
    body: "Text meets or exceeds WCAG AA contrast ratios (4.5:1 for body text) in both light and dark themes. Color is never the only way information is conveyed — icons and text labels always accompany status colors.",
  },
  {
    icon: Volume2,
    title: "Motion and sensitivity",
    body: "Animations are subtle and never flash more than three times per second. Focus indicators are always visible when navigating by keyboard.",
  },
];

export default function AccessibilityStatement() {
  const navigate = useNavigate();
  usePageSeo(buildInfoPageSeo("/accessibility"));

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
        {/* Header */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="text-center mb-10"
        >
          <div className="flex justify-center mb-4">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-600 to-teal-700 shadow-xl shadow-emerald-500/25">
              <Accessibility className="h-7 w-7 text-white" />
            </div>
          </div>
          <h1 className="text-3xl sm:text-4xl font-black text-foreground mb-3">
            Accessibility <span className="text-gradient">Statement</span>
          </h1>
          <p className="text-muted-foreground leading-relaxed">
            Sumasales AI Assistant is built to be usable by everyone — including
            distributors and customers who rely on screen readers, keyboards,
            or high-contrast displays. We target the{" "}
            <strong className="text-foreground">WCAG 2.1 AA</strong> guidelines,
            the baseline behind ADA compliance and the Kenya ICT Accessibility
            Standards.
          </p>
        </motion.div>

        {/* Conformance summary */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.08 }}
          className="glass-strong rounded-2xl p-6 sm:p-8 mb-6"
        >
          <h2 className="text-lg font-bold text-foreground mb-4 flex items-center gap-2">
            <CheckCircle2 className="h-5 w-5 text-emerald-600" />
            What we commit to
          </h2>
          <div className="space-y-6">
            {COMMITMENTS.map(({ icon: Icon, title, body }) => (
              <div key={title} className="flex gap-4">
                <div className="shrink-0 flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-600/10 border border-emerald-600/20">
                  <Icon className="h-5 w-5 text-emerald-600" />
                </div>
                <div>
                  <h3 className="font-semibold text-foreground mb-1">{title}</h3>
                  <p className="text-sm text-muted-foreground leading-relaxed">
                    {body}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </motion.div>

        {/* Known limitations — honesty is part of conformance */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.14 }}
          className="glass-strong rounded-2xl p-6 sm:p-8 mb-6"
        >
          <h2 className="text-lg font-bold text-foreground mb-3">
            Known limitations
          </h2>
          <p className="text-sm text-muted-foreground leading-relaxed">
            Some third-party embeds (such as social media OAuth popups) are
            outside our control and may not be fully accessible. We pass what we
            can (clear error text, keyboard focus on return) and keep the
            surface as small as possible. If you hit a barrier anywhere else,
            tell us — we fix accessibility reports first.
          </p>
        </motion.div>

        {/* Feedback channel */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2 }}
          className="glass-strong rounded-2xl p-6 sm:p-8"
        >
          <h2 className="text-lg font-bold text-foreground mb-3 flex items-center gap-2">
            <MessageCircle className="h-5 w-5 text-emerald-600" />
            Report an accessibility barrier
          </h2>
          <p className="text-sm text-muted-foreground leading-relaxed mb-5">
            If any part of this site blocks you, message us on WhatsApp
            describing the page and what happened. We aim to respond within two
            business days and will work with you directly until it's resolved.
          </p>
          <a
            href={whatsappSupportLink(
              "Hi! I'd like to report an accessibility barrier on Sumasales.",
            )}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-br from-emerald-600 to-teal-700 px-5 py-3 text-sm font-bold text-white shadow-lg shadow-emerald-600/25 transition-transform hover:scale-[1.02]"
          >
            <MessageCircle className="h-4 w-4" />
            Contact support on WhatsApp
          </a>
        </motion.div>

        <p className="text-center text-xs text-muted-foreground mt-8">
          Last updated: September 2026 · Applies to sumasales.co.ke and all
          Sumasales web properties.
        </p>
      </div>
    </div>
  );
}
