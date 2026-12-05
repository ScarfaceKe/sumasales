import { api } from "@/convex/_generated/api";
import { useAuthActions } from "@convex-dev/auth/react";
import { useConvexAuth, useQuery } from "convex/react";

export function useAuth() {
  const { isLoading: isAuthLoading, isAuthenticated } = useConvexAuth();
  const user = useQuery(api.users.currentUser);
  const { signIn, signOut } = useAuthActions();

  // Derive isLoading directly from the dependencies instead of managing separate state
  const isLoading = isAuthLoading || user === undefined;

  return {
    isLoading,
    // RAW token handshake state only — EXCLUDES the currentUser query.
    // The stale-token shed must key on this: the profile query can hang
    // >5s on a slow network without the tokens being stale, and keying
    // the shed on the combined flag wiped VALID sessions (reel 2: "users
    // get dumped to login").
    isAuthLoading,
    isAuthenticated,
    user,
    signIn,
    signOut,
  };
}
