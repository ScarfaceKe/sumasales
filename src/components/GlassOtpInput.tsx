import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence, useAnimate } from "framer-motion";

/**
 * GLASSY OTP INPUT (the "glassmorphism OTP animation" reel).
 *
 * Six individual glass digit cells replace the single tracking-heavy input:
 *  - fluid pop-in on mount (staggered spring per cell)
 *  - breathing emerald glow on the ACTIVE cell — never static
 *  - per-digit pop + landing flash the moment a digit lands
 *  - completion wave: a staggered green ring sweep when the code fills
 *  - error shake: the whole row shudders and flashes red on a wrong code
 *  - auto-advance on type, backspace walks back, arrow keys navigate
 *  - paste a full code anywhere and it fills across the cells
 *  - full keyboard + SMS-autofill (one-time-code) support
 *
 * The parent keeps owning `value`/`onChange` — a controlled drop-in, so
 * submit logic is untouched. Pass `error` (boolean) to fire the shake; the
 * component animates the TRANSITION (edge-detected), so holding it true
 * never loops the animation.
 *
 * DISPLAY NOTE: the real <input> holds the actual character (for autofill
 * and forms) but renders it transparent — the animated overlay span is the
 * only visible digit, which is what lets it spring-pop independently of the
 * glass cell box.
 */

type GlassOtpInputProps = {
  value: string;
  onChange: (value: string) => void;
  length?: number;
  disabled?: boolean;
  autoFocus?: boolean;
  autoComplete?: string;
  ariaLabel?: string;
  /** Parent flips this true when verification fails → row shake + red flash. */
  error?: boolean;
};

