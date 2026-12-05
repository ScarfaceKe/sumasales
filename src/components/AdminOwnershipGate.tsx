import { useState, useCallback } from "react";
import { useQuery, useMutation } from "convex/react";
import { Shield, KeyRound, AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import { describeError } from "@/lib/friendlyErrors";
import { api } from "../convex/_generated/api";
import { useAuth } from "@/hooks/use-auth";

/** Ownership status shape returned by adminAuth.getOwnershipStatus. */
export type OwnershipStatus = "owner" | "bound_other" | "unbound" | "unauthenticated" | undefined;

/**
 * Pure decision the gate renders from: recovery is required ONLY when an
 * owner exists AND it is somebody else. Every other state (owner, unbound,
 * unauthenticated, query still loading) is a pass-through — the panel's own
 * password gate remains the single authority for those.
 */
export function gateNeedsRecovery(status: OwnershipStatus, recovered: boolean): boolean {
  return status === "bound_other" && !recovered;
}

/**
 * ADMIN OWNERSHIP GATE — break-glass recovery for the one lockout the panel
 * cannot self-heal: the owner binding claimed by the wrong account.
 *
 * The panel is deliberately bound to exactly ONE account (adminOwner table).
 * When the owner tested with a user account, that test account claimed the
 * binding, and afterwards the REAL owner gets refused even with the correct
 * password — which reads exactly like "my password stopped working" (it did
 * not; the panel belongs to a different signed-in account now).
 *
 * This gate renders ONLY when the signed-in caller is not the bound owner
 * and an owner exists (status "bound_other"). It offers one action: enter the
 * admin password to rebind the panel to THIS account. The password is
 * verified server-side through the same throttle-gated check as login, so
 * this opens no path for anyone who cannot already prove the password.
 *
 * When ownership is fine ("owner"/"unbound"/"unauthenticated") this renders
 * children untouched — zero behavior change for every other state.
 */
export function AdminOwnershipGate({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const ownership = useQuery(api.adminAuth.getOwnershipStatus);
  const rebind = useMutation(api.adminAuth.rebindOwnership);
  const [password, setPassword] = useState("");
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const [unlocked, setUnlocked] = useState(false);

  const needsRecovery = gateNeedsRecovery(ownership?.status, unlocked);

  const userId = user?._id;
  const handleRecover = useCallback(async () => {
    if (!password || checking) return;
    setChecking(true);
    try {
      const result = await rebind({ password });
      if (result?.ok) {
        setUnlocked(true);
        setPassword("");
        // Seed the same per-account session key the Admin panel restores
        // from, so the owner walks straight into the unlocked panel instead
        // of typing the password a second time. The server-side binding now
        // belongs to this account, so its periodic re-validation passes.
        if (userId) {
          sessionStorage.setItem(`sumasales-admin-session:${userId}`, password);
        }
        toast.success("Admin panel recovered to this account.");
      } else {
        setError("Wrong password. Recovery denied.");
        setPassword("");
      }
    } catch (err) {
      const msg = describeError(err).message;
      setError(msg.includes("Too many") ? msg : "Recovery failed. Please try again.");
    } finally {
      setChecking(false);
    }
  }, [password, checking, rebind, userId]);

  if (!needsRecovery) return <>{children}</>;

  return (
    <div className="min-h-screen flex items-center justify-center gradient-mesh">
      <div className="glass-card rounded-2xl p-8 w-full max-w-sm">
        <div className="flex items-center justify-center gap-3 mb-6">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-600 to-teal-700 shadow-lg">
            <KeyRound className="h-6 w-6 text-white" />
          </div>
        </div>
        <h2 className="text-xl font-bold text-foreground text-center mb-2">
          Admin Panel Recovery
        </h2>
        <p className="text-sm text-muted-foreground text-center mb-6">
          This panel is currently bound to a different account. Enter the admin
          password to recover it to this account.
        </p>
        <input
          type="password"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            setError("");
          }}
          onKeyDown={(e) => e.key === "Enter" && handleRecover()}
          placeholder="Enter admin password"
          className="w-full glass-input rounded-xl px-4 py-3 text-foreground placeholder:text-muted-foreground/50 mb-3"
        />
        {error && <p className="text-xs text-red-600 mb-3 text-center">{error}</p>}
        <button
          onClick={handleRecover}
          disabled={checking}
          className="w-full py-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-700 text-white font-bold shadow-lg shadow-emerald-600/25 hover:shadow-xl transition-all disabled:opacity-60"
        >
          {checking ? "Recovering..." : "Recover Panel Ownership"}
        </button>
        <p className="mt-4 flex items-start gap-2 text-xs text-muted-foreground">
          <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0 text-amber-500" />
          <span>
            The panel belongs to one account at a time. Recovery moves it to the
            account you are signed in with — the previous binding is removed.
          </span>
        </p>
        <p className="mt-3 flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
          <Shield className="h-3.5 w-3.5" />
          Password verified server-side.
        </p>
      </div>
    </div>
  );
}
