/** Per-person conveniences kept in this browser: theme, row density, the module panel, the active legal
 * entity (the company the whole app works in), pinned screens and recently opened records. Storage may be
 * unavailable (private windows); everything falls back to defaults. */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { setActiveEntity } from "@/api/client";
import { SESSION_KEY, useSession } from "@/auth/session";

export type Theme = "system" | "light" | "dark";
export type Density = "comfortable" | "compact";

export function readStore<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(`eacore.${key}`);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

export function writeStore(key: string, value: unknown) {
  try {
    window.localStorage.setItem(`eacore.${key}`, JSON.stringify(value));
  } catch {
    /* storage unavailable */
  }
}

/** useState persisted under `eacore.<key>`; read again when the key changes (another user signs in). */
export function useStored<T>(key: string, fallback: T): [T, (v: T | ((prev: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => readStore(key, fallback));
  const [loadedKey, setLoadedKey] = useState(key);
  if (loadedKey !== key) {
    setLoadedKey(key);
    setValue(readStore(key, fallback));
  }
  const set = useCallback((v: T | ((prev: T) => T)) => {
    setValue((prev) => {
      const next = typeof v === "function" ? (v as (p: T) => T)(prev) : v;
      writeStore(key, next);
      return next;
    });
  }, [key]);
  return [value, set];
}

export interface RecentItem {
  route: string;
  title: string;
  kind: string;
  at: number;
}

interface PrefsValue {
  theme: Theme;
  setTheme: (t: Theme) => void;
  resolvedTheme: "light" | "dark";
  density: Density;
  setDensity: (d: Density) => void;
  navCollapsed: boolean;
  setNavCollapsed: (v: boolean) => void;
  entity: number | null;
  setEntity: (id: number | null) => void;
  pins: string[];
  togglePin: (route: string) => void;
  recent: RecentItem[];
  pushRecent: (item: Omit<RecentItem, "at">) => void;
  /** Drop a recent record that is gone or no longer visible. */
  forgetRecent: (route: string) => void;
}

const PrefsContext = createContext<PrefsValue | null>(null);

function systemDark() {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches;
}

export function PrefsProvider({ children }: { children: ReactNode }) {
  const { session } = useSession();
  const [theme, setTheme] = useStored<Theme>("theme", "system");
  const [density, setDensity] = useStored<Density>("density", "comfortable");
  const [navCollapsed, setNavCollapsed] = useStored("navCollapsed", false);
  const [storedEntity, setEntity] = useStored<number | null>("entity", null);
  // the stored entity only counts while the user still has access to it
  const entities = session?.access?.entities ?? [];
  const entity = storedEntity !== null && entities.some((e) => e.id === storedEntity)
    ? storedEntity : session?.access?.default_entity_id ?? entities[0]?.id ?? null;
  // set before the screens below render, so their first requests already ask for this company
  setActiveEntity(entity);
  // another company: nothing loaded for the previous one may show (or be edited) — every query loads again
  const queryClient = useQueryClient();
  const shownEntity = useRef(entity);
  useEffect(() => {
    if (shownEntity.current === entity) return;
    shownEntity.current = entity;
    void queryClient.resetQueries({ predicate: (q) => q.queryKey[0] !== SESSION_KEY[0] });
  }, [entity, queryClient]);
  // pinned screens and recent records belong to the person signed in (not to the browser), so another
  // user — or the same name in a reset database — never sees records they cannot open; recent records
  // are per company as well (one company's record does not open in another)
  const owner = session?.user ? `${session.user.id}.${session.user.username}` : "anonymous";
  const [pins, setPins] = useStored<string[]>(`pins.${owner}`, []);
  const [recent, setRecent] = useStored<RecentItem[]>(`recent.${owner}${entity !== null ? `.${entity}` : ""}`, []);
  useEffect(() => {
    // the earlier browser-wide lists (before they were per user)
    try { window.localStorage.removeItem("eacore.pins"); window.localStorage.removeItem("eacore.recent"); } catch { /* storage unavailable */ }
  }, []);
  const [dark, setDark] = useState(systemDark);

  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!mq) return;
    const on = () => setDark(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  useEffect(() => {
    // CORE: data-theme = light | dark | system on <html>; the token sheet follows the device for "system".
    // .ea-theme-switching for one frame so colours change at once (CORE 03).
    const root = document.documentElement;
    root.classList.add("ea-theme-switching");
    root.setAttribute("data-theme", theme);
    root.setAttribute("data-density", density);
    const h = window.requestAnimationFrame(() => root.classList.remove("ea-theme-switching"));
    return () => window.cancelAnimationFrame(h);
  }, [theme, density]);

  useEffect(() => {
    // FE sidebar: full | mini (icons only), saved per person
    if (navCollapsed) document.documentElement.setAttribute("data-side", "mini");
    else document.documentElement.removeAttribute("data-side");
  }, [navCollapsed]);

  const togglePin = useCallback((route: string) => {
    setPins((list) => (list.includes(route) ? list.filter((r) => r !== route) : [...list, route].slice(-12)));
  }, [setPins]);

  const pushRecent = useCallback((item: Omit<RecentItem, "at">) => {
    setRecent((list) => [{ ...item, at: Date.now() }, ...list.filter((r) => r.route !== item.route)].slice(0, 12));
  }, [setRecent]);

  const forgetRecent = useCallback((route: string) => {
    setRecent((list) => (list.some((r) => r.route === route) ? list.filter((r) => r.route !== route) : list));
  }, [setRecent]);

  const value = useMemo<PrefsValue>(() => ({
    theme, setTheme, resolvedTheme: theme === "system" ? (dark ? "dark" : "light") : theme,
    density, setDensity, navCollapsed, setNavCollapsed, entity, setEntity, pins, togglePin, recent, pushRecent, forgetRecent,
  }), [theme, setTheme, dark, density, setDensity, navCollapsed, setNavCollapsed, entity, setEntity, pins, togglePin, recent,
    pushRecent, forgetRecent]);
  return <PrefsContext.Provider value={value}>{children}</PrefsContext.Provider>;
}

const FALLBACK: PrefsValue = {
  theme: "system", setTheme: () => undefined, resolvedTheme: "light", density: "comfortable", setDensity: () => undefined,
  navCollapsed: false, setNavCollapsed: () => undefined, entity: null, setEntity: () => undefined,
  pins: [], togglePin: () => undefined, recent: [], pushRecent: () => undefined, forgetRecent: () => undefined,
};

/** Preferences; outside the provider (isolated component tests) the defaults. */
export function usePrefs(): PrefsValue {
  return useContext(PrefsContext) ?? FALLBACK;
}

/** The company the app works in (top bar); null lets the server use the user's default. */
export function useEntity(): number | null {
  return usePrefs().entity;
}
