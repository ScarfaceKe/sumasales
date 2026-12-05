import { useEffect, useRef, useState } from "react";
import { useQuery } from "convex/react";
import type { FunctionReference, FunctionArgs, FunctionReturnType } from "convex/server";
import { describeError, type FriendlyError } from "@/lib/friendlyErrors";

/**
 * Resilient Convex query subscription.
 *
 * A plain `useQuery` throws at render time when the backing function throws
 * (or the server errors / connection drops) — which blanks the whole page.
 * `useStableQuery` instead:
 *
 *   1. Keeps returning the LAST GOOD data while the subscription retries,
 *      so the page keeps working with cached content.
 *   2. Reports the failure via `error` (a friendly description) plus
 *      `stale: true` so the UI can show a small "showing saved data" note
 *      instead of a crash.
 *   3. Clears automatically when the subscription recovers.
 *
 * Usage:
 *   const products = useStableQuery(api.products.list);
 *   if (products === undefined) -> loading (same as useQuery)
 *   if stale/error -> render a subtle banner, keep rendering data.
 */
export function useStableQuery<Query extends FunctionReference<"query">>(
  query: Query,
  ...args: FunctionArgs<Query> extends Record<string, never>
    ? [args?: FunctionArgs<Query> | "skip"]
    : [args: FunctionArgs<Query> | "skip"]
): {
  data: FunctionReturnType<Query> | undefined;
  isLoading: boolean;
  stale: boolean;
  error: FriendlyError | null;
} {
  // React state so error/stale flips re-render the component.
  const [error, setError] = useState<FriendlyError | null>(null);
  const lastGood = useRef<FunctionReturnType<Query> | undefined>(undefined);

  let raw: FunctionReturnType<Query> | undefined;
  let threw = false;
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    raw = useQuery<Query>(query, ...args);
  } catch (err) {
    // Convex re-throws the server error at render; convert it to state.
    threw = true;
    setError((prev) => {
      const next = describeError(err);
      return prev?.title === next.title && prev?.message === next.message ? prev : next;
    });
  }

  if (!threw && raw !== undefined) {
    lastGood.current = raw;
  }

  const failed = threw || (error !== null && raw === undefined);

  // When data flows again, clear the error state.
  useEffect(() => {
    if (!threw && raw !== undefined && error !== null) {
      setError(null);
    }
  }, [raw, threw, error]);

  return {
    data: raw !== undefined ? raw : lastGood.current,
    isLoading: raw === undefined && lastGood.current === undefined && !failed,
    stale: failed && lastGood.current !== undefined,
    error: failed ? (error ?? describeError(new Error("Server Error"))) : null,
  };
}
