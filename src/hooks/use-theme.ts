import { useCallback, useEffect, useState } from "react";

export type Theme = "light" | "dark";

const STORAGE_KEY = "sumasales-theme";
const VALID: Theme[] = ["light", "dark"];

function readStoredTheme(): Theme {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return VALID.includes(raw as Theme) ? (raw as Theme) : "light";
  } catch {
    return "light";
  }
}

function applyTheme(theme: Theme) {
  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
  root.style.colorScheme = theme;
}

/**
 * Central light/dark theme state for the whole app.
 *
 * The flash-of-wrong-theme problem is handled by the tiny inline script in
 * index.html, which applies the stored class BEFORE the JS bundle paints.
 * This hook then syncs state with whatever that script decided.
 */
export function useTheme() {
  // Lazy initializer runs after the inline script, so it reads the same value
  // the pre-paint script applied — first render is already consistent.
  const [theme, setTheme] = useState<Theme>(readStoredTheme);

  useEffect(() => {
    applyTheme(theme);
    try {
      localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      /* storage unavailable (private mode) — theme still works this session */
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((t) => (t === "dark" ? "light" : "dark"));
  }, []);

  return { theme, setTheme, toggleTheme };
}
