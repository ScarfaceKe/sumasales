import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { Keyboard, X } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";

/**
 * Site-wide keyboard control (owner mandate):
 *
 *  - "g" then a key navigates (Gmail-style chord): gh home, gs shop,
 *    gd dashboard, gc chamber, ga admin, gp products, go socials
 *  - "?" opens this help panel (Esc closes it)
 *  - Tab / Shift+Tab work everywhere (visible focus rings via CSS)
 *  - "/" focuses the first search-like input on the page
 *
 * Typing guard: chords never fire while a text field, contenteditable, or
 * dialog is focused — so "g d" in a comment box is just typing.
 *
 * The pure chord-resolution logic lives in keyboardPolicy.ts, pinned by tests.
 */

type ChordResolution =
  | { action: "navigate"; path: string; requiresAuth: boolean; label: string }
  | { action: "none" };

export const SHORTCUTS: {
  key: string;
  label: string;
  path: string;
  requiresAuth: boolean;
}[] = [
  { key: "h", label: "Home", path: "/", requiresAuth: false },
  { key: "s", label: "Shop", path: "/shop", requiresAuth: false },
  { key: "p", label: "Products", path: "/shop", requiresAuth: false },
  { key: "d", label: "Dashboard", path: "/dashboard", requiresAuth: true },
  { key: "c", label: "Chamber", path: "/chamber", requiresAuth: true },
  // NOTE: no admin shortcut. The admin panel is the owner's private surface —
  // it is reached by typing /admin directly and is not advertised anywhere a
  // normal user can see (help panel included).
];

/** Pure: resolve a g-chord sequence to an action. Exported for tests. */
export function resolveChord(secondKey: string): ChordResolution {
  const match = SHORTCUTS.find((s) => s.key === secondKey);
  if (!match) return { action: "none" };
  return {
    action: "navigate",
    path: match.path,
    requiresAuth: match.requiresAuth,
    label: match.label,
  };
}

function isTypingContext(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  // isContentEditable is the real-browser API; the attribute check also covers
  // engines where the property isn't implemented (and attribute-set editability).
  return (
    el.isContentEditable || el.getAttribute("contenteditable") !== null
  );
}

export function KeyboardShortcuts() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const [helpOpen, setHelpOpen] = useState(false);
  const chordPending = useRef(false);
  const chordTimer = useRef<number | null>(null);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      // Never hijack keys with modifiers — those belong to the browser/OS.
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      // The help panel handles its own Esc.
      if (helpOpen) {
        if (e.key === "Escape") setHelpOpen(false);
        return;
      }

      // Don't hijack typing.
      if (isTypingContext(e.target)) return;

      // "g" starts a navigation chord (Gmail-style). Second key within 2s fires it.
      if (e.key === "g" || e.key === "G") {
        e.preventDefault();
        chordPending.current = true;
        if (chordTimer.current) window.clearTimeout(chordTimer.current);
        chordTimer.current = window.setTimeout(() => {
          chordPending.current = false;
        }, 2000);
        return;
      }

      if (chordPending.current) {
        chordPending.current = false;
        if (chordTimer.current) window.clearTimeout(chordTimer.current);
        const resolution = resolveChord(e.key.toLowerCase());
        if (resolution.action === "navigate") {
          e.preventDefault();
          if (resolution.requiresAuth && !user) {
            navigate(`/auth?mode=signin&returnTo=${encodeURIComponent(resolution.path)}`);
          } else {
            navigate(resolution.path);
          }
        }
        // "g" followed by an unrelated key just cancels — nothing happens.
        return;
      }

      if (e.key === "?") {
        e.preventDefault();
        setHelpOpen(true);
        return;
      }

      if (e.key === "/") {
        const target = document.querySelector(
          'input[type="search"], input[type="text"][name*="search" i], input[placeholder*="search" i]',
        );
        if (target instanceof HTMLElement) {
          e.preventDefault();
          target.focus();
        }
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (chordTimer.current) window.clearTimeout(chordTimer.current);
    };
  }, [navigate, user, helpOpen]);

  return (
    <>
      {/* Skip link: first Tab press on any page jumps straight to content.
          Visually hidden until focused. */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-lg focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-primary-foreground focus:shadow-lg"
      >
        Skip to main content
      </a>

      <button
        type="button"
        onClick={() => setHelpOpen(true)}
        aria-label="Keyboard shortcuts help"
        className="fixed bottom-[88px] left-5 z-40 flex h-9 w-9 items-center justify-center rounded-full border border-border bg-background/80 text-muted-foreground shadow-md backdrop-blur transition-colors hover:bg-accent hover:text-foreground"
      >
        <Keyboard className="h-4 w-4" />
      </button>

      {helpOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Keyboard shortcuts"
          className="fixed inset-0 z-[100] flex items-center justify-center bg-background/80 p-4 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setHelpOpen(false);
          }}
        >
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-lg font-bold text-foreground">
                <Keyboard className="h-5 w-5 text-emerald-600" />
                Keyboard shortcuts
              </h2>
              <button
                type="button"
                onClick={() => setHelpOpen(false)}
                aria-label="Close shortcuts help"
                className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-1.5">
              {SHORTCUTS.map((s) => (
                <div
                  key={s.key}
                  className="flex items-center justify-between rounded-lg px-2 py-1.5"
                >
                  <span className="text-sm text-foreground">{s.label}</span>
                  <span className="flex items-center gap-1">
                    <kbd className="rounded-md border border-border bg-muted px-2 py-0.5 font-mono text-xs text-foreground">
                      g
                    </kbd>
                    <span className="text-xs text-muted-foreground">then</span>
                    <kbd className="rounded-md border border-border bg-muted px-2 py-0.5 font-mono text-xs uppercase text-foreground">
                      {s.key}
                    </kbd>
                    {s.requiresAuth && (
                      <span className="ml-1 text-[10px] uppercase tracking-wide text-muted-foreground">
                        sign-in
                      </span>
                    )}
                  </span>
                </div>
              ))}
              <div className="mt-2 flex items-center justify-between rounded-lg px-2 py-1.5">
                <span className="text-sm text-foreground">Shortcuts help</span>
                <kbd className="rounded-md border border-border bg-muted px-2 py-0.5 font-mono text-xs text-foreground">
                  ?
                </kbd>
              </div>
              <div className="flex items-center justify-between rounded-lg px-2 py-1.5">
                <span className="text-sm text-foreground">Close panels</span>
                <kbd className="rounded-md border border-border bg-muted px-2 py-0.5 font-mono text-xs text-foreground">
                  Esc
                </kbd>
              </div>
              <div className="flex items-center justify-between rounded-lg px-2 py-1.5">
                <span className="text-sm text-foreground">Move around</span>
                <span className="flex items-center gap-1">
                  <kbd className="rounded-md border border-border bg-muted px-2 py-0.5 font-mono text-xs text-foreground">
                    Tab
                  </kbd>
                  <span className="text-xs text-muted-foreground">/</span>
                  <kbd className="rounded-md border border-border bg-muted px-2 py-0.5 font-mono text-xs text-foreground">
                    Shift+Tab
                  </kbd>
                </span>
              </div>
            </div>

            <p className="mt-4 text-xs text-muted-foreground">
              You're on {location.pathname} — shortcuts work on every page.
              Shortcuts pause while you're typing in a field.
            </p>
          </div>
        </div>
      )}
    </>
  );
}
