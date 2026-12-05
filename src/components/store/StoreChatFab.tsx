import { AnimatePresence, motion } from "framer-motion";
import { MessageCircle } from "lucide-react";
import { useState } from "react";

/**
 * The online store's own floating WhatsApp chat.
 *
 * It must always point at the current premium member's resolved store number.
 * The platform support number is deliberately hidden on store routes; this is
 * the only floating chat a shopper sees there.
 */
export function StoreChatFab({
  href,
  sellerName,
}: {
  href: string | null | undefined;
  sellerName: string;
}) {
  const [expanded, setExpanded] = useState(false);

  if (!href) return null;

  return (
    <motion.a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Chat with ${sellerName} on WhatsApp`}
      className="group fixed bottom-5 right-5 z-40 flex items-center"
      initial={{ opacity: 0, scale: 0.7, y: 18 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      transition={{ delay: 0.35, type: "spring", stiffness: 260, damping: 20 }}
      onMouseEnter={() => setExpanded(true)}
      onMouseLeave={() => setExpanded(false)}
      onFocus={() => setExpanded(true)}
      onBlur={() => setExpanded(false)}
      onClick={() => setExpanded(false)}
      whileHover={{ scale: 1.04 }}
      whileTap={{ scale: 0.94 }}
    >
      <AnimatePresence>
        {expanded && (
          <motion.span
            initial={{ opacity: 0, x: 8 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 8 }}
            className="mr-3 hidden max-w-[14rem] truncate rounded-2xl border border-white/90 bg-white px-4 py-2.5 text-xs font-bold text-[#245b82] shadow-[0_18px_36px_-20px_rgba(53,101,140,0.5)] sm:block"
          >
            Chat with {sellerName}
          </motion.span>
        )}
      </AnimatePresence>
      <span className="relative flex h-14 w-14 items-center justify-center rounded-full border border-white/50 bg-[#245b82] text-white shadow-[0_18px_34px_-14px_rgba(36,91,130,0.85),inset_0_2px_4px_rgba(255,255,255,0.28),inset_0_-5px_10px_rgba(13,50,74,0.3)]">
        <span className="absolute inset-0 animate-ping rounded-full bg-[#8fc5e9]/35" />
        <MessageCircle className="relative h-6 w-6" />
        <span className="absolute right-0.5 top-0.5 h-3.5 w-3.5 rounded-full border-2 border-white bg-emerald-400" />
      </span>
    </motion.a>
  );
}
