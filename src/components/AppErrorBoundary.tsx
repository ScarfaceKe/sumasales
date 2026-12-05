import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RotateCcw, MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { describeError } from "@/lib/friendlyErrors";
import { reportErrorNow } from "@/lib/clientErrorReporter";
import { captureBoundaryError } from "@/lib/sentry";
import { whatsappSupportLink } from "@/components/GlobalWidgets";

/**
 * Root-level error boundary with a human face.
 *
 * This is the LAST line of defense — when a page-level failure escapes all
 * other guards. Instead of a stack trace it shows a friendly branded card:
 * what happened, a one-tap retry that remounts the app, and a WhatsApp
 * help button. Raw details stay in the console for debugging.
 */
export class AppErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null; attempt: number }
> {
  state = { error: null as Error | null, attempt: 0 };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[App] Uncaught render error:", error, info.componentStack);
    // Phone home (the "user said it just stopped working" reel): the raw
    // Error is handed to the reporter, which extracts details for the owner's
    // admin feed — this boundary itself stays stack-free on screen and in code.
    reportErrorNow({ error, componentStack: info.componentStack ?? undefined });
    captureBoundaryError(error, info.componentStack ?? undefined);
  }

  private retry = () => {
    // Remount the whole app subtree; clears every subscription and state.
    this.setState((s) => ({ error: null, attempt: s.attempt + 1 }));
  };

  render() {
    if (!this.state.error) return this.props.children;
    const friendly = describeError(this.state.error);

    return (
      <div className="min-h-screen flex items-center justify-center gradient-mesh p-6">
        <div className="glass-card rounded-2xl p-8 w-full max-w-md text-center">
          <div className="flex justify-center mb-4">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-500 to-orange-600 shadow-lg">
              <AlertTriangle className="h-7 w-7 text-white" />
            </div>
          </div>
          <h1 className="text-xl font-bold text-foreground">{friendly.title}</h1>
          <p className="mt-2 text-sm text-muted-foreground">{friendly.message}</p>
          <div className="mt-6 flex flex-col gap-3">
            <Button onClick={this.retry} className="gap-2">
              <RotateCcw className="h-4 w-4" />
              Try again
            </Button>
            <Button asChild variant="outline" className="gap-2">
              <a
                href={whatsappSupportLink("Hi! Something went wrong on the site and I need help.")}
                target="_blank"
                rel="noreferrer"
              >
                <MessageCircle className="h-4 w-4" />
                Contact support on WhatsApp
              </a>
            </Button>
          </div>
        </div>
      </div>
    );
  }
}
