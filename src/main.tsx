import { Toaster } from "@/components/ui/sonner";
import { RequireAuth } from "@/components/RequireAuth";
import { AdminRouteErrorBoundary } from "@/components/AdminRouteErrorBoundary";
import { AppErrorBoundary } from "@/components/AppErrorBoundary";
import { OfflineBanner } from "@/components/OfflineBanner";
import { KeyboardShortcuts } from "@/components/KeyboardShortcuts";
import { installGlobalErrorHandlers } from "@/lib/globalErrorHandlers";
import { installClientErrorReporter } from "@/lib/clientErrorReporter";
import { initSentry } from "@/lib/sentry";
import { api } from "./convex/_generated/api";
import {
  BackToTop,
  CookieBanner,
  FloatingWhatsAppSupport,
  ScrollProgressBar,
  ThemeToggle,
} from "@/components/GlobalWidgets";
import { VlyToolbar } from "../vly-toolbar-readonly.tsx";
import { ConvexAuthProvider } from "@convex-dev/auth/react";
import { ConvexReactClient } from "convex/react";
import React, { StrictMode, useEffect, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes, useLocation, useNavigate } from "react-router";
import "./index.css";
import { lazyImport } from "@/lib/lazyImport";
import { isStorefrontPath } from "@/lib/storeRoutes";

// Lazy load route components for better code splitting. lazyImport wraps each
// dynamic import with a retry ladder: transient chunk-fetch failures (proxy
// hiccups, dev-server restarts, deploy swaps) retry, then one stale-bundle
// reload is attempted — only genuine breakage reaches the error boundary.
const Landing = lazy(() => lazyImport(() => import("./pages/Landing.tsx"))());
const AuthPage = lazy(() => lazyImport(() => import("./pages/Auth.tsx"))());
const Dashboard = lazy(() => lazyImport(() => import("./pages/Dashboard.tsx"))());
const ProfileSetup = lazy(() => lazyImport(() => import("./pages/ProfileSetup.tsx"))());
const ProductSelection = lazy(() => lazyImport(() => import("./pages/ProductSelection.tsx"))());
const ProductDetail = lazy(() => lazyImport(() => import("./pages/ProductDetail.tsx"))());
const Shop = lazy(() => lazyImport(() => import("./pages/Shop.tsx"))());
const ShopDirectory = lazy(() => lazyImport(() => import("./pages/ShopDirectory.tsx"))());
const Admin = lazy(() => lazyImport(() => import("./pages/Admin.tsx"))());
const SocialConnections = lazy(() => lazyImport(() => import("./components/SocialConnectionsPage.tsx").then(m => ({ default: m.SocialConnectionsPage })))());
const NotFound = lazy(() => lazyImport(() => import("./pages/NotFound.tsx"))());
// WhatsApp click redirect: captions carry /r/<postId>, which records the click
// and forwards the visitor to the distributor's real chat.
const ClickRedirect = lazy(() => lazyImport(() => import("./pages/ClickRedirect.tsx"))());
const WaRedirect = lazy(() => lazyImport(() => import("./pages/WaRedirect.tsx"))());
const OAuthCallback = lazy(() => lazyImport(() => import("./pages/OAuthCallback.tsx"))());
const DataDeletion = lazy(() => lazyImport(() => import("./pages/DataDeletion.tsx"))());
const AccessibilityStatement = lazy(() => lazyImport(() => import("./pages/AccessibilityStatement.tsx"))());
const PrivacyPolicy = lazy(() => lazyImport(() => import("./pages/PrivacyPolicy.tsx"))());
const TermsOfService = lazy(() => lazyImport(() => import("./pages/TermsOfService.tsx"))());
const Chamber = lazy(() => lazyImport(() => import("./pages/Chamber.tsx"))());
const MiniStore = lazy(() => lazyImport(() => import("./pages/MiniStore.tsx"))());
const GrowthCampaign = lazy(() => lazyImport(() => import("./pages/GrowthCampaign.tsx"))());
// Store-only post-order hand-off page. It must be declared before the
// /store/:slug storefront route so "contact-success" is never treated as a
// distributor's store slug.
const StoreContactSuccess = lazy(() => lazyImport(() => import("./pages/StoreContactSuccess.tsx"))());
const RateSumasales = lazy(() => lazyImport(() => import("./pages/RateSumasales.tsx"))());

// Warm the most-visited route in parallel with the entry bundle — the
// landing page module starts downloading now instead of after boot.
void lazyImport(() => import("./pages/Landing.tsx"))();

/** Silent error boundary — if VlyToolbar crashes it renders nothing instead of
 *  crashing the whole app (e.g. hook errors in WebContainer environment). */
class ToolbarErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(err: Error) {
    console.warn("[VlyToolbar] Caught error, toolbar disabled:", err.message);
  }
  render() {
    return this.state.hasError ? null : this.props.children;
  }
}

// The old raw-stack root boundary was replaced by AppErrorBoundary
// (components/AppErrorBoundary.tsx): users see a friendly branded card with
// retry + WhatsApp support instead of a stack trace. Raw details are logged
// to the console for debugging.

/**
 * App-wide chrome: scroll progress bar (top), floating WhatsApp support,
 * back-to-top, cookie banner, and a theme toggle. Rendered once here so
 * every page inherits them without duplicating markup.
 *
 * ROUTE-AWARE:
 * - Signed-in app surfaces (/dashboard, /chamber) hide the floating pair so
 *   they never cover the Product Recommender's SEND button.
 * - Storefront surfaces (/store/:slug, /:username, /store/contact-success)
 *   hide the PLATFORM support/tag-theme chrome. The store renders its own
 *   seller-specific floating WhatsApp chat from the premium member's resolved
 *   number, plus its own powder-blue scroll progress line. This is what stops
 *   a shopper from being sent to the platform admin instead of the seller.
 * - Every other public marketing page keeps the existing chrome unchanged.
 */
function AppChrome() {
  const location = useLocation();
  const inAppSurface =
    location.pathname.startsWith("/dashboard") ||
    location.pathname.startsWith("/chamber");
  const onStorefront = isStorefrontPath(location.pathname);
  // Auth is a conversion surface, not a marketing page: the fixed consent
  // card covered the "already have an account" switch on phones.
  const onAuth =
    location.pathname === "/auth" || location.pathname.startsWith("/auth/");
  const showFloatingChrome = !inAppSurface && !onStorefront;

  return (
    <>
      {!onStorefront && <ScrollProgressBar />}
      <OfflineBanner />
      {showFloatingChrome && (
        <div className="fixed bottom-[88px] right-5 z-40">
          <ThemeToggle />
        </div>
      )}
      {showFloatingChrome && <FloatingWhatsAppSupport />}
      <BackToTop />
      {!onAuth && <CookieBanner />}
    </>
  );
}

const convex = new ConvexReactClient("https://calculating-caiman-257.convex.cloud");

// Crash observability, two layers (the "watch what happened on their screen"
// reel): Sentry session replay + the first-party adminAlerts pipeline.
// Sentry no-ops completely until VITE_SENTRY_DSN is configured.
initSentry();

// First-party reporting: browser errors + unhandled rejections land
// in the owner's adminAlerts feed. Installed before render so even early
// module failures are captured.
installClientErrorReporter(convex, api);

function SocialConnectionsWrapper() {
  const navigate = useNavigate();
  return <SocialConnections onComplete={() => navigate("/dashboard")} />;
}



