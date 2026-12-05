import { AlertTriangle, RotateCcw } from "lucide-react";
import { Component, type ReactNode } from "react";
import { reportErrorNow } from "@/lib/clientErrorReporter";
import { captureBoundaryError } from "@/lib/sentry";
import { friendlyMessage } from "@/lib/friendlyErrors";

/**
 * Route-level guard for /admin.
 *
 * The Admin page has its own inner boundary, but Convex query errors thrown
 * during render can only be caught by a boundary ABOVE the component that
 * subscribed (e.g. the panel-shell session check). Without this wrapper such
 * an error bubbled past the inner boundary and blanked the whole page with
 * the root "Preview runtime error" screen.
 *
 * "Try again" remounts the entire admin tree via a key change, which tears
 * down every Convex subscription and starts fresh — the reliable way to
 * recover from a transient server error or a mid-deploy version skew.
 */
type Props = { children: ReactNode };
type State = { error: Error | null; attempt: number };

export class AdminRouteErrorBoundary extends Component<Props, State> {
  state: State = { error: null, attempt: 0 };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error("[Admin] Route-level error caught:", error?.message);
    reportErrorNow({
      message: error?.message || "Admin route crash",
      stack: error?.stack,
    });
    if (error) captureBoundaryError(error);
  }

  private retry = () => {
    // Bump the key so React unmounts and remounts the whole subtree,
    // re-running every query subscription from scratch.
    this.setState((s) => ({ error: null, attempt: s.attempt + 1 }));
  };

  render() {
    const { error, attempt } = this.state;
    if (error) {
      return (
        <div className="min-h-screen flex items-center justify-center gradient-mesh p-6">
          <div className="glass-card rounded-2xl p-8 w-full max-w-md text-center">
            <div className="flex items-center justify-center gap-3 mb-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 shadow-lg">
                <AlertTriangle className="h-6 w-6 text-white" />
              </div>
            </div>
            <h2 className="text-lg font-bold text-foreground mb-2">
              Admin Panel hit a snag
            </h2>
            <p className="text-xs text-muted-foreground mb-4">
              A background data request failed. This is usually temporary —
              try again. If it keeps happening, the site may be mid-update;
              wait a moment and retry.
            </p>
            <p className="text-[10px] text-muted-foreground/70 mb-5 break-words text-left bg-black/5 rounded-lg p-2 font-mono max-h-24 overflow-auto">
              {friendlyMessage(error)}
            </p>
            <button
              onClick={this.retry}
              className="w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-700 text-white font-bold shadow-lg hover:shadow-xl transition-all"
            >
              <RotateCcw className="h-4 w-4" />
              Try Again
            </button>
            <p className="text-[10px] text-muted-foreground mt-3">
              Attempt {attempt + 1} · your admin session is kept
            </p>
          </div>
        </div>
      );
    }
    return <div key={attempt}>{this.props.children}</div>;
  }
}
