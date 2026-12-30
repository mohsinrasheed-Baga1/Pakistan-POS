"use client";

/**
 * v2.10.162 — Brand Theme provider (color palette of the whole software).
 *
 * The DISPLAY MODE (light / dark / midnight / system) is handled by
 * next-themes (class attribute) — see src/app/layout.tsx.
 *
 * This provider handles the COLOR THEME (emerald / teal / cyan / blue /
 * indigo / violet / rose / amber). It writes `data-theme="X"` on <html>;
 * globals.css maps the app-wide `emerald-*` utilities (the brand slots)
 * onto `--brand-*` variables that change with this attribute.
 *
 * Persisted in localStorage key "pos-brand-theme" so the choice survives
 * restarts. A tiny inline script in layout.tsx applies it before first
 * paint (no color flash on startup).
 */

import * as React from "react";

export type BrandThemeKey =
  | "emerald"
  | "teal"
  | "cyan"
  | "blue"
  | "indigo"
  | "violet"
  | "rose"
  | "amber";

export interface BrandThemeInfo {
  key: BrandThemeKey;
  name: string;
  urdu: string;
  /** Representative light-mode hex values (Tailwind palette): [50, 300, 600, 800] */
  swatch: [string, string, string, string];
}

export const BRAND_THEMES: BrandThemeInfo[] = [
  { key: "emerald", name: "Emerald", urdu: "سبز", swatch: ["#ecfdf5", "#6ee7b7", "#059669", "#065f46"] },
  { key: "teal", name: "Teal", urdu: "فیروزی", swatch: ["#f0fdfa", "#5eead4", "#0d9488", "#115e59"] },
  { key: "cyan", name: "Cyan", urdu: "آسمانی", swatch: ["#ecfeff", "#67e8f9", "#0891b2", "#155e75"] },
  { key: "blue", name: "Blue", urdu: "نیلا", swatch: ["#eff6ff", "#93c5fd", "#2563eb", "#1e40af"] },
  { key: "indigo", name: "Indigo", urdu: "گہرا نیلا", swatch: ["#eef2ff", "#a5b4fc", "#4f46e5", "#3730a3"] },
  { key: "violet", name: "Violet", urdu: "بنفشی", swatch: ["#f5f3ff", "#c4b5fd", "#7c3aed", "#5b21b6"] },
  { key: "rose", name: "Rose", urdu: "گلابی", swatch: ["#fff1f2", "#fda4af", "#e11d48", "#9f1239"] },
  { key: "amber", name: "Amber", urdu: "سنہری", swatch: ["#fffbeb", "#fcd34d", "#d97706", "#92400e"] },
];

const STORAGE_KEY = "pos-brand-theme";
const DEFAULT_THEME: BrandThemeKey = "emerald";

function isBrandThemeKey(v: string | null): v is BrandThemeKey {
  return !!v && BRAND_THEMES.some((t) => t.key === v);
}

function applyTheme(key: BrandThemeKey) {
  if (typeof document === "undefined") return;
  document.documentElement.setAttribute("data-theme", key);
}

interface BrandThemeContextValue {
  theme: BrandThemeKey;
  setTheme: (key: BrandThemeKey) => void;
}

const BrandThemeContext = React.createContext<BrandThemeContextValue>({
  theme: DEFAULT_THEME,
  setTheme: () => {},
});

export function BrandThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = React.useState<BrandThemeKey>(DEFAULT_THEME);

  // Read the saved choice on mount (the pre-paint script already applied
  // the attribute — this just syncs React state with it).
  React.useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (isBrandThemeKey(saved)) {
        setThemeState(saved);
        applyTheme(saved);
      } else {
        applyTheme(DEFAULT_THEME);
      }
    } catch {
      // localStorage unavailable — keep default
    }
  }, []);

  const setTheme = React.useCallback((key: BrandThemeKey) => {
    setThemeState(key);
    applyTheme(key);
    try {
      localStorage.setItem(STORAGE_KEY, key);
    } catch {
      // ignore write failures
    }
  }, []);

  const value = React.useMemo(() => ({ theme, setTheme }), [theme, setTheme]);
  return <BrandThemeContext.Provider value={value}>{children}</BrandThemeContext.Provider>;
}

export function useBrandTheme() {
  return React.useContext(BrandThemeContext);
}
