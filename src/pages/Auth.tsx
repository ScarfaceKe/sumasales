import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/PasswordInput";
import { useAuth } from "@/hooks/use-auth";
import { clearConvexAuthTokens, useStaleAuthShed } from "@/lib/staleAuth";
import { describeAuthError } from "@/lib/friendlyErrors";
import {
  ArrowRight,
  Loader2,
  Mail,
  User,
  LogIn,
  Lock,
  ShieldCheck,
  KeyRound,
  ArrowLeft,
} from "lucide-react";
import { Suspense, useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useConvexConnectionState } from "convex/react";
import { GlassOtpInput } from "@/components/GlassOtpInput";
import { BrandMark } from "@/components/BrandMark";
import {
  clearAuthResume,
  loadAuthResume,
  saveAuthResume,
} from "@/lib/registrationResume";

interface AuthProps {
  redirectAfterAuth?: string;
}

/**
 * Validate a post-auth redirect target (the "open redirect" reel).
 *
 * Rules:
 *  - Must start with a single "/" (relative path only — never //evil.com,
 *    never https://evil.com, never "/\\evil.com" which browsers treat as
 *    protocol-relative).
 *  - No backslashes anywhere ("/\\" trick), no control characters, no
 *    whitespace (encoded or literal) that could smuggle a second URL.
 *  - No "//" at the start after the first slash and no "://" anywhere —
 *    a path may not contain an authority section.
 *  - No "javascript:"-style schemes (covered by the above, belt-and-braces).
 *  - Length capped at 512 — a redirect target is a path, not a payload.
 *
 * Returns the fallback for ANYTHING else: an attacker-crafted
 * ?returnTo=https://phishing.example that merely LOOKS like this domain
 * bounces to the dashboard instead of off-site.
 */
export function resolveRedirectAfterAuth(
  returnTo: string | null | undefined,
  fallback = "/dashboard",
): string {
  if (typeof returnTo !== "string" || returnTo.length === 0 || returnTo.length > 512) {
    return fallback;
  }
  if (!returnTo.startsWith("/") || returnTo.startsWith("//")) {
    return fallback;
  }
  if (returnTo.includes("\\") || returnTo.includes("://")) {
    return fallback;
  }
  // Control chars, whitespace and percent-encoded whitespace are all
  // rejected — a legit in-app path never needs them.
  let hasControlChar = false;
  for (let i = 0; i < returnTo.length; i++) {
    const code = returnTo.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      hasControlChar = true;
      break;
    }
  }
  if (hasControlChar) {
    return fallback;
  }
  if (/(^|[^?&])%(?:20|09|0a|0d)/i.test(returnTo)) {
    return fallback;
  }
  if (/\s/.test(returnTo)) {
    return fallback;
  }
  return returnTo;
}

type AuthStep = "signup" | "verify" | "signin" | "forgot" | "reset";

const CONVEX_URL = "https://calculating-caiman-257.convex.cloud";
// Convex Auth token storage helpers live in src/lib/staleAuth.ts and are
// shared with RequireAuth so every route recovers identically.

/** Raw reachability probes, run from the user's actual browser. */
async function probeHttpsReachability(): Promise<boolean> {
  try {
    await fetch(`${CONVEX_URL}/api/query`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        path: "users:checkUsernameAvailable",
        args: { username: "connection-probe" },
        format: "json",
      }),
    });
    return true; // Any HTTP response proves the server is reachable.
  } catch {
    return false;
  }
}

function probeWebSocket(): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const ws = new WebSocket(
        `${CONVEX_URL.replace("https://", "wss://")}/api/1.45.0/sync`,
      );
      const timer = setTimeout(() => {
        ws.close();
        resolve(false);
      }, 5000);
      ws.onopen = () => {
        clearTimeout(timer);
        ws.close();
        resolve(true);
      };
      ws.onerror = () => {
        clearTimeout(timer);
        resolve(false);
      };
    } catch {
      resolve(false);
    }
  });
}

/**
 * Detects transient network/connection errors (e.g. "Connection lost while
 * action was in flight"). These are NOT real failures — the request may have
 * succeeded server-side. The app should retry once, never dead-end the user.
 */
function isTransientConnectionError(err: unknown): boolean {
  const msg =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : "";
  return (
    msg.includes("Connection lost") ||
    msg.includes("connection lost") ||
    msg.includes("Connection closed") ||
    msg.includes("WebSocket") ||
    msg.includes("network") ||
    msg.includes("Network") ||
    msg.includes("Failed to fetch") ||
    msg.includes("timed out")
  );
}

/**
 * Rejects if the promise never settles within `ms`. Prevents the worst UX
 * failure mode: a spinner that spins forever because the response was lost.
 */
