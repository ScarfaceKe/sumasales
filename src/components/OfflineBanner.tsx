import { useEffect, useState } from "react";
import { Wifi, WifiOff } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";

/**
 * Global connectivity banner.
 *
 * - Offline: pinned amber bar "You're offline — showing saved content".
 * - Back online: brief green confirmation that auto-dismisses, so users
 *   know their actions will start syncing again.
 */
export function OfflineBanner() {
  const [online, setOnline] = useState(
    typeof navigator === "undefined" ? true : navigator.onLine,
  );
  const [justReconnected, setJustReconnected] = useState(false);

  useEffect(() => {
    const goOffline = () => setOnline(false);
    const goOnline = () => {
      setOnline(true);
      setJustReconnected(true);
      window.setTimeout(() => setJustReconnected(false), 3500);
    };
    window.addEventListener("offline", goOffline);
    window.addEventListener("online", goOnline);
    return () => {
      window.removeEventListener("offline", goOffline);
      window.removeEventListener("online", goOnline);
    };
  }, []);

  const showOffline = !online;

  return (
    <AnimatePresence>
      {(showOffline || justReconnected) && (
        <motion.div
          initial={{ y: -48, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: -48, opacity: 0 }}
          transition={{ type: "spring", stiffness: 260, damping: 26 }}
          role="status"
          className={`fixed inset-x-0 top-0 z-[60] flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-white shadow-lg ${
            showOffline ? "bg-amber-600" : "bg-emerald-600"
          }`}
        >
          {showOffline ? (
            <>
              <WifiOff className="h-3.5 w-3.5" />
              You're offline — pages show saved content until the connection returns
            </>
          ) : (
            <>
              <Wifi className="h-3.5 w-3.5" />
              Back online — everything is syncing again
            </>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
