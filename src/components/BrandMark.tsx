import { cn } from "@/lib/utils";

/**
 * SUMA SALES brand mark — the ultrarealistic glass "SS" badge (same mark as
 * /logo.svg and the boot splash): emerald glass body with radial top-left
 * light, inner rim, diagonal window reflection, and chrome-gradient glyphs
 * with a hard horizon line. Replaces the old generic Zap bolt everywhere.
 *
 * Sizes map to common spots:
 *   sm  → dashboard mobile header, compact chips
 *   md  → dashboard sidebar, landing navbar
 *   lg  → landing hero/footer, auth screen
 */
const SIZES = {
  sm: { box: "h-8 w-8 rounded-lg", s: "text-[15px]", gap: "gap-[3px]", sheen: "to-[42%]" },
  md: { box: "h-10 w-10 rounded-xl", s: "text-lg", gap: "gap-1", sheen: "to-[42%]" },
  lg: { box: "h-14 w-14 rounded-2xl", s: "text-2xl", gap: "gap-1.5", sheen: "to-[45%]" },
} as const;

const CHROME_TEXT =
  // Chrome reads as sky above / ground below with a hard horizon — the same
  // four-band gradient as the SVG favicon, background-clip'd to the glyphs.
  "bg-[linear-gradient(180deg,#ffffff_0%,#f0fdfa_30%,#5eead4_46%,#0f766e_52%,#134e4a_58%,#99f6e4_80%,#ffffff_100%)] bg-clip-text text-transparent";

const CHROME_SHADOW =
  "[filter:drop-shadow(0_2px_0_rgba(6,95,70,0.55))_drop-shadow(0_4px_8px_rgba(2,44,34,0.45))]";

export function BrandMark({
  size = "md",
  className,
}: {
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const { box, s, gap, sheen } = SIZES[size];
  return (
    <div
      aria-label="Sumasales logo"
      role="img"
      className={cn(
        "relative flex shrink-0 select-none items-center justify-center overflow-hidden",
        // Glass body: radial top-left light over the emerald core.
        box,
        gap,
        "bg-[radial-gradient(120%_90%_at_28%_8%,rgba(167,243,208,0.9),rgba(52,211,153,0.55)_34%,rgba(16,185,129,0)_62%),linear-gradient(180deg,#34d399_0%,#10b981_45%,#047857_100%)]",
        "shadow-[0_10px_24px_-8px_rgba(16,185,129,0.55),inset_0_2px_3px_rgba(255,255,255,0.5),inset_0_-3px_6px_rgba(2,44,34,0.35),inset_0_0_0_2px_rgba(255,255,255,0.22)]",
        className,
      )}
    >
      {/* glossy top sheen — matches the SVG glass slab */}
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute inset-0 bg-gradient-to-b from-white/30 via-white/6 to-transparent",
          sheen,
        )}
      />
      {/* diagonal window-reflection streak, like the SVG logo */}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[linear-gradient(115deg,rgba(255,255,255,0.22)_0%,rgba(255,255,255,0)_34%)]"
      />
      <span
        aria-hidden
        className={cn("relative font-extrabold leading-none", s, CHROME_TEXT, CHROME_SHADOW)}
      >
        S
      </span>
      <span
        aria-hidden
        className={cn("relative font-extrabold leading-none", s, CHROME_TEXT, CHROME_SHADOW)}
      >
        S
      </span>
    </div>
  );
}
