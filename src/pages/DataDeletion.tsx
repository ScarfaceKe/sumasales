import { useState } from "react";
import { motion } from "framer-motion";
import {
  Trash2,
  Shield,
  Clock,
  ArrowLeft,
  CheckCircle,
  Globe,
  AlertTriangle,
  UserX,
} from "lucide-react";
import { useNavigate } from "react-router";
import { useMutation, useAction } from "convex/react";
import { toast } from "sonner";
import { api } from "../convex/_generated/api";
import { useAuth } from "../hooks/use-auth";
import { describeError } from "../lib/friendlyErrors";
import { BrandMark } from "@/components/BrandMark";
import { buildInfoPageSeo, usePageSeo } from "@/lib/seo";

export default function DataDeletion() {
  const navigate = useNavigate();
  usePageSeo(buildInfoPageSeo("/data-deletion"));
  const [submitted, setSubmitted] = useState(false);
  const [email, setEmail] = useState("");
  const [confirmationCode, setConfirmationCode] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submitDeletion = useMutation(api.dataDeletion.submitEmailDeletionRequest);
  const deleteMyAccount = useAction(api.dataDeletion.requestOwnAccountDeletion);
  const { isAuthenticated } = useAuth();
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email) return;
    setIsSubmitting(true);
    try {
      const result = await submitDeletion({ email });
      setConfirmationCode(result.confirmationCode);
      setSubmitted(true);
    } catch (err) {
      console.error("Failed to submit deletion request:", err);
    }
    setIsSubmitting(false);
  };

  // Signed-in users delete their ENTIRE account here and now — not just
  // their Facebook data. Sessions die instantly, then the full data cascade
  // runs, then the user row itself is removed. The caller is bounced home.
  const handleAccountDeletion = async () => {
    setIsDeletingAccount(true);
    try {
      await deleteMyAccount({});
      toast.success("Account deleted", {
        description: "Your account and all of its data have been permanently removed.",
      });
      setConfirmingDelete(false);
      navigate("/");
    } catch (err) {
      const friendly = describeError(err);
      toast.error(friendly.title, { description: friendly.message });
    } finally {
      setIsDeletingAccount(false);
    }
  };

  const APP_NAME = "SumaSales AI Assistant";
  const CURRENT_DOMAIN = "sumasales.co.ke";
  const CONTACT_EMAIL = "privacy@sumasales.co.ke";
  // Canonical Convex HTTP endpoints (not vanity-domain paths — these are
  // backend routes the Meta app dashboard points at directly). Derived from
  // the same client URL the app bootstraps with, so they always track the
  // active deployment instead of a stale hardcode.
  const CONVEX_SITE_URL =
    (import.meta.env.VITE_CONVEX_URL as string | undefined)?.replace(/\.cloud$/, ".site") ||
    "https://calculating-caiman-257.convex.site";

  return (
    <div className="min-h-screen gradient-mesh">
      {/* Top Bar */}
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
          className="text-center mb-8"
        >
          <div className="flex justify-center mb-4">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-red-500 to-red-600 shadow-xl shadow-red-500/25">
              <Trash2 className="h-7 w-7 text-white" />
            </div>
          </div>
          <h1 className="text-2xl font-bold text-foreground">
            Data Deletion Request
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {APP_NAME} — Facebook Data Deletion Policy
          </p>
          <p className="mt-1 text-xs text-muted-foreground/60">
            Effective for: {CURRENT_DOMAIN}
          </p>
        </motion.div>

        {/* App Information (required by Facebook) */}
        <motion.div
          initial={{ opacity: 0, y: 15 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.05 }}
          className="glass-card rounded-2xl p-6 mb-5 border border-blue-300/30"
        >
          <div className="flex items-center gap-3 mb-4">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600/10 text-blue-700">
              <Globe className="h-5 w-5" />
            </div>
            <h3 className="font-bold text-foreground">App Information</h3>
          </div>
          <div className="text-sm text-muted-foreground space-y-1 ml-13">
            <p><strong className="text-foreground">App Name:</strong> {APP_NAME}</p>
            <p><strong className="text-foreground">Data Deletion URL:</strong> https://{CURRENT_DOMAIN}/data-deletion</p>
            <p><strong className="text-foreground">Callback URL:</strong> {CONVEX_SITE_URL}/dataDeletionCallback</p>
            <p><strong className="text-foreground">Status URL:</strong> {CONVEX_SITE_URL}/dataDeletionStatus</p>
            <p><strong className="text-foreground">Privacy Contact:</strong> <a href={`mailto:${CONTACT_EMAIL}`} className="text-emerald-600 underline">{CONTACT_EMAIL}</a></p>
          </div>
        </motion.div>

        {/* What Data We Collect */}
        <motion.div
          initial={{ opacity: 0, y: 15 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          className="glass-card rounded-2xl p-6 mb-5"
        >
          <div className="flex items-center gap-3 mb-4">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-600/10 text-emerald-700">
              <Shield className="h-5 w-5" />
            </div>
            <h3 className="font-bold text-foreground">Data We Collect</h3>
          </div>
          <ul className="text-sm text-muted-foreground space-y-2 ml-13">
            <li className="flex items-start gap-2">
              <CheckCircle className="h-3.5 w-3.5 text-emerald-600 mt-0.5 shrink-0" />
              Facebook profile information (name, email, profile picture)
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle className="h-3.5 w-3.5 text-emerald-600 mt-0.5 shrink-0" />
              Facebook Pages you manage and their access tokens
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle className="h-3.5 w-3.5 text-emerald-600 mt-0.5 shrink-0" />
              Posts, comments, and engagement data on your Pages
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle className="h-3.5 w-3.5 text-emerald-600 mt-0.5 shrink-0" />
              Messenger conversations for auto-reply features
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle className="h-3.5 w-3.5 text-emerald-600 mt-0.5 shrink-0" />
              Ad campaign data and performance metrics
            </li>
          </ul>
        </motion.div>

        {/* How to Request */}
        <motion.div
          initial={{ opacity: 0, y: 15 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.15 }}
          className="glass-card rounded-2xl p-6 mb-5"
        >
          <div className="flex items-center gap-3 mb-4">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600/10 text-blue-700">
              <Trash2 className="h-5 w-5" />
            </div>
            <h3 className="font-bold text-foreground">
              How to Request Data Deletion
            </h3>
          </div>
          <p className="text-sm text-muted-foreground mb-3 ml-13">
            You can request deletion of your Facebook data from {APP_NAME} in two ways:
          </p>
          <ol className="text-sm text-muted-foreground space-y-2 ml-13 list-decimal list-inside">
            <li>
              <strong className="text-foreground">Through Facebook</strong> — Go to{" "}
              <a href="https://www.facebook.com/settings" target="_blank" rel="noopener noreferrer" className="text-emerald-600 underline">
                Facebook Settings → Apps and Websites
              </a>
              {" "}→ Find {APP_NAME} → Remove
            </li>
            <li>
              <strong className="text-foreground">Via email</strong> — Send an email to{" "}
              <a href={`mailto:${CONTACT_EMAIL}`} className="text-emerald-600 underline">
                {CONTACT_EMAIL}
              </a>{" "}
              with your Facebook email and subject "Data Deletion Request"
            </li>
            <li>
              <strong className="text-foreground">Using the form below</strong> — Submit your request directly
            </li>
          </ol>
        </motion.div>

        {/* Deletion Request Form */}
        <motion.div
          initial={{ opacity: 0, y: 15 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2 }}
          className="glass-card rounded-2xl p-6 mb-5"
        >
          <h3 className="font-bold text-foreground mb-4">
            Submit Deletion Request
          </h3>

          {submitted ? (
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              className="glass-card rounded-xl p-6 text-center border border-emerald-300/30"
            >
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500 to-green-600 mx-auto mb-3 shadow-lg shadow-emerald-500/30">
                <CheckCircle className="h-6 w-6 text-white" />
              </div>
              <p className="text-foreground font-bold">
                Request Submitted Successfully!
              </p>
              <p className="text-sm text-muted-foreground mt-2">
                Your confirmation code:{" "}
                <strong className="text-foreground font-mono">{confirmationCode}</strong>
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                We will process your data deletion within 30 days and send a
                confirmation to <strong className="text-foreground">{email}</strong>.
              </p>
            </motion.div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-foreground mb-2">
                  Facebook Email Address
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="your-facebook-email@example.com"
                  required
                  className="w-full glass-input rounded-xl px-4 py-3 text-foreground placeholder:text-muted-foreground/50 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                />
              </div>
              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full py-3.5 rounded-xl bg-gradient-to-r from-red-500 to-red-600 text-white font-bold shadow-lg shadow-red-500/25 hover:shadow-red-500/40 transition-all duration-300 flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {isSubmitting ? (
                  <div className="h-4 w-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                ) : (
                  <>
                    <Trash2 className="h-4 w-4" />
                    Request Data Deletion
                  </>
                )}
              </button>
            </form>
          )}
        </motion.div>

        {/* ACCOUNT HOLDERS — self-service deletion (GDPR Art. 17) */}
        {isAuthenticated && (
          <motion.div
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.22 }}
            className="glass-card rounded-2xl p-6 mb-5 border border-red-300/40"
          >
            <div className="flex items-center gap-3 mb-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-red-600/10 text-red-700">
                <UserX className="h-5 w-5" />
              </div>
              <h3 className="font-bold text-foreground">Delete Your Account</h3>
            </div>
            {confirmingDelete ? (
              <div className="rounded-xl border border-red-300/40 bg-red-500/5 p-4">
                <p className="text-sm font-bold text-foreground flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-red-600" />
                  This permanently deletes everything. There is no undo.
                </p>
                <ul className="text-sm text-muted-foreground space-y-1 mt-2 ml-6 list-disc">
                  <li>Your sign-in is ended immediately on all devices</li>
                  <li>Every social connection and its access tokens are removed</li>
                  <li>All posts, leads, videos, analytics, and subscription data are erased</li>
                  <li>Your profile and account record are deleted for good</li>
                </ul>
                <div className="flex flex-col sm:flex-row gap-2 mt-4">
                  <button
                    type="button"
                    disabled={isDeletingAccount}
                    onClick={handleAccountDeletion}
                    className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-red-500 to-red-600 text-white text-sm font-bold shadow-lg shadow-red-500/25 hover:shadow-red-500/40 transition-all disabled:opacity-50 flex items-center justify-center gap-2"
                  >
                    {isDeletingAccount ? (
                      <div className="h-4 w-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    ) : (
                      <Trash2 className="h-4 w-4" />
                    )}
                    Yes, delete my account permanently
                  </button>
                  <button
                    type="button"
                    disabled={isDeletingAccount}
                    onClick={() => setConfirmingDelete(false)}
                    className="flex-1 py-2.5 rounded-xl border border-white/40 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
                  >
                    Keep my account
                  </button>
                </div>
              </div>
            ) : (
              <>
                <p className="text-sm text-muted-foreground mb-3">
                  You are signed in — you can delete your entire {APP_NAME} account
                  yourself, right now. No email, no waiting period, no support ticket.
                </p>
                <button
                  type="button"
                  onClick={() => setConfirmingDelete(true)}
                  className="w-full py-2.5 rounded-xl border border-red-400/50 text-sm font-bold text-red-700 hover:bg-red-500/10 transition-colors flex items-center justify-center gap-2"
                >
                  <UserX className="h-4 w-4" />
                  Delete my account and all my data
                </button>
              </>
            )}
          </motion.div>
        )}

        {/* Processing Time */}
        <motion.div
          initial={{ opacity: 0, y: 15 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.25 }}
          className="glass-card rounded-2xl p-5 mb-5 flex items-start gap-3 border border-amber-300/30"
        >
          <Clock className="w-5 h-5 text-amber-600 mt-0.5 shrink-0" />
          <div>
            <p className="text-sm font-bold text-foreground">Processing Time</p>
            <p className="text-sm text-muted-foreground mt-0.5">
              Data deletion requests are processed within{" "}
              <strong className="text-foreground">30 days</strong>. You will
              receive an email confirmation once your data has been deleted.
            </p>
          </div>
        </motion.div>

        {/* What Gets Deleted */}
        <motion.div
          initial={{ opacity: 0, y: 15 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.3 }}
          className="glass-card rounded-2xl p-6 mb-5"
        >
          <div className="flex items-center gap-3 mb-4">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-red-600/10 text-red-700">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <h3 className="font-bold text-foreground">What Gets Deleted</h3>
          </div>
          <p className="text-sm text-muted-foreground mb-3 ml-13">
            When you request data deletion, we will permanently remove:
          </p>
          <ul className="text-sm text-muted-foreground space-y-1.5 ml-13">
            <li className="flex items-start gap-2">
              <span className="text-red-500 mt-0.5">•</span>
              Your Facebook OAuth access token and page tokens
            </li>
            <li className="flex items-start gap-2">
              <span className="text-red-500 mt-0.5">•</span>
              All posts created through our platform
            </li>
            <li className="flex items-start gap-2">
              <span className="text-red-500 mt-0.5">•</span>
              Messenger conversation logs
            </li>
            <li className="flex items-start gap-2">
              <span className="text-red-500 mt-0.5">•</span>
              Lead data collected from Facebook comments
            </li>
            <li className="flex items-start gap-2">
              <span className="text-red-500 mt-0.5">•</span>
              Ad campaign data and analytics
            </li>
          </ul>
        </motion.div>

        {/* Contact */}
        <motion.div
          initial={{ opacity: 0, y: 15 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.35 }}
          className="text-center text-sm text-muted-foreground"
        >
          <p>
            For privacy inquiries, contact:{" "}
            <a
              href={`mailto:${CONTACT_EMAIL}`}
              className="text-emerald-600 underline hover:text-emerald-700 transition-colors"
            >
              {CONTACT_EMAIL}
            </a>
          </p>
          <p className="mt-1 text-xs text-muted-foreground/60">
            {APP_NAME} — Helping BF Suma distributors promote health products
          </p>
        </motion.div>
      </div>
    </div>
  );
}
