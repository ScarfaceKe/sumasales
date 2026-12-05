import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useAuth } from "@/hooks/use-auth";
import { useSessionGuard } from "@/hooks/use-session-guard";
import { useStaleAuthShed } from "@/lib/staleAuth";
import { Loader2, Lock } from "lucide-react";
import { type ReactNode } from "react";
import { Navigate, useLocation, useNavigate } from "react-router";

/**
 * Wraps a route that requires a signed-in user.
 *
 * Signed-out visitors used to be bounced straight to `/auth`, which left them
 * on a bare sign-in form with no idea which page they had asked for or why they
 * were moved. The block is now stated on the page they landed on, and sign-in
 * still returns them to it via `returnTo`. Pass `redirectImmediately` for a
 * route where the bounce really is the better experience.
 *
 * Stale-token recovery: tokens minted by a previous signing key poison the
 * auth handshake, which used to make this page spin forever. useStaleAuthShed
 * only fires after auth has stayed unresolved for a full stall window — so a
 * token that is merely still being verified (e.g. milliseconds after a guest
 * or password sign-in) is never mistaken for a stale one.
 */
export function RequireAuth({
  children,
  title = "Sign in to continue",
  description = "This page is only available to signed-in users.",
  redirectImmediately = false,
}: {
  children: ReactNode;
  /** Headline on the blocked screen. */
  title?: string;
  /** Says what the visitor gets by signing in. */
  description?: string;
  /** Skip the explanation and go straight to `/auth`. */
  redirectImmediately?: boolean;
}) {
  const { isLoading, isAuthLoading, isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  // SESSION POLICY: reactive revocation detector. The moment this device's
  // session is killed server-side (password change, admin revoke, cap
  // enforcement, expiry) the client signs out immediately instead of
  // lingering on a dead JWT for up to 15 minutes.
  useSessionGuard();

  // Stale-token shed keyed on the RAW auth handshake only. Keying it on the
  // combined isLoading (handshake + profile query) meant a profile fetch
  // slower than the 5s stall window on a flaky connection WIPED a valid
  // session and dumped the user to login (reel 2). Only a genuinely stuck
  // token handshake may now trigger the shed.
  useStaleAuthShed(
    isAuthLoading,
    "Stalled while verifying the session on a protected route",
  );

  if (isLoading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
      </main>
    );
  }

  if (!isAuthenticated) {
    const returnTo = `${location.pathname}${location.search}`;
    const signInHref = `/auth?mode=signin&returnTo=${encodeURIComponent(returnTo)}`;

    if (redirectImmediately) {
      return <Navigate to={signInHref} replace />;
    }

    return (
      <main className="flex min-h-screen items-center justify-center bg-background p-6">
        <Card className="w-full max-w-md">
          <CardHeader className="text-center">
            <div className="flex justify-center">
              <div className="mb-4 flex size-12 items-center justify-center rounded-full bg-muted">
                <Lock className="size-5 text-muted-foreground" />
              </div>
            </div>
            <CardTitle className="text-xl">{title}</CardTitle>
            <CardDescription>{description}</CardDescription>
          </CardHeader>
          <CardContent className="text-center text-sm text-muted-foreground">
            You'll come straight back to this page once you're signed in.
          </CardContent>
          <CardFooter className="flex flex-col gap-2">
            <Button className="w-full" onClick={() => navigate(signInHref)}>
              Sign in
            </Button>
            <Button
              variant="ghost"
              className="w-full"
              onClick={() => navigate("/")}
            >
              Back to home
            </Button>
          </CardFooter>
        </Card>
      </main>
    );
  }

  return children;
}
