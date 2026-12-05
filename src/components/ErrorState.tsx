import { WifiOff, ServerCrash, FileWarning, RotateCcw, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { describeError, type FriendlyError } from "@/lib/friendlyErrors";

/**
 * Friendly fallback card for sections that failed to load and have no
 * cached data to fall back on. Never shows stack traces or raw error text.
 */
export function ErrorState({
  error,
  onRetry,
  title,
  className = "",
  compact = false,
}: {
  error: unknown;
  onRetry?: () => void;
  title?: string;
  className?: string;
  compact?: boolean;
}) {
  const friendly: FriendlyError =
    error instanceof Error || typeof error === "string"
      ? describeError(error)
      : (error as FriendlyError) ?? describeError(new Error("Server Error"));

  const isAuth = friendly.title === "Please sign in again";
  const Icon = isAuth ? ShieldAlert : friendly.title.includes("offline") ? WifiOff : friendly.title.includes("file") ? FileWarning : ServerCrash;

  return (
    <div
      role="alert"
      className={`glass-card rounded-2xl border border-amber-500/20 bg-amber-500/5 text-center ${
        compact ? "p-5" : "p-8"
      } ${className}`}
    >
      <div className="flex justify-center mb-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 shadow-lg">
          <Icon className="h-5 w-5 text-white" />
        </div>
      </div>
      <h3 className={`font-bold text-foreground ${compact ? "text-sm" : "text-base"}`}>
        {title ?? friendly.title}
      </h3>
      <p className={`mt-1.5 text-muted-foreground ${compact ? "text-xs" : "text-sm"} max-w-md mx-auto`}>
        {friendly.message}
      </p>
      {onRetry && friendly.transient && (
        <Button onClick={onRetry} size="sm" variant="outline" className="mt-4 gap-2">
          <RotateCcw className="h-3.5 w-3.5" />
          Try again
        </Button>
      )}
    </div>
  );
}

/**
 * Small inline note shown when content IS rendering but from cached data
 * (the subscription that refreshes it is currently failing).
 */
export function StaleDataNote({ className = "" }: { className?: string }) {
  return (
    <div
      className={`flex items-center gap-2 rounded-lg border border-amber-500/20 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-700 dark:text-amber-400 ${className}`}
    >
      <WifiOff className="h-3.5 w-3.5 shrink-0" />
      <span>Showing saved content — will refresh automatically when the connection returns.</span>
    </div>
  );
}
