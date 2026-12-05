import { motion, AnimatePresence, useScroll, useSpring } from "framer-motion";
import { ArrowUp, Moon, Sun, MessageCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { useTheme } from "@/hooks/use-theme";

/** Kenyan WhatsApp support number — international format for wa.me links. */
export const SUPPORT_WHATSAPP = "254740413458";

export function whatsappSupportLink(message?: string): string {
  const text = encodeURIComponent(
    message ?? "Hi! I'm a Sumasales user and I need some help.",
  );
  return `https://wa.me/${SUPPORT_WHATSAPP}?text=${text}`;
}

/* ─── Floating WhatsApp Support ────────────────────────────────────────────── */

export function FloatingWhatsAppSupport() {
  const [expanded, setExpanded] = useState(false);

  return (
    <motion.a
      href={whatsappSupportLink()}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Chat with us on WhatsApp"
      className="fixed bottom-5 right-5 z-40 group"
      initial={{ opacity: 0, scale: 0, y: 20 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      transition={{ delay: 1, type: "spring", stiffness: 260, damping: 20 }}
      onMouseEnter={() => setExpanded(true)}
      onMouseLeave={() => setExpanded(false)}
      onFocus={() => setExpanded(true)}
      onBlur={() => setExpanded(false)}
      onClick={() => setExpanded(false)}
      whileHover={{ scale: 1.05 }}
      whileTap={{ scale: 0.95 }}
    >
      {/* Label chip — slides out on hover/desktop */}
      <AnimatePresence>
        {expanded && (
          <motion.span
            initial={{ opacity: 0, x: 8 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 8 }}
            className="absolute right-full top-1/2 -translate-y-1/2 mr-3 whitespace-nowrap rounded-full glass-strong px-4 py-2 text-xs font-semibold text-foreground shadow-lg"
          >
            Chat with us on WhatsApp
          </motion.span>
        )}
      </AnimatePresence>
      {/* Pulse ring */}
      <span className="absolute inset-0 rounded-full bg-emerald-500/40 animate-ping" />
      <span className="relative flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-emerald-500 to-green-600 shadow-xl shadow-emerald-600/40">
        <MessageCircle className="h-7 w-7 text-white" />
      </span>
      {/* Online dot */}
      <span className="absolute bottom-0.5 right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-white shadow">
        <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
      </span>
    </motion.a>
  );
}

/* ─── Theme Toggle ─────────────────────────────────────────────────────────── */

export function ThemeToggle({ className = "" }: { className?: string }) {
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === "dark";

  return (
    <button
      onClick={toggleTheme}
      aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
      title={isDark ? "Switch to light mode" : "Switch to dark mode"}
      className={`relative flex h-9 w-9 items-center justify-center rounded-xl glass-card text-foreground/70 hover:text-foreground hover:bg-white/60 transition-all duration-300 hover:scale-105 active:scale-95 ${className}`}
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={theme}
          initial={{ rotate: -90, opacity: 0, scale: 0.5 }}
          animate={{ rotate: 0, opacity: 1, scale: 1 }}
          exit={{ rotate: 90, opacity: 0, scale: 0.5 }}
          transition={{ duration: 0.2 }}
          className="flex"
        >
          {isDark ? (
            <Sun className="h-4 w-4 text-amber-400" />
          ) : (
            <Moon className="h-4 w-4" />
          )}
        </motion.span>
      </AnimatePresence>
    </button>
  );
}

/* ─── Scroll Progress Bar ──────────────────────────────────────────────────── */

export function ScrollProgressBar() {
  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, {
    stiffness: 120,
    damping: 30,
    restDelta: 0.001,
  });

  return (
    <motion.div
      className="fixed top-0 left-0 right-0 z-[60] h-1 origin-left bg-gradient-to-r from-emerald-500 via-teal-500 to-emerald-600"
      style={{ scaleX }}
    />
  );
}

/* ─── Back To Top ──────────────────────────────────────────────────────────── */

export function BackToTop() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const onScroll = () => setVisible(window.scrollY > 400);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <AnimatePresence>
      {visible && (
        <motion.button
          initial={{ opacity: 0, y: 16, scale: 0.8 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 16, scale: 0.8 }}
          whileHover={{ scale: 1.08 }}
          whileTap={{ scale: 0.92 }}
          onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          aria-label="Scroll back to top"
          className="fixed bottom-5 left-5 z-40 flex h-11 w-11 items-center justify-center rounded-full glass-strong text-foreground shadow-lg hover:text-emerald-600 transition-colors"
        >
          <ArrowUp className="h-5 w-5" />
        </motion.button>
      )}
    </AnimatePresence>
  );
}

/* ─── Cookie Banner ────────────────────────────────────────────────────────── */

const COOKIE_CONSENT_KEY = "sumasales-cookie-consent";

export function CookieBanner() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    try {
      if (!localStorage.getItem(COOKIE_CONSENT_KEY)) {
        const timer = setTimeout(() => setVisible(true), 1500);
        return () => clearTimeout(timer);
      }
    } catch {
      /* storage unavailable — just don't show the banner */
    }
  }, []);

  const choose = (value: "accepted" | "essential") => {
    try {
      localStorage.setItem(COOKIE_CONSENT_KEY, value);
    } catch {
      /* ignore */
    }
    setVisible(false);
  };

  return (
    <AnimatePresence>
      {/* Click-through notice: on phones it overlaps the hero CTA and the
          sign-in switch. Only its two choices capture taps; everything else
          must reach the page underneath. */}
      {visible && (
        <motion.div
          initial={{ opacity: 0, y: 40 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 40 }}
          transition={{ type: "spring", stiffness: 260, damping: 26 }}
          className="fixed bottom-4 left-4 right-4 sm:left-auto sm:right-20 sm:bottom-5 sm:max-w-md z-50 pointer-events-none"
          role="dialog"
          aria-label="Cookie consent"
        >
          <div className="glass-strong rounded-2xl p-5 shadow-2xl pointer-events-none">
            <p className="text-sm text-foreground leading-relaxed">
              We use cookies to keep you signed in and improve your experience.
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                onClick={() => choose("accepted")}
                className="pointer-events-auto rounded-xl bg-gradient-to-r from-emerald-600 to-teal-700 px-4 py-2 text-xs font-semibold text-white shadow-md shadow-emerald-600/25 hover:shadow-lg hover:scale-[1.02] active:scale-95 transition-all"
              >
                Accept all
              </button>
              <button
                onClick={() => choose("essential")}
                className="pointer-events-auto rounded-xl glass-card px-4 py-2 text-xs font-medium text-foreground hover:bg-white/60 active:scale-95 transition-all"
              >
                Essential only
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