function RouteSyncer() {
  const location = useLocation();
  useEffect(() => {
    window.parent.postMessage(
      { type: "iframe-route-change", path: location.pathname },
      "*",
    );
  }, [location.pathname]);

  useEffect(() => {
    function handleMessage(event: MessageEvent) {
      if (event.data?.type === "navigate") {
        if (event.data.direction === "back") window.history.back();
        if (event.data.direction === "forward") window.history.forward();
      }
    }
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, []);

  return null;
}


// Safety net for errors React can't render (event handlers, timers,
// un-awaited promises): they surface as one calm toast instead of silence.
installGlobalErrorHandlers();// Instant-paint boot shell (inline in index.html) runs the ONE loading
// animation: the SS→SUMASALES choreography, ending on the assembled chrome
// wordmark. There is no other loader anywhere (Suspense fallback is `null`).
// Removal waits for BOTH conditions — the choreography's full arc has
// finished (BOOT_MIN_SHOW_MS: finale letters land ~4.74s + a hold) AND
// React's first real paint — then fades via #boot-shell.done. The hard
// ceiling only guards against a hung render trapping the user.
const BOOT_MIN_SHOW_MS = 6100; // full 5s arc (finale lands ~4.74s) + hold
const BOOT_MAX_SHOW_MS = 9500; // absolute ceiling — never trap the user

let bootShellRemoved = false;
function removeBootShell() {
  if (bootShellRemoved) return;
  bootShellRemoved = true;
  try {
    const shell = document.getElementById("boot-shell");
    if (shell) {
      // CSS drives the fade (see #boot-shell.done in index.html); this
      // timeout then deletes it from the DOM.
      shell.classList.add("done");
      // SYSTEMATIC HANDOFF: the same instant the curtain starts lifting,
      // the page beneath begins its crossfade in — the landing page can
      // never appear mid-choreography (see body.boot-done in index.html).
      document.body.classList.add("boot-done");
      window.setTimeout(() => shell.remove(), 450);
    }
  } catch {
    // ignore — the shell is inert and harmless if it can't be removed
  }
}

// Two clocks must BOTH elapse before the splash dissolves:
//   1. The choreography's full ~5s arc (plus a hold on the final wordmark).
//      Counted from a timestamp captured at module evaluation — BEFORE any
//      awaiting — so slow module loading can never shorten the arc.
//   2. React's first commit (double-rAF guarantees one painted frame).
// Whichever finishes later triggers the fade; the other is a no-op.
const bootStart = Date.now();
let arcElapsed = false;
let reactPainted = false;
let removalArmed = false;
function maybeRemoveBootShell() {
  if (!arcElapsed || !reactPainted) return;
  if (removalArmed) return;
  removalArmed = true;
  // Arm on the NEXT frame so the fade starts from a settled, painted frame.
  requestAnimationFrame(removeBootShell);
}

const arcRemaining = Math.max(0, BOOT_MIN_SHOW_MS - (Date.now() - bootStart));
window.setTimeout(() => {
  arcElapsed = true;
  maybeRemoveBootShell();
}, arcRemaining);

// Double RAF = one guaranteed frame after React's first commit.
requestAnimationFrame(() =>
  requestAnimationFrame(() => {
    reactPainted = true;
    maybeRemoveBootShell();
  }),
);
// Hard ceiling: even if paint detection misfires, never trap the user.
window.setTimeout(removeBootShell, BOOT_MAX_SHOW_MS);

const root = createRoot(document.getElementById("root")!);
root.render(
  <StrictMode>
    <AppErrorBoundary>
      <ToolbarErrorBoundary>
        <VlyToolbar />
      </ToolbarErrorBoundary>
      <ConvexAuthProvider client={convex}>
        <BrowserRouter>
          <RouteSyncer />
          <AppChrome />
          <KeyboardShortcuts />
          {/* NO route-level loader — the boot splash is the only loading
              animation in the app. A lazily-loading route keeps the current
              screen (or the splash, on first load) until it's ready. */}
          <Suspense fallback={null}>
            <div id="main-content">
            <Routes>
              <Route path="/" element={<Landing />} />
              <Route path="/shop" element={<Shop />} />
              <Route path="/shops" element={<ShopDirectory />} />
              <Route path="/product/:id" element={<ProductDetail />} />
              <Route
                path="/auth"
                element={<AuthPage redirectAfterAuth="/dashboard" />}
              />
              <Route
                path="/select-products"
                element={
                  <RequireAuth>
                    <ProductSelection />
                  </RequireAuth>
                }
              />
              <Route
                path="/connect-social"
                element={
                  <RequireAuth>
                    <SocialConnectionsWrapper />
                  </RequireAuth>
                }
              />
              <Route
                path="/dashboard"
                element={
                  <RequireAuth>
                    <Dashboard />
                  </RequireAuth>
                }
              />
              <Route
                path="/setup-profile"
                element={
                  <RequireAuth>
                    <ProfileSetup />
                  </RequireAuth>
                }
              />
              {/* PASSWORD-ONLY ACCESS (owner's rule): the admin panel is
                  NOT behind sign-in auth. The single admin password —
                  verified server-side with a global strike-bucket lockout —
                  is the only key. */}
              <Route
                path="/admin"
                element={
                  <AdminRouteErrorBoundary>
                    <Admin />
                  </AdminRouteErrorBoundary>
                }
              />
              <Route path="/auth/callback" element={<OAuthCallback />} />
              <Route path="/auth/facebook/callback" element={<OAuthCallback />} />
              <Route path="/auth/tiktok/callback" element={<OAuthCallback />} />
              <Route
                path="/chamber"
                element={
                  <RequireAuth>
                    <Chamber />
                  </RequireAuth>
                }
              />
              <Route path="/store/contact-success" element={<StoreContactSuccess />} />
              <Route path="/store/:slug" element={<MiniStore />} />
              {/* Campaign offer pages are public only after approval. Must be
                  declared before the /:username store catch-all. */}
              <Route path="/g/:code" element={<GrowthCampaign />} />
              {/* MUST precede the /:username store catch-all. */}
              <Route path="/r/:postId" element={<ClickRedirect />} />
              <Route path="/wa/:handle" element={<WaRedirect />} />
              <Route path="/:username" element={<MiniStore />} />
              <Route path="/data-deletion" element={<DataDeletion />} />
              <Route path="/accessibility" element={<AccessibilityStatement />} />
              <Route path="/rate" element={<RateSumasales />} />
              <Route path="/privacy" element={<PrivacyPolicy />} />
              <Route path="/terms" element={<TermsOfService />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
            </div>
          </Suspense>
        </BrowserRouter>
        <Toaster />
      </ConvexAuthProvider>
    </AppErrorBoundary>
  </StrictMode>,
);


