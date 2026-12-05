import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Loader2, MessageCircle, ArrowLeft, ExternalLink } from "lucide-react";

/**
 * `/wa/:handle` — ONE DISTRIBUTOR'S STABLE WHATSAPP LINK.
 *
 * `/r/<postId>` is per post (it feeds that post's click count). A profile bio,
 * a business card, a QR code or a TikTok caption needs a single address that
 * never changes, so this resolves the handle to the same chat with the
 * distributor's own number — the link that makes TikTok's bio tappable.
 *
 * `wa.me` opens whichever WhatsApp the visitor has (the normal app or
 * WhatsApp Business); the buttons below cover a browser that blocks the
 * automatic hop. An unknown handle says so honestly instead of dropping the
 * visitor into a chat with a stranger.
 */
export default function WaRedirect() {
  const { handle } = useParams<{ handle: string }>();
  const destination = useQuery(
    api.postMetrics.whatsappDestination,
    handle ? { handle } : "skip",
  );
  const [redirected, setRedirected] = useState(false);

  const url = destination?.url ?? null;
  const webUrl = destination?.webUrl ?? null;

  useEffect(() => {
    if (!url || redirected) return;
    setRedirected(true);
    window.location.replace(url);
  }, [url, redirected]);

  const unknown = destination !== undefined && destination?.url === null;

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="w-full max-w-md rounded-3xl border border-border bg-card px-6 py-10 text-center">
        {unknown ? (
          <>
            <MessageCircle className="mx-auto h-8 w-8 text-muted-foreground" />
            <h1 className="mt-5 text-xl font-bold tracking-tight text-foreground">
              This WhatsApp link isn't active
            </h1>
            <p className="mt-2 text-sm text-muted-foreground">
              We couldn't find a distributor with that link. Check the handle and
              try again.
            </p>
            <Link
              to="/shop"
              className="mt-6 inline-flex items-center gap-2 rounded-full border border-border px-5 py-2.5 text-sm font-semibold text-foreground transition-colors hover:bg-muted"
            >
              <ArrowLeft className="h-4 w-4" /> Go to the shop
            </Link>
          </>
        ) : (
          <>
            <Loader2 className="mx-auto h-8 w-8 animate-spin text-primary" />
            <h1 className="mt-5 text-xl font-bold tracking-tight text-foreground">
              Opening WhatsApp…
            </h1>
            <p className="mt-2 text-sm text-muted-foreground">
              Taking you to the seller's chat.
            </p>
            {url ? (
              <div className="mt-6 flex flex-col gap-2">
                <a
                  href={url}
                  className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90"
                >
                  <MessageCircle className="h-4 w-4" /> Open in WhatsApp
                </a>
                {webUrl ? (
                  <a
                    href={webUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-full border border-border px-5 py-2.5 text-sm font-semibold text-foreground transition-colors hover:bg-muted"
                  >
                    <ExternalLink className="h-4 w-4" /> Use WhatsApp Web
                  </a>
                ) : null}
              </div>
            ) : null}
          </>
        )}
      </div>
    </main>
  );
}