function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`));
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/**
 * Runs an auth action with a hard timeout, retrying once on transient
 * connection errors (drops OR hangs). Returns "ok" if a call completed,
 * or "failed" with the final error. ALWAYS settles — the UI can never
 * get stuck on a spinner.
 */
const AUTH_TIMEOUT_MS = 15_000;

async function withConnectionRetry(
  fn: () => Promise<unknown>,
): Promise<
  { outcome: "ok"; result: unknown } | { outcome: "failed"; error: unknown }
> {
  const attempt = () =>
    withTimeout(
      fn(),
      AUTH_TIMEOUT_MS,
      "The server did not respond",
    );

  try {
    const result = await attempt();
    return { outcome: "ok", result };
  } catch (err) {
    if (isTransientConnectionError(err)) {
      // Brief pause to let the Convex WebSocket reconnect, then retry once.
      await new Promise((r) => setTimeout(r, 1200));
      try {
        const result = await attempt();
        return { outcome: "ok", result };
      } catch (retryErr) {
        return { outcome: "failed", error: retryErr };
      }
    }
    return { outcome: "failed", error: err };
  }
}

/**
 * ONE ATTEMPT, NO AUTO-RETRY — for the password-reset confirmation.
 *
 * A reset code is SINGLE USE. `withConnectionRetry` retries after a timeout or
 * a dropped socket, but by then the first submission may already have changed
 * the password and consumed the code — so the retry sends a dead code and the
 * member gets "Invalid code" even though everything actually worked. Reset
 * confirmation therefore never re-sends a submission.
 */
async function withSingleAttempt(
  fn: () => Promise<unknown>,
): Promise<
  { outcome: "ok"; result: unknown } | { outcome: "failed"; error: unknown }
> {
  try {
    const result = await withTimeout(fn(), AUTH_TIMEOUT_MS, "The server did not respond");
    return { outcome: "ok", result };
  } catch (err) {
    return { outcome: "failed", error: err };
  }
}

/** True when the provider reports the account is unverified. */
function isUnverifiedAccountError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : "";
  return (
    msg.includes("email is not verified") ||
    msg.includes("Email not verified") ||
    msg.includes("email has not been verified")
  );
}

/**
 * Live indicator of the browser's WebSocket link to the Convex backend.
 * Makes connection problems visible instead of a mystery spinner.
 */
function ConnectionStatus() {
  const state = useConvexConnectionState();
  const [testing, setTesting] = useState(false);
  const [diagnosis, setDiagnosis] = useState<{
    https: boolean;
    ws: boolean;
  } | null>(null);

  const runDiagnostics = async () => {
    setTesting(true);
    const [https, ws] = await Promise.all([
      probeHttpsReachability(),
      probeWebSocket(),
    ]);
    setDiagnosis({ https, ws });
    setTesting(false);
  };

  const clearSavedSession = () => {
    clearConvexAuthTokens();
    window.location.reload();
  };

  if (state.isWebSocketConnected) {
    return (
      <div className="flex items-center justify-center gap-2 text-xs text-emerald-600">
        <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
        Connected to server
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-2 text-xs text-amber-600">
      <div className="flex items-center gap-2">
        <span className="h-2 w-2 rounded-full bg-amber-500 animate-pulse" />
        {state.hasEverConnected
          ? `Reconnecting to server... (attempt ${state.connectionRetries + 1})`
          : "Connecting to server..."}
      </div>
      {diagnosis ? (
        <div className="w-full max-w-sm rounded-md border border-amber-200 bg-amber-50 p-3 text-left text-[11px] leading-4 text-amber-900">
          {diagnosis.https && diagnosis.ws ? (
            <>
              <p>
                ✅ The server IS reachable from this browser — your connection
                is fine.
              </p>
              <p className="mt-1">
                A stale saved session is most likely blocking sign-in. Tap the
                button below to clear it and reload.
              </p>
              <button
                type="button"
                onClick={clearSavedSession}
                className="mt-2 w-full rounded-md bg-amber-600 px-3 py-1.5 font-medium text-white hover:bg-amber-700"
              >
                Clear saved session &amp; reload
              </button>
            </>
          ) : diagnosis.https ? (
            <>
              <p>
                ⚠️ This network is blocking secure WebSocket connections (HTTPS
                works, WebSockets don't).
              </p>
              <p className="mt-1">
                Switch networks (try mobile data) or turn off any
                VPN/ad-blocker, then reload.
              </p>
            </>
          ) : (
            <p>
              ❌ This browser cannot reach the server at all. Disable any
              VPN/ad-blocker/data-saver mode, or switch networks (try mobile
              data), then reload.
            </p>
          )}
        </div>
      ) : (
        <button
          type="button"
          onClick={runDiagnostics}
          disabled={testing}
          className="rounded-md border border-amber-300 px-2.5 py-1 font-medium text-amber-700 hover:bg-amber-50 disabled:opacity-60"
        >
          {testing ? "Testing connection..." : "Connection problems? Tap to test"}
        </button>
      )}
    </div>
  );
}

function Auth({ redirectAfterAuth }: AuthProps = {}) {
  const { isLoading: authLoading, isAuthLoading: authHandshakeLoading, isAuthenticated, signIn, signOut, user } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const requestedSignin = searchParams.get("mode") === "signin";
  const redirect = resolveRedirectAfterAuth(
    searchParams.get("returnTo"),
    redirectAfterAuth,
  );

  // THE RESUME RULE (owner's, mandatory): a person who takes a call or
  // switches apps mid-registration must come back to the SAME step with
  // their typed details still there — never a fresh form. The OS kills
  // backgrounded tabs, so progress lives in localStorage and is restored
  // once, at mount (the lazy initializer keeps the read pure — exactly one
  // per page load). Passwords are NEVER persisted.
  const [resume] = useState(() => loadAuthResume());

  const [step, setStep] = useState<AuthStep>(
    requestedSignin ? "signin" : (resume?.step ?? "signup"),
  );
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [rememberMe, setRememberMe] = useState(false);
  const loginPasswordRef = useRef<HTMLInputElement>(null);

  // While the verify→login transition runs (the post-verification sign-out),
  // isAuthenticated briefly flips true — the passive redirect below must
  // NOT fire during that window, or the user would be rushed to the
  // dashboard and never see the login step the owner asked for.
  const verifyToLoginRef = useRef(false);

  // Sign-up fields (name + email restored from an interrupted registration;
  // the password is typed again after a task-switch, for security)
  const [signupName, setSignupName] = useState(resume?.signupName ?? "");
  const [signupEmail, setSignupEmail] = useState(resume?.signupEmail ?? "");
  const [signupPassword, setSignupPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  // Premium access is granted by the OWNER from the admin panel, by entering
  // the email this account signed up with — there is no code to type here.
  // Sign-in fields (an interrupted pre-account registration resumes here,
  // and so does the "already registered → sign in" hand-off)
  const [loginEmail, setLoginEmail] = useState(resume?.loginEmail ?? "");
  const [loginPassword, setLoginPassword] = useState("");

  // Email-verification fields (the pending email survives a task-switch so
  // the person lands straight back on the code entry; typed digits never
  // persist — they are re-typed, and Resend can mint a fresh code)
  const [verifyCode, setVerifyCode] = useState("");
  const [verifyingEmail, setVerifyingEmail] = useState(resume?.verifyingEmail ?? "");

  // Resume mirror: every step transition keeps the registration resume
  // record current, so a browser kill at ANY moment restores the same step
  // with the same details. Passwords and typed OTP digits are never stored.
  useEffect(() => {
    if (authLoading || isAuthenticated) return; // session active → snap below clears it
    if (step === "forgot" || step === "reset") {
      // Password recovery is short and email-bound; nothing to resume.
      clearAuthResume();
      return;
    }
    if (
      step === "signup" &&
      !signupName &&
      !signupEmail &&
      !loginEmail
    ) {
      // A pristine signup form is not worth remembering — clear residue so
      // a fresh visitor always sees a fresh (empty) form.
      clearAuthResume();
      return;
    }
    saveAuthResume({
      step,
      signupName,
      signupEmail,
      verifyingEmail,
      loginEmail,
    });
  }, [
    authLoading,
    isAuthenticated,
    step,
    signupName,
    signupEmail,
    verifyingEmail,
    loginEmail,
  ]);

  // Forgot / reset password fields
  const [resetEmail, setResetEmail] = useState("");
  const [resetCode, setResetCode] = useState("");
  const [resetNewPassword, setResetNewPassword] = useState("");

  useEffect(() => {
    if (!authLoading && isAuthenticated) {
      // Verify→login transition in progress: hold the redirect.
      if (verifyToLoginRef.current) return;
      // The registration is done — the resume record served its purpose.
      clearAuthResume();
      // After sign-up we always want the validated returnTo (or the
      // dashboard fallback), never a login screen. Profile setup (username,
      // WhatsApp, social connections) is guided from the destination page.
      navigate(redirect);
    }
  }, [authLoading, isAuthenticated, navigate, redirect]);

  // Guest-shed: an anonymous (guest) session must never absorb a signup or
  // a login — Convex Auth would link the new credentials into the guest
  // identity, silently swapping who is signed in (the bug the owner saw in
  // the admin panel). Called right before any credentials-based sign-in so
  // the plain "Continue as Guest" button is never disturbed.

  // Focus management: the glassy OTP input self-focuses via autoFocus; the
  // sign-in step still focuses its password field when a notice appears.
  useEffect(() => {
    if (step === "signin" && notice) {
      loginPasswordRef.current?.focus();
    }
  }, [step, notice]);

  // Stale-token recovery: tokens minted by a previous signing key poison the
  // session-resume handshake (endless reconnect loop). A signed-out visitor
  // on /auth cannot be legitimately using stored tokens, so shed them once
  // and reload. KEYED ON THE RAW AUTH HANDSHAKE (not the profile query — a
  // slow currentUser fetch must never read as "stale tokens"). The shed
  // fires only after the handshake itself has fully RESOLVED signed-out for
  // a full stall window, so it can never race a sign-in that is mid-flight.
  // The sessionStorage guard inside makes this one-shot per tab.
  useStaleAuthShed(
    !authHandshakeLoading && !isAuthenticated,
    "Signed-out visitor on /auth has stored tokens",
  );

  const setStepClean = (next: AuthStep) => {
    setStep(next);
    setError(null);
    setNotice(null);
  };

  /**
   * Ends any active guest (anonymous) session before credentials flows.
   * No-op when signed out or signed in as a real account.
   */
  const shedGuestSession = async () => {
    if (user?.isAnonymous) {
      try {
        await signOut();
      } catch {
        // Even if the server call fails, drop local tokens so the new
        // identity cannot inherit the guest session.
        clearConvexAuthTokens();
      }
    }
  };

  // ── Sign Up: email + password + confirm password ──
  const handleSignupSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsLoading(true);
    setError(null);

    if (signupPassword !== confirmPassword) {
      setError("Passwords don't match. Please try again.");
      setIsLoading(false);
      return;
    }

    if (signupPassword.length < 6) {
      setError("Password must be at least 6 characters.");
      setIsLoading(false);
      return;
    }

    // A guest session must never absorb the new account — end it first so
    // the signup mints a fresh, real identity.
    await shedGuestSession();

    const result = await withConnectionRetry(() =>
      signIn("password", {
        email: signupEmail,
        name: signupName,
        password: signupPassword,
        flow: "signUp",
      }),
    );
    if (result.outcome === "failed") {
      const err = result.error;
      console.error("Signup error:", err);
      const errMsg = err instanceof Error ? err.message : "";
      if (
        errMsg.includes("already exists") ||
        errMsg.includes("Already has an account")
      ) {
        // Already registered: no dead-end. Greet them warmly and hand them
        // straight to sign-in with their email pre-filled — they only need
        // to type the password they registered with.
        setLoginEmail(signupEmail);
        setLoginPassword("");
        setNotice(
          `Welcome back! ${signupEmail} is already registered — just enter your password below to sign in.`,
        );
        setStepClean("signin");
        setNotice(
          `Welcome back! ${signupEmail} is already registered — just enter your password below to sign in.`,
        );
        setIsLoading(false);
        return;
      } else if (isTransientConnectionError(err)) {
        setError(
          "Connection problem while creating your account. Please check your internet and try again — if it says the email is already registered, just sign in instead; your account is safe.",
        );
      } else {
        // BUSINESS RULE: no raw errors on the signup door either.
        setError(describeAuthError(err));
      }
      setIsLoading(false);
      return;
    }
    // Account created. Email verification is active, so no session was
    // issued yet — the 6-digit code has been emailed. Move to the verify
    // step (keep the password in state so "Resend code" can re-link).
    setVerifyingEmail(signupEmail);
    setVerifyCode("");
    setNotice(
      `We sent a 6-digit code to ${signupEmail}. Enter it below to verify your email and activate your account.`,
    );
    setStep("verify");
    setIsLoading(false);
  };

  // ── Email Verification: confirm the 6-digit code ──
  const handleVerifySubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsLoading(true);
    setError(null);
    setNotice(null);

    const result = await withConnectionRetry(() =>
      signIn("password", {
        email: verifyingEmail,
        code: verifyCode.trim(),
        flow: "email-verification",
      }),
    );
    if (result.outcome === "failed") {
      const err = result.error;
      console.error("Verification error:", err);
      const errMsg = err instanceof Error ? err.message : "";
      if (
        errMsg.includes("Invalid code") ||
        errMsg.includes("invalid code") ||
        errMsg.includes("Invalid account id") ||
        errMsg.includes("expired")
      ) {
        setError(
          "That code doesn't look right or it has expired. Double-check the 6 digits from the email, or tap Resend code below.",
        );
      } else if (isTransientConnectionError(err)) {
        setError(
          "Connection dropped while verifying. Please try again — your code stays valid for 30 minutes.",
        );
      } else {
        // BUSINESS RULE: never show codes, request IDs or framework noise —
        // describeAuthError always returns a calm, human sentence.
        setError(describeAuthError(err));
      }
      setIsLoading(false);
      return;
    }
    // Owner's rule: after a successful signup the user goes to LOG IN —
    // login is the only door into the system for a registered account.
    verifyToLoginRef.current = true;
    // The verification token is intentionally discarded (sign-out), so
    //    the very next screen asks for email + password like every other
    //    returning user. The profile then reflects a real, recognized member
    //    in real time. The 7-day trial does NOT start on that login: it starts
    //    only after products are chosen and a social account is connected
    //    (owner's rule), which the copy below says plainly.
    try {
      await signOut();
    } catch {
      clearConvexAuthTokens();
    }
    setLoginEmail(verifyingEmail);
    setLoginPassword("");
    // setStepClean clears error+notice, so the welcome notice goes AFTER it.
    setStepClean("signin");
    setNotice(
      `Email verified — welcome to Sumasales! Sign in with your password, choose your products and connect Facebook or Instagram: your 7-day free trial starts automatically once those are done.`,
    );
    setIsLoading(false);
  };

  // Resend a fresh code: re-submit the sign-up with the same email and
  // password. With email linking active, a matching password links into the
  // existing (unverified) account and triggers a new email. The user still
  // has their password in state from the previous step.
  const handleResendCode = async () => {
    if (!signupPassword) {
      setError(
        "For security, please go back and enter your details again to receive a fresh code.",
      );
      return;
    }
    setIsLoading(true);
    setError(null);
    const result = await withConnectionRetry(() =>
      signIn("password", {
        email: verifyingEmail,
        name: signupName,
        password: signupPassword,
        flow: "signUp",
      }),
    );
    if (result.outcome === "failed") {
      const err = result.error;
      const errMsg = err instanceof Error ? err.message : "";
      if (
        errMsg.includes("already exists") ||
        errMsg.includes("Already has an account")
      ) {
        // Account already verified+linked — they can just sign in.
        setError(
          "This account is already fully verified — try signing in below instead.",
        );
      } else if (isTransientConnectionError(err)) {
        setError(
          "Connection dropped while sending a new code. Please try again in a moment.",
        );
      } else {
        setError(
          "We couldn't send a new code right now. Please wait a minute and try again, or sign in below.",
        );
      }
    } else {
      // A fresh code makes the old one worthless — clear the stale digits so
      // the user isn't stuck backspacing six glass cells, and re-arm any
      // error state from the previous attempt.
      setVerifyCode("");
      setError(null);
      setNotice(
        `A fresh code is on its way to ${verifyingEmail}. It can take up to a minute to arrive — check your spam folder too.`,
      );
    }
    setIsLoading(false);
  };

  // ── Sign In: email + password ──
  const handleLoginSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsLoading(true);
    setError(null);
    setNotice(null);
    verifyToLoginRef.current = false; // a real login may redirect again

    // Logging in replaces any guest session with the real account.
    await shedGuestSession();

    // Sign in with optional 30-day session when "remember me" is checked
     
    const result = await withConnectionRetry(() =>
      rememberMe
        ? signIn("password", {
            email: loginEmail,
            password: loginPassword,
            flow: "signIn",
            maxAge: 60 * 60 * 24 * 30, // 30 days
          })
        : signIn("password", {
            email: loginEmail,
            password: loginPassword,
            flow: "signIn",
          }),
    );
    if (result.outcome === "failed") {
      const err = result.error;
      console.error("Login error:", err);
      const errMsg = err instanceof Error ? err.message : "";

      if (isUnverifiedAccountError(err)) {
        // Unverified account: offer verification right here, no dead-end.
        setVerifyingEmail(loginEmail);
        setVerifyCode("");
        setNotice(
          `Your email ${loginEmail} isn't verified yet. Enter the code we emailed you below — or tap Resend code.`,
        );
        setStepClean("verify");
        setNotice(
          `Your email ${loginEmail} isn't verified yet. Enter the code we emailed you below — or tap Resend code.`,
        );
        setIsLoading(false);
        return;
      }
      if (
        errMsg.includes("No account found for this email") ||
        errMsg.includes("not found") ||
        errMsg.includes("No user found")
      ) {
        setError("We couldn't find an account with that email. Please create one above.");
      } else if (
        errMsg.includes("Invalid password") ||
        errMsg.includes("Incorrect password") ||
        errMsg.includes("Invalid credentials")
      ) {
        setError("That password isn't correct. Please try again.");
      } else if (errMsg.includes("already exists")) {
        setError(
          "An account with this email already exists. Please use the sign-in form above.",
        );
      } else if (isTransientConnectionError(err)) {
        setError(
          "Connection dropped while signing you in. Please try again — your account is safe.",
        );
      } else {
        // BUSINESS RULE: the login screen must never surface codes, request
        // IDs or "Server Error" — translate to plain language, always.
        setError(describeAuthError(err));
      }
      setIsLoading(false);
      return;
    }
    // Convex Auth has signed the user in; the validated returnTo (or the
    // dashboard fallback) renders behind RequireAuth.
    navigate(redirect);
  };

  // ── Forgot Password step 1: request a reset code ──
  //
  // THE ONLY-ONE-CODE RULE: the auth layer keeps ONE code per account, so a
  // second request replaces the first. That is the trap that made a correct
  // looking code fail: members tap "send code" twice, the first email arrives
  // first, and the code from it is already dead. The copy now says so, and the
  // reset step can request a fresh code without leaving the screen.
  const requestResetCode = async (email: string) => {
    const address = email.trim();
    setIsLoading(true);
    setError(null);
    setNotice(null);

    if (!address.includes("@")) {
      setError("Enter the email you signed up with (for example name@gmail.com).");
      setIsLoading(false);
      return;
    }

    const result = await withConnectionRetry(() =>
      signIn("password", {
        email: address,
        flow: "reset",
      }),
    );
    if (result.outcome === "failed") {
      const err = result.error;
      console.error("Password reset request error:", err);
      const errMsg = err instanceof Error ? err.message : "";
      if (isTransientConnectionError(err)) {
        setError(
          "Connection dropped while sending the reset code. Please check your internet and try again.",
        );
      } else if (errMsg.includes("not enabled")) {
        setError(
          "Password reset isn't available right now. Please contact support on WhatsApp from the site footer.",
        );
      } else {
        setError(
          "We couldn't send a reset code right now. Please try again in a moment.",
        );
      }
      setIsLoading(false);
      return;
    }
    // Reset code sent. (If the email isn't registered we deliberately show
    // the same success — never reveal which emails have accounts.)
    setNotice(
      `If ${address} has an account, a 6-digit reset code is on its way. It expires in 30 minutes — check your spam folder too. Only the code from this NEWEST email works.`,
    );
    setResetCode("");
    setResetEmail(address);
    setStep("reset");
    setIsLoading(false);
  };

  const handleForgotSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await requestResetCode(resetEmail);
  };

  // ── Forgot Password step 2: verify code + set new password ──
  const handleResetSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsLoading(true);
    setError(null);
    setNotice(null);

    if (resetNewPassword.length < 6) {
      setError("New password must be at least 6 characters.");
      setIsLoading(false);
      return;
    }

    // ONE submission, no retry: the code is single-use, so a retried
    // submission after a lost response can only return "Invalid code" even
    // when the password was already saved.
    const result = await withSingleAttempt(() =>
      signIn("password", {
        email: resetEmail.trim(),
        code: resetCode.trim(),
        newPassword: resetNewPassword,
        flow: "reset-verification",
      }),
    );
    if (result.outcome === "failed") {
      const err = result.error;
      console.error("Password reset confirm error:", err);
      const errMsg = err instanceof Error ? err.message : "";

      // Whatever went wrong, the digits in the cells are now worthless: a
      // wrong code stays wrong, and a right one is already spent. Clearing
      // them stops the next tap from re-sending the same doomed submission
      // (which is how a member burns the per-account attempt limit).
      setResetCode("");

      if (/too many|rate limit|throttl/i.test(errMsg)) {
        setError(
          "Too many tries on this account in the last minute. Wait a couple of minutes, then tap “Send a fresh code” below and use the digits from that newest email.",
        );
      } else if (
        isTransientConnectionError(err) ||
        /did not respond|timed out/i.test(errMsg)
      ) {
        // The reset may have gone through before the connection dropped.
        setError(
          "We lost the connection just as we saved your new password. Try signing in with the new password first — if it doesn't work, send a fresh code below and set it again.",
        );
      } else if (
        /invalid code|expired|Invalid account id|could not verify|verification code/i.test(
          errMsg,
        )
      ) {
        setError(
          "That code doesn't match the newest email we sent. Only the most recent reset email works — tap “Send a fresh code” below and enter the digits from THAT email (check spam too). Still stuck? Message us on WhatsApp and we'll reset it from the admin panel.",
        );
      } else {
        setError(describeAuthError(err));
      }
      setIsLoading(false);
      return;
    }
    // Password changed and signed in — go to the validated destination.
    navigate(redirect);
  };

  // ── Guest Login ──
  const handleGuestLogin = async () => {
    setIsLoading(true);
    setError(null);
    // The verify→login transition holds the isAuthenticated redirect via
    // verifyToLoginRef; landing on the guest door here must RELEASE that
    // hold, otherwise signing in as guest after the transition would flip
    // isAuthenticated with the hold still set and the app would sit on /auth
    // forever. (Owner's rule: after signup comes LOG IN — but choosing the
    // guest door from that screen is a deliberate, different path.)
    verifyToLoginRef.current = false;
    const result = await withConnectionRetry(() => signIn("anonymous"));
    if (result.outcome === "failed") {
      const err = result.error;
      console.error("Guest login error:", err);
      if (isTransientConnectionError(err)) {
        setError("Connection dropped. Please try again in a moment.");
      } else {
        // THE SCREENSHOT BUG: this used to print the raw error —
        // "[CONVEX A(auth:signIn)] [Request ID: …] Server Error Called by
        // client" — on the guest door. Users must only ever see human
        // language; describeAuthError guarantees it.
        setError(describeAuthError(err));
      }
      setIsLoading(false);
      return;
    }
    navigate(redirect);
  };

  const handleBackToSignIn = () => {
    setStepClean("signin");
  };

  const handleBackToSignup = () => {
    verifyToLoginRef.current = false;
    setStepClean("signup");
  };

  const stepTitle =
    step === "verify" ? "Verify your email" :
    step === "forgot" ? "Forgot your password?" :
    step === "reset" ? "Choose a new password" :
    step === "signin" ? "Sign in to your account" : "Create your account";

  const stepSubtitle =
    step === "verify"
      ? `Enter the 6-digit code we emailed to ${verifyingEmail || "you"}. It expires in 30 minutes.`
      : step === "forgot"
        ? "Enter your account email and we'll send you a 6-digit reset code."
        : step === "reset"
          ? `Enter the code from the NEWEST email we sent to ${resetEmail} and your new password. Older reset emails stop working.`
          : step === "signin"
            ? "Sign in with the email and password you used when creating your account"
            : "Create your distributor account with email and password";

  return (
    <div className="min-h-screen gradient-mesh flex flex-col">
      {/* Nav */}
      <div className="px-4 sm:px-6 lg:px-8 py-4">
        <div className="mx-auto max-w-7xl">
          <div className="glass-strong rounded-2xl px-6 py-3 flex items-center justify-between">
            <div
              className="flex items-center gap-2 sm:gap-3 cursor-pointer min-w-0"
              onClick={() => navigate("/")}
            >
              <BrandMark size="md" />
              <span className="text-base sm:text-lg font-bold tracking-tight text-foreground truncate">
                Sumasales <span className="text-gradient font-semibold">AI Assistant</span>
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Auth Content */}
      <div className="flex-1 flex items-center justify-center px-4">
        <div className="w-full max-w-md">
          <div className="glass-strong rounded-3xl p-8 sm:p-10">
            {/* Logo + step heading */}
            <div className="text-center mb-6">
              <div className="flex justify-center mb-4">
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 shadow-xl shadow-emerald-500/25">
                  {step === "verify" && <ShieldCheck className="h-7 w-7 text-white" />}
                  {(step === "forgot" || step === "reset") && <KeyRound className="h-7 w-7 text-white" />}
                  {step === "signin" && <LogIn className="h-7 w-7 text-white" />}
                  {step === "signup" && <Lock className="h-7 w-7 text-white" />}
                </div>
              </div>
              <h1 className="text-2xl font-bold text-foreground">{stepTitle}</h1>
              <p className="mt-2 text-sm text-muted-foreground">{stepSubtitle}</p>
              <div className="mt-3">
                <ConnectionStatus />
              </div>
            </div>

            {/* ── Sign Up Step: email + password, first time ── */}
            {step === "signup" && (
              <form onSubmit={handleSignupSubmit} className="space-y-4">
                <div className="relative">
                  <User
                    className="absolute left-3.5 top-3 h-4 w-4 text-muted-foreground"
                  />
                  <Input
                    type="text"
                    placeholder="Your full name"
                    autoComplete="name"
                    className="glass-input pl-10 h-12 rounded-xl border-white/50"
                    disabled={isLoading}
                    required
                    value={signupName}
                    onChange={(e) => setSignupName(e.target.value)}
                  />
                </div>

                <div className="relative">
                  <Mail
                    className="absolute left-3.5 top-3 h-4 w-4 text-muted-foreground"
                  />
                  <Input
                    type="email"
                    placeholder="Enter your email address"
                    autoComplete="email"
                    className="glass-input pl-10 h-12 rounded-xl border-white/50"
                    disabled={isLoading}
                    required
                    value={signupEmail}
                    onChange={(e) => setSignupEmail(e.target.value)}
                  />
                </div>

                <PasswordInput
                  leadingIcon={Lock}
                  name="password"
                  placeholder="Create a password (min 6 characters)"
                  autoComplete="new-password"
                  className="glass-input h-12 rounded-xl border-white/50"
                  disabled={isLoading}
                  required
                  minLength={6}
                  value={signupPassword}
                  onChange={(e) => setSignupPassword(e.target.value)}
                />

                <PasswordInput
                  leadingIcon={Lock}
                  name="confirmPassword"
                  placeholder="Confirm your password"
                  autoComplete="new-password"
                  className="glass-input h-12 rounded-xl border-white/50"
                  disabled={isLoading}
                  required
                  minLength={6}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                />

                {error && (
                  <p className="text-sm text-red-500 bg-red-50 rounded-xl px-4 py-2">
                    {error}
                  </p>
                )}

                <Button
                  type="submit"
                  className="w-full h-12 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white font-semibold shadow-lg shadow-emerald-500/25 hover:shadow-emerald-500/40 transition-all duration-300 hover:scale-[1.01]"
                  disabled={isLoading}
                >
                  {isLoading ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : (
                    <>
                      Create Account
                      <ArrowRight className="ml-2 h-4 w-4" />
                    </>
                  )}
                </Button>

                <div className="relative my-6">
                  <div className="absolute inset-0 flex items-center">
                    <span className="w-full border-t border-white/30" />
                  </div>
                  <div className="relative flex justify-center text-xs uppercase">
                    <span className="glass-card px-3 text-muted-foreground rounded-full">
                      Or
                    </span>
                  </div>
                </div>

                <Button
                  type="button"
                  variant="outline"
                  className="w-full h-12 rounded-xl glass-card border-white/40 text-foreground font-medium hover:bg-white/60 transition-all duration-300 active:scale-[0.98]"
                  onClick={handleGuestLogin}
                  disabled={isLoading}
                >
                  {isLoading ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Connecting as guest...
                    </>
                  ) : (
                    <>
                      <User className="mr-2 h-4 w-4" />
                      Continue as Guest
                    </>
                  )}
                </Button>

                <p className="text-sm text-center text-muted-foreground mt-4">
                  Already have an account? Sign in below with your email and password.
                </p>

                <Button
                  type="button"
                  variant="ghost"
                  className="w-full justify-center text-muted-foreground hover:text-foreground"
                  onClick={handleBackToSignIn}
                  disabled={isLoading}
                >
                  I already have an account — sign me in instead
                </Button>
              </form>
            )}

            {/* ── Email Verification Step: 6-digit code ── */}
            {step === "verify" && (
              <form onSubmit={handleVerifySubmit} className="space-y-4">
                <GlassOtpInput
                  value={verifyCode}
                  onChange={(v) => {
                    // Clear-on-edit: the shake/red state is a per-attempt
                    // signal, so a RETYPED code re-arms the error animation.
                    if (error) setError(null);
                    setVerifyCode(v);
                  }}
                  disabled={isLoading}
                  error={!!error}
                  autoFocus
                />

                {notice && (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
                    <p className="text-sm font-medium text-emerald-700">{notice}</p>
                  </div>
                )}

                {error && (
                  <p className="text-sm text-red-500 bg-red-50 rounded-xl px-4 py-2">
                    {error}
                  </p>
                )}

                <Button
                  type="submit"
                  className="w-full h-12 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white font-semibold shadow-lg shadow-emerald-500/25 hover:shadow-emerald-500/40 transition-all duration-300 hover:scale-[1.01]"
                  disabled={isLoading || verifyCode.length !== 6}
                >
                  {isLoading ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : (
                    <>
                      <ShieldCheck className="mr-2 h-4 w-4" />
                      Verify &amp; Continue
                    </>
                  )}
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  className="w-full rounded-xl glass-card border-white/40 text-foreground font-medium hover:bg-white/60"
                  onClick={handleResendCode}
                  disabled={isLoading}
                >
                  {isLoading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    "Resend code"
                  )}
                </Button>

                <Button
                  type="button"
                  variant="ghost"
                  className="w-full justify-center text-muted-foreground hover:text-foreground"
                  onClick={handleBackToSignup}
                  disabled={isLoading}
                >
                  <ArrowLeft className="mr-2 h-4 w-4" />
                  Wrong email? Start over
                </Button>
              </form>
            )}

            {/* ── Sign In Step: email + password, returning users ── */}
            {step === "signin" && (
              <form onSubmit={handleLoginSubmit} className="space-y-4">
                <div className="relative">
                  <Mail
                    className="absolute left-3.5 top-3 h-4 w-4 text-muted-foreground"
                  />
                  <Input
                    type="email"
                    placeholder="Enter your email address"
                    autoComplete="username email"
                    className="glass-input pl-10 h-12 rounded-xl border-white/50"
                    disabled={isLoading}
                    required
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                  />
                </div>

                <PasswordInput
                  ref={loginPasswordRef}
                  leadingIcon={Lock}
                  placeholder="Enter your password"
                  autoComplete="current-password"
                  className="glass-input h-12 rounded-xl border-white/50"
                  disabled={isLoading}
                  required
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                />

                {notice && (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
                    <p className="text-sm font-medium text-emerald-700">{notice}</p>
                  </div>
                )}

                {/* Remember me: keep me signed in for 30 days */}
                <label className="flex items-center gap-3 cursor-pointer select-none">
                  <Checkbox
                    id="remember-me"
                    className="h-4 w-4 rounded border-white/40 data-[state=checked]:bg-emerald-600 data-[state=checked]:border-emerald-600"
                    checked={rememberMe}
                    onCheckedChange={(checked) => setRememberMe(Boolean(checked))}
                  />
                  <span className="text-sm text-muted-foreground">
                    Remember me for 30 days
                  </span>
                </label>

                {error && (
                  <p className="text-sm text-red-500 bg-red-50 rounded-xl px-4 py-2">
                    {error}
                  </p>
                )}

                <Button
                  type="submit"
                  className="w-full h-12 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white font-semibold shadow-lg shadow-emerald-500/25 hover:shadow-emerald-500/40 transition-all duration-300 hover:scale-[1.01]"
                  disabled={isLoading}
                >
                  {isLoading ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : (
                    <>
                      Sign In
                      <ArrowRight className="ml-2 h-4 w-4" />
                    </>
                  )}
                </Button>

                <button
                  type="button"
                  onClick={() => {
                    setResetEmail(loginEmail);
                    setStepClean("forgot");
                  }}
                  className="w-full text-sm text-center text-emerald-600 font-medium hover:text-emerald-700 hover:underline transition-colors"
                  disabled={isLoading}
                >
                  Forgot password?
                </button>

                <p className="text-sm text-center text-muted-foreground mt-4">
                  Don't have an account? Use the Create Account form above.
                </p>

                <Button
                  type="button"
                  variant="ghost"
                  className="w-full justify-center text-muted-foreground hover:text-foreground"
                  onClick={handleBackToSignup}
                  disabled={isLoading}
                >
                  No account yet — create one instead
                </Button>
              </form>
            )}

            {/* ── Forgot Password Step 1: request reset code ── */}
            {step === "forgot" && (
              <form onSubmit={handleForgotSubmit} className="space-y-4">
                <div className="relative">
                  <Mail className="absolute left-3.5 top-3 h-4 w-4 text-muted-foreground" />
                  <Input
                    type="email"
                    placeholder="Enter your account email"
                    autoComplete="email"
                    className="glass-input pl-10 h-12 rounded-xl border-white/50"
                    disabled={isLoading}
                    required
                    value={resetEmail}
                    onChange={(e) => setResetEmail(e.target.value)}
                  />
                </div>

                {error && (
                  <p className="text-sm text-red-500 bg-red-50 rounded-xl px-4 py-2">
                    {error}
                  </p>
                )}

                <Button
                  type="submit"
                  className="w-full h-12 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white font-semibold shadow-lg shadow-emerald-500/25 hover:shadow-emerald-500/40 transition-all duration-300 hover:scale-[1.01]"
                  disabled={isLoading}
                >
                  {isLoading ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : (
                    <>
                      Send reset code
                      <ArrowRight className="ml-2 h-4 w-4" />
                    </>
                  )}
                </Button>

                <Button
                  type="button"
                  variant="ghost"
                  className="w-full justify-center text-muted-foreground hover:text-foreground"
                  onClick={handleBackToSignIn}
                  disabled={isLoading}
                >
                  <ArrowLeft className="mr-2 h-4 w-4" />
                  Back to sign in
                </Button>
              </form>
            )}

            {/* ── Forgot Password Step 2: code + new password ── */}
            {step === "reset" && (
              <form onSubmit={handleResetSubmit} className="space-y-4">
                {notice && (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
                    <p className="text-sm font-medium text-emerald-700">{notice}</p>
                  </div>
                )}

                <GlassOtpInput
                  value={resetCode}
                  onChange={(v) => {
                    if (error) setError(null);
                    setResetCode(v);
                  }}
                  disabled={isLoading}
                  error={!!error}
                  ariaLabel="Password reset code"
                />
                <p className="text-center text-[11px] text-muted-foreground">
                  Only the newest reset email works — requesting another code cancels the old one.
                </p>

                <PasswordInput
                  leadingIcon={Lock}
                  name="newPassword"
                  placeholder="Your new password (min 6 characters)"
                  autoComplete="new-password"
                  className="glass-input h-12 rounded-xl border-white/50"
                  disabled={isLoading}
                  required
                  minLength={6}
                  value={resetNewPassword}
                  onChange={(e) => setResetNewPassword(e.target.value)}
                />

                {error && (
                  <p className="text-sm text-red-500 bg-red-50 rounded-xl px-4 py-2">
                    {error}
                  </p>
                )}

                <Button
                  type="submit"
                  className="w-full h-12 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white font-semibold shadow-lg shadow-emerald-500/25 hover:shadow-emerald-500/40 transition-all duration-300 hover:scale-[1.01]"
                  disabled={isLoading || resetCode.length !== 6}
                >
                  {isLoading ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : (
                    <>
                      <KeyRound className="mr-2 h-4 w-4" />
                      Set new password &amp; sign in
                    </>
                  )}
                </Button>

                <Button
                  type="button"
                  variant="ghost"
                  className="w-full justify-center text-muted-foreground hover:text-foreground"
                  onClick={() => void requestResetCode(resetEmail)}
                  disabled={isLoading}
                >
                  <Mail className="mr-2 h-4 w-4" />
                  Didn't get it? Send a fresh code
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  className="w-full justify-center text-muted-foreground hover:text-foreground"
                  onClick={() => setStepClean("forgot")}
                  disabled={isLoading}
                >
                  <ArrowLeft className="mr-2 h-4 w-4" />
                  Use a different email
                </Button>
              </form>
            )}

          </div>

          <p className="text-center text-xs text-muted-foreground mt-6">
            Secured by{" "}
            <a
              href="https://freebuff.com"
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:text-emerald-600 transition-colors"
            >
              freebuff.com
            </a>
          </p>
        </div>
      </div>
    </div>
  );
}

export default function AuthPage(props: AuthProps) {
  return (
    <Suspense>
      <Auth {...props} />
    </Suspense>
  );
}
