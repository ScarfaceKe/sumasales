import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { useMutation } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { Loader2, MessageCircle, ArrowLeft, ExternalLink } from "lucide-react";
import { isAutomatedVisitor } from "../lib/visitorPolicy";

/**
 * `/r/:postId` — THE WHATSAPP CLICK REDIRECT.
 *
 * A published caption carries this URL instead of a bare wa.me link so the post
 * knows it was tapped. The page resolves the distributor's real WhatsApp chat
 * (their number, resolved server-side) and shows one clear button.
 *
 * THE COUNT IS A DELIBERATE TAP, NOT A PAGE LOAD. Link previews, crawlers and
 * a refresh used to run this page and bump the counter with no customer behind
 * them. Now resolving the destination writes nothing; only pressing "Open
 * WhatsApp" sends an explicit `count: true`. An automated visitor can still
 * open the chat but is never counted.
 *
 * A TAP IS STILL NOT A MESSAGE. WhatsApp tells us nothing after the handoff;
 * the customer counts only when they press send in their own WhatsApp. The
 * dashboard and reports say that in plain language.
 *
 * BOTH WHATSAPP APPS: the destination is `wa.me/<digits>`, which opens
 * whichever WhatsApp is installed — the normal app or WhatsApp Business — and
 * asks on desktop. When a browser blocks the direct app open (in-app webviews
 * do this), WhatsApp Web is one tap away.
 *
 * FAILURE IS SAFE: an unknown/stale link, a missing number or a dropped
 * connection shows an honest "this link isn't active" message with a way back
 * to the shop — it never bounces somebody into a chat with a stranger.
 */
type Phase = "loading" | "ready" | "opening" | "expired";

type Chat = {
  url: string | null;
  webUrl: string | null;
};

