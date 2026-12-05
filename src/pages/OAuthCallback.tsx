import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { Loader2, CheckCircle, AlertCircle } from "lucide-react";
import { motion } from "framer-motion";
import { BrandMark } from "@/components/BrandMark";
import { describeAuthError } from "@/lib/friendlyErrors";

/**
 * OAuth Callback page.
 * Receives the authorization code from Facebook/Instagram/TikTok,
 * exchanges it for an access token, and saves the connection.
 *
 * This page is opened in a popup by the SocialConnectionsPage.
 * After saving, it sends a message to the parent window and closes.
 */
export default function OAuthCallback() {
  const [searchParams] = useSearchParams();
  const [status, setStatus] = useState<"loading" | "success" | "error">(
    "loading",
  );
  const [message, setMessage] = useState("Processing...");

  useEffect(() => {
    // Platform comes from "state" param (TikTok/Facebook) or "platform" param (our redirects)
    // Also derive from URL path: /auth/tiktok/callback -> tiktok
    const state = searchParams.get("state");
    const platformFromPath = window.location.pathname.includes("/tiktok/")
      ? "tiktok"
      : window.location.pathname.includes("/instagram/")
        ? "instagram"
        : "facebook";
    const platform = searchParams.get("platform") || state || platformFromPath;
    const code = searchParams.get("code");
    const error = searchParams.get("error");

    // Compute initial state from URL params (external system sync)
    function processParams() {
      if (error) {
        setStatus("error");
        setMessage(`Authorization failed: ${error}`);
        return;
      }

      if (!platform || !code) {
        setStatus("error");
        setMessage("Missing platform or authorization code.");
        return;
      }

      handleExchange();
    }

    async function handleExchange() {
      try {
        // Post the code back to the parent window.
        // The parent (SocialConnectionsPage) is authenticated and handles
        // the token exchange + connectAccount mutation.
        if (window.opener) {
          window.opener.postMessage(
            {
              type: "oauth-success",
              platform: platform,
              code: code,
            },
            "*",
          );
          setStatus("success");
          setMessage("Authorization received. Closing...");
          setTimeout(() => window.close(), 1500);
        } else {
          // Fallback: no parent window (direct navigation)
          setStatus("error");
          setMessage(
            "Please close this window and try connecting from the dashboard.",
          );
        }
      } catch (err) {
        console.error("OAuth exchange failed:", err);
        setStatus("error");
        // BUSINESS RULE: the connect screen speaks human — never codes,
        // request IDs or framework noise. (Internal postMessage keeps the
        // raw text for logs; the USER-facing message is translated.)
        setMessage(describeAuthError(err));

        // Notify parent window of failure
        if (window.opener) {
          window.opener.postMessage(
            {
              type: "oauth-error",
              platform: platform,
              error: describeAuthError(err),
            },
            "*",
          );
        }
      }
    }

    processParams();
  }, [searchParams]);

  const platformName =
    searchParams.get("state") ||
    (window.location.pathname.includes("/tiktok/")
      ? "TikTok"
      : window.location.pathname.includes("/instagram/")
        ? "Instagram"
        : "Facebook");

  return (
    <div className="min-h-screen gradient-mesh flex items-center justify-center px-4">
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.3 }}
        className="glass-strong rounded-3xl p-8 sm:p-10 max-w-sm w-full text-center"
      >
        {/* Official brand mark — the SS glass badge, same as auth */}
        <div className="flex justify-center mb-6">
          <BrandMark size="lg" />
        </div>

        {status === "loading" && (
          <>
            <Loader2 className="h-12 w-12 text-emerald-600 animate-spin mx-auto mb-4" />
            <h2 className="text-lg font-bold text-foreground mb-2">
              Connecting {platformName}
            </h2>
            <p className="text-sm text-muted-foreground">{message}</p>
          </>
        )}

        {status === "success" && (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
          >
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500 to-green-600 mx-auto mb-4 shadow-lg shadow-emerald-500/30">
              <CheckCircle className="h-7 w-7 text-white" />
            </div>
            <h2 className="text-lg font-bold text-foreground mb-2">
              Connected!
            </h2>
            <p className="text-sm text-muted-foreground">{message}</p>
            <p className="text-xs text-muted-foreground/60 mt-4">
              This window will close automatically.
            </p>
          </motion.div>
        )}

        {status === "error" && (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
          >
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-red-500 to-red-600 mx-auto mb-4 shadow-lg shadow-red-500/30">
              <AlertCircle className="h-7 w-7 text-white" />
            </div>
            <h2 className="text-lg font-bold text-foreground mb-2">
              Connection Failed
            </h2>
            <p className="text-sm text-muted-foreground mb-6">{message}</p>
            <button
              onClick={() => window.close()}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-700 text-white font-semibold shadow-lg shadow-emerald-600/25 hover:shadow-emerald-600/40 transition-all"
            >
              Close Window
            </button>
          </motion.div>
        )}
      </motion.div>
    </div>
  );
}
