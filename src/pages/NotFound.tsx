import { motion } from "framer-motion";
import { useNavigate } from "react-router";
import { ArrowLeft, Home, ShoppingBag, MessageCircle, Compass } from "lucide-react";
import { BrandMark } from "@/components/BrandMark";
import { useAuth } from "@/hooks/use-auth";
import { whatsappSupportLink } from "@/components/GlobalWidgets";

export default function NotFound() {
  const navigate = useNavigate();
  // LIVE AUTH STATE — never greet a signed-in user with "Sign In".
  const { isAuthenticated, isLoading: authLoading } = useAuth();

  return (
    <div className="min-h-screen gradient-mesh flex flex-col">
      {/* Nav */}
      <div className="px-4 sm:px-6 lg:px-8 py-4">
        <div className="mx-auto max-w-7xl">
          <div className="glass-strong rounded-2xl px-6 py-3 flex items-center justify-between">
            <div
              className="flex items-center gap-3 cursor-pointer hover:opacity-80 transition-opacity"
              onClick={() => navigate("/")}
            >
              <BrandMark size="md" />
              <span className="text-lg font-bold tracking-tight text-foreground">
                Sumasales <span className="text-gradient font-semibold">AI Assistant</span>
              </span>
            </div>
            <button
              onClick={() => navigate("/")}
              className="rounded-xl bg-gradient-to-r from-emerald-600 to-teal-700 px-5 py-2 text-sm font-semibold text-white shadow-lg shadow-emerald-600/25 hover:shadow-emerald-600/40 hover:scale-[1.02] active:scale-95 transition-all"
            >
              Go Home
            </button>
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 flex items-center justify-center px-4 pb-16 pt-10">
        <div className="max-w-lg w-full">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
            className="text-center"
          >
            {/* 404 Number with floating animation */}
            <motion.div
              initial={{ scale: 0.8, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ duration: 0.5, delay: 0.1 }}
              className="mb-8 relative"
            >
              <motion.span
                animate={{ y: [0, -8, 0] }}
                transition={{ duration: 4, repeat: Infinity, ease: "easeInOut" }}
                className="block text-[7rem] sm:text-[10rem] font-extrabold leading-none text-gradient opacity-20 select-none"
              >
                404
              </motion.span>
              {/* Soft glow behind the number */}
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="h-40 w-40 rounded-full bg-emerald-400/10 blur-3xl" />
              </div>
            </motion.div>

            {/* Message */}
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.2 }}
              className="glass-strong rounded-3xl p-8 sm:p-10"
            >
              <div className="flex justify-center mb-5">
                <motion.div
                  animate={{ rotate: [0, -6, 6, 0] }}
                  transition={{ duration: 5, repeat: Infinity, ease: "easeInOut" }}
                  className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 shadow-xl shadow-emerald-500/25"
                >
                  <Compass className="h-7 w-7 text-white" />
                </motion.div>
              </div>
              <h1 className="text-2xl font-bold text-foreground mb-3">
                This page took a wrong turn
              </h1>
              <p className="text-sm text-muted-foreground leading-relaxed mb-8 max-w-sm mx-auto">
                The page you're looking for doesn't exist or has been moved.
                No stress — your dashboard and the full product catalog are
                right where you left them.
              </p>

              <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
                <button
                  onClick={() => navigate("/")}
                  className="flex items-center gap-2.5 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-700 px-7 py-3.5 text-sm font-semibold text-white shadow-lg shadow-emerald-600/25 hover:shadow-emerald-600/40 transition-all duration-300 hover:scale-[1.02] active:scale-95"
                >
                  <Home className="h-4 w-4" />
                  Back to Home
                </button>
                <button
                  onClick={() => navigate(-1)}
                  className="flex items-center gap-2 rounded-2xl glass-card px-7 py-3.5 text-sm font-semibold text-foreground hover:bg-white/70 dark:hover:bg-white/10 transition-all duration-300 hover:scale-[1.02] active:scale-95"
                >
                  <ArrowLeft className="h-4 w-4" />
                  Go Back
                </button>
              </div>
            </motion.div>

            {/* Quick Links */}
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.35 }}
              className="mt-6 flex items-center justify-center gap-6 text-xs text-muted-foreground"
            >
              <button
                onClick={() => navigate("/shop")}
                className="flex items-center gap-1.5 hover:text-emerald-600 transition-colors"
              >
                <ShoppingBag className="h-3.5 w-3.5" />
                Browse Products
              </button>
              {!authLoading && !isAuthenticated && (
                <button
                  onClick={() => navigate("/auth?mode=signin")}
                  className="hover:text-emerald-600 transition-colors"
                >
                  Sign In
                </button>
              )}
              {isAuthenticated && (
                <button
                  onClick={() => navigate("/dashboard")}
                  className="hover:text-emerald-600 transition-colors"
                >
                  Dashboard
                </button>
              )}
              <a
                href={whatsappSupportLink("Hi! I landed on a page that doesn't exist on Sumasales.")}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 hover:text-emerald-600 transition-colors"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                WhatsApp Support
              </a>
            </motion.div>
          </motion.div>
        </div>
      </div>
    </div>
  );
}