export function GlassOtpInput({
  value,
  onChange,
  length = 6,
  disabled = false,
  autoFocus = false,
  autoComplete = "one-time-code",
  ariaLabel = "One-time code",
  error = false,
}: GlassOtpInputProps) {
  const [focusIndex, setFocusIndex] = useState<number | null>(0);
  // Event ticks (not state strings) so each event animates exactly once.
  const [errorTick, setErrorTick] = useState(0);
  const [successTick, setSuccessTick] = useState(0);
  // Imperative shake: `animate` props with identical keyframe arrays do NOT
  // replay, so a SECOND wrong code would silently skip the shake. Triggering
  // it imperatively per error-tick replays every time, without remounting
  // the row (which would steal focus and re-run the mount stagger).
  const [shakeScope, shakeAnimate] = useAnimate();
  const lastShakeTick = useRef(0);
  const prevError = useRef(error);
  const prevComplete = useRef(false);
  const cellRefs = useRef<Array<HTMLInputElement | null>>([]);

  const complete = value.length >= length;

  // ERROR edge-detect: shake on false→true only — never while it STAYS true.
  useEffect(() => {
    if (error && !prevError.current) {
      setErrorTick((t) => t + 1);
    }
    prevError.current = error;
  }, [error]);

  // Run the shake imperatively whenever a NEW error tick lands.
  useEffect(() => {
    if (errorTick > lastShakeTick.current && shakeScope.current) {
      lastShakeTick.current = errorTick;
      void shakeAnimate(
        shakeScope.current,
        { x: [0, -9, 9, -6, 6, -2, 2, 0] },
        { duration: 0.45, ease: "easeInOut" },
      );
    }
  }, [errorTick, shakeAnimate, shakeScope]);

  // SUCCESS edge-detect: fire the wave once the instant the code completes.
  // Clearing the code re-arms it (retyping a new code can wave again).
  useEffect(() => {
    if (complete && !prevComplete.current) {
      setSuccessTick((t) => t + 1);
    }
    prevComplete.current = complete;
  }, [complete]);

  useEffect(() => {
    if (autoFocus) {
      const t = setTimeout(() => cellRefs.current[0]?.focus(), 80);
      return () => clearTimeout(t);
    }
  }, [autoFocus]);

  const digits = Array.from({ length }, (_, i) => value[i] ?? "");

  const setDigitAt = (index: number, digit: string) => {
    const chars = value.split("");
    while (chars.length < length) chars.push("");
    chars[index] = digit;
    onChange(chars.join("").replace(/\s/g, "").slice(0, length));
  };

  const handleChange = (index: number, raw: string) => {
    const cleaned = raw.replace(/\D/g, "");
    if (!cleaned) {
      setDigitAt(index, "");
      return;
    }
    if (cleaned.length > 1) {
      // Multi-char input (paste or swipe-text): distribute across cells.
      const chars = value.split("");
      while (chars.length < length) chars.push("");
      let cursor = index;
      for (const ch of cleaned) {
        if (cursor >= length) break;
        chars[cursor++] = ch;
      }
      onChange(chars.join("").slice(0, length));
      const next = Math.min(cursor, length - 1);
      cellRefs.current[next]?.focus();
      setFocusIndex(next);
      return;
    }
    setDigitAt(index, cleaned);
    if (index < length - 1) {
      cellRefs.current[index + 1]?.focus();
      setFocusIndex(index + 1);
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace") {
      e.preventDefault();
      if (value[index]) {
        setDigitAt(index, "");
      } else if (index > 0) {
        setDigitAt(index - 1, "");
        cellRefs.current[index - 1]?.focus();
        setFocusIndex(index - 1);
      }
    } else if (e.key === "ArrowLeft" && index > 0) {
      e.preventDefault();
      cellRefs.current[index - 1]?.focus();
      setFocusIndex(index - 1);
    } else if (e.key === "ArrowRight" && index < length - 1) {
      e.preventDefault();
      cellRefs.current[index + 1]?.focus();
      setFocusIndex(index + 1);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, length);
    if (!pasted) return;
    onChange(pasted);
    const next = Math.min(pasted.length, length - 1);
    cellRefs.current[next]?.focus();
    setFocusIndex(next);
  };

  const showError = error && errorTick > 0;

  return (
    <div
      ref={shakeScope}
      className="flex justify-center gap-2 sm:gap-3"
      role="group"
      aria-label={ariaLabel}
    >
      {digits.map((digit, i) => {
        const isFilled = i < value.length;
        const isFocused = focusIndex === i && !disabled;
        return (
          <motion.div
            key={i}
            initial={{ opacity: 0, y: 14, scale: 0.85 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ delay: i * 0.06, type: "spring", stiffness: 320, damping: 22 }}
            className="relative"
          >
            <motion.div
              // Fill pop: a quick bounce the moment the digit lands.
              animate={
                isFilled && !isFocused
                  ? { scale: [1, 1.14, 1] }
                  : { scale: isFocused ? 1.06 : 1 }
              }
              transition={{ duration: 0.25, ease: "easeOut" }}
              className="relative"
            >
              {/* Completion wave: staggered green ring sweep, replayed per
                  successTick. An OVERLAY (not a cell remount) so focus and
                  input state are never disturbed. */}
              {complete && successTick > 0 && !showError && (
                <motion.span
                  key={`wave-${successTick}`}
                  aria-hidden
                  initial={{ opacity: 0.8, scale: 0.9 }}
                  animate={{ opacity: 0, scale: 1.45 }}
                  transition={{ delay: i * 0.055, duration: 0.55, ease: "easeOut" }}
                  className="pointer-events-none absolute inset-0 z-10 rounded-xl border-2 border-emerald-400"
                />
              )}

              {/* Per-digit landing flash — a light bloom as the digit pops. */}
              <AnimatePresence>
                {isFilled && !showError && (
                  <motion.span
                    key={`flash-${i}-${digit}`}
                    aria-hidden
                    initial={{ opacity: 0.8, scale: 1 }}
                    animate={{ opacity: 0, scale: 1.35 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.45, ease: "easeOut" }}
                    className="pointer-events-none absolute inset-0 z-10 rounded-xl bg-emerald-300/35"
                  />
                )}
              </AnimatePresence>

              <motion.div
                // BREATHING GLOW on the active cell (the reel's signature):
                // the glow swells and fades forever while the cell is focused.
                animate={
                  isFocused
                    ? {
                        boxShadow: [
                          "0 0 18px 0px rgba(52,211,153,0.30)",
                          "0 0 30px 2px rgba(52,211,153,0.55)",
                          "0 0 18px 0px rgba(52,211,153,0.30)",
                        ],
                      }
                    : { boxShadow: "0 0 0px 0px rgba(52,211,153,0.00)" }
                }
                transition={
                  isFocused
                    ? { duration: 1.6, repeat: Infinity, ease: "easeInOut" }
                    : { duration: 0.2 }
                }
                className="relative rounded-xl"
              >
                <input
                  ref={(el) => {
                    cellRefs.current[i] = el;
                  }}
                  type="text"
                  inputMode="numeric"
                  autoComplete={i === 0 ? autoComplete : "off"}
                  maxLength={length}
                  value={digit}
                  disabled={disabled}
                  aria-label={`${ariaLabel} digit ${i + 1}`}
                  onChange={(e) => handleChange(i, e.target.value)}
                  onKeyDown={(e) => handleKeyDown(i, e)}
                  onPaste={handlePaste}
                  onFocus={() => setFocusIndex(i)}
                  // Blur clears the tracker so the breathing glow NEVER keeps
                  // pulsing on a cell the user has clicked away from.
                  onBlur={() => setFocusIndex(null)}
                  className={
                    // text-transparent: the overlay span below is the visible
                    // digit — the input itself must not double-render it.
                    "glass-input h-14 w-11 sm:h-16 sm:w-13 rounded-xl border-white/50 text-center text-2xl font-bold text-transparent " +
                    "transition-colors duration-200 outline-none caret-transparent " +
                    (isFocused
                      ? "ring-2 ring-emerald-400/70 border-emerald-300/60 "
                      : "") +
                    (isFilled && !isFocused
                      ? "border-emerald-300/40 bg-emerald-50/40 dark:bg-emerald-500/10 "
                      : "") +
                    (showError
                      ? "border-red-400/60 bg-red-500/5 "
                      : "")
                  }
                />
                {/* The animated digit — pops in/out independently of the box. */}
                <AnimatePresence mode="popLayout">
                  {digit && (
                    <motion.span
                      key={`d-${i}-${digit}`}
                      aria-hidden
                      initial={{ opacity: 0, scale: 0.4, y: 4 }}
                      animate={{ opacity: 1, scale: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.6 }}
                      transition={{ type: "spring", stiffness: 500, damping: 24 }}
                      className={
                        "pointer-events-none absolute inset-0 flex items-center justify-center text-2xl font-bold " +
                        (showError ? "text-red-600" : "text-foreground")
                      }
                    >
                      {digit}
                    </motion.span>
                  )}
                </AnimatePresence>
              </motion.div>
            </motion.div>
          </motion.div>
        );
      })}
    </div>
  );
}