export default function ClickRedirect() {
  const { postId } = useParams<{ postId: string }>();
  const recordClick = useMutation(api.postMetrics.recordWhatsAppClick);
  const [phase, setPhase] = useState<Phase>("loading");
  const [chat, setChat] = useState<Chat>({ url: null, webUrl: null });
  const automated = useRef(false);
  const counted = useRef(false);
  const opening = useRef(false);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      if (!postId) {
        if (!cancelled) setPhase("expired");
        return;
      }

      automated.current = isAutomatedVisitor(navigator.userAgent, {
        webdriver: navigator.webdriver === true,
      });

      // The destination is cached per tab so a reload cannot ask the server
      // again. `counted` survives the return from WhatsApp: one tab, one
      // counted tap.
      const cacheKey = `wa-click-v2:${postId}`;
      try {
        const cached = sessionStorage.getItem(cacheKey);
        if (cached) {
          const saved = JSON.parse(cached) as Chat & { counted?: boolean };
          if (saved.url) {
            counted.current = saved.counted === true;
            setChat({ url: saved.url, webUrl: saved.webUrl ?? null });
            setPhase("ready");
            return;
          }
        }
      } catch {
        // Private mode / malformed cache: resolve normally.
      }

      try {
        // Resolve only. No counter moves until the visitor taps the button.
        const res = await recordClick({
          postId: postId as Id<"posts">,
          count: false,
        });
        if (cancelled) return;
        if (res.url) {
          setChat({ url: res.url, webUrl: res.webUrl ?? null });
          try {
            sessionStorage.setItem(
              cacheKey,
              JSON.stringify({
                url: res.url,
                webUrl: res.webUrl ?? null,
                counted: false,
              }),
            );
          } catch {
            // Non-fatal — the button still works.
          }
          setPhase("ready");
          return;
        }
      } catch {
        // Malformed / stale post id — fall through to the honest message.
      }
      if (!cancelled) setPhase("expired");
    })();

    return () => {
      cancelled = true;
    };
  }, [postId, recordClick]);

  /**
   * The only place a click can be counted. This runs from a real button tap,
   * not from mounting the page.
   */
  const openChat = async (destination?: string | null) => {
    // A state-only guard is not enough for a rapid double-tap: both handlers
    // can close over the same "ready" phase before React re-renders. The ref
    // makes the whole hand-off single-flight, so one tap can never count twice.
    if (opening.current) return;
    if (!postId) {
      setPhase("expired");
      return;
    }

    let target = destination ?? chat.url;
    if (!target) {
      setPhase("expired");
      return;
    }

    // The fallback button must stay on web.whatsapp.com even though the
    // mutation also returns the app URL. Keep the customer's chosen surface.
    const wantsWeb = !!chat.webUrl && destination === chat.webUrl;
    opening.current = true;
    setPhase("opening");

    try {
      if (!counted.current) {
        try {
          const res = await recordClick({
            postId: postId as Id<"posts">,
            count: !automated.current,
          });
          if (wantsWeb) {
            if (res.webUrl) target = res.webUrl;
          } else if (res.url) {
            target = res.url;
          }
          if (res.counted) {
            counted.current = true;
            try {
              sessionStorage.setItem(
                `wa-click-v2:${postId}`,
                JSON.stringify({
                  url: target,
                  webUrl: res.webUrl ?? chat.webUrl,
                  counted: true,
                }),
              );
            } catch {
              // The count already happened; cache failure must not block the chat.
            }
          }
        } catch {
          // A failed count must never block the customer from reaching the chat.
        }
      }
    } finally {
      opening.current = false;
    }

    // `href` (not `replace`) keeps this page in history: if WhatsApp is not
    // installed, the customer can come back and choose WhatsApp Web.
    window.location.href = target;
    window.setTimeout(() => setPhase("ready"), 1500);
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="w-full max-w-md rounded-3xl border border-border bg-card px-6 py-10 text-center">
        {phase === "loading" ? (
          <>
            <Loader2 className="mx-auto h-8 w-8 animate-spin text-primary" />
            <h1 className="mt-5 text-xl font-bold tracking-tight text-foreground">
              Preparing your chat…
            </h1>
            <p className="mt-2 text-sm text-muted-foreground">
              Finding the seller's WhatsApp.
            </p>
          </>
        ) : phase === "ready" || phase === "opening" ? (
          <>
            <MessageCircle className="mx-auto h-8 w-8 text-primary" />
            <h1 className="mt-5 text-xl font-bold tracking-tight text-foreground">
              Chat on WhatsApp
            </h1>
            <p className="mt-2 text-sm text-muted-foreground">
              Tap below to open the seller's chat. Your message is already
              written — just press send.
            </p>
            <div className="mt-6 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => void openChat(chat.url)}
                disabled={phase === "opening" || !chat.url}
                className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-wait disabled:opacity-70"
              >
                {phase === "opening" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <MessageCircle className="h-4 w-4" />
                )}
                {phase === "opening" ? "Opening WhatsApp…" : "Open WhatsApp"}
              </button>
              {chat.webUrl ? (
                <button
                  type="button"
                  onClick={() => void openChat(chat.webUrl)}
                  disabled={phase === "opening"}
                  className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-full border border-border px-5 py-2.5 text-sm font-semibold text-foreground transition-colors hover:bg-muted disabled:cursor-wait disabled:opacity-70"
                >
                  <ExternalLink className="h-4 w-4" /> Use WhatsApp Web
                </button>
              ) : null}
            </div>
          </>
        ) : (
          <>
            <MessageCircle className="mx-auto h-8 w-8 text-muted-foreground" />
            <h1 className="mt-5 text-xl font-bold tracking-tight text-foreground">
              This link isn't active any more
            </h1>
            <p className="mt-2 text-sm text-muted-foreground">
              The post this link came from is no longer live. Browse the shop to
              find the product again.
            </p>
            <Link
              to="/shop"
              className="mt-6 inline-flex items-center gap-2 rounded-full border border-border px-5 py-2.5 text-sm font-semibold text-foreground transition-colors hover:bg-muted"
            >
              <ArrowLeft className="h-4 w-4" /> Go to the shop
            </Link>
          </>
        )}
      </div>
    </main>
  );
}
