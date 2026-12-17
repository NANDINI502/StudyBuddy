import {
  html, render, useState, useEffect, useRef, useMemo, useCallback,
} from "../vendor/preact/standalone.module.js";

export { html, render, useState, useEffect, useRef, useMemo, useCallback };

export const store = {
  get(key, fallback = null) {
    try {
      return JSON.parse(localStorage.getItem(`layerwise.${key}`)) ?? fallback;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    if (value === null) localStorage.removeItem(`layerwise.${key}`);
    else localStorage.setItem(`layerwise.${key}`, JSON.stringify(value));
  },
};

let lang = store.get("lang", "en");
export const getLang = () => lang;
export function setLang(next) {
  lang = next;
  store.set("lang", next);
  document.documentElement.lang = next === "hi" ? "hi-Latn" : "en";
  window.dispatchEvent(new Event("langchange"));
}

/** Both languages sit next to the place they are used, so neither can be forgotten. */
export const tr = (en, hi) => (lang === "hi" ? hi : en);

export const uid = () =>
  crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

export const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export function go(path, { transition = false } = {}) {
  const move = () => { location.hash = path; };
  if (transition && document.startViewTransition && !reducedMotion()) {
    document.startViewTransition(() => new Promise((done) => {
      addEventListener("hashchange", () => requestAnimationFrame(done), { once: true });
      move();
    }));
  } else move();
}

/** Load something, with the states a screen needs to show. */
export function useLoad(load, deps = []) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const run = useCallback(async (quiet = false) => {
    if (!quiet) setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const data = await load();
      setState({ data, error: null, loading: false });
    } catch (error) {
      setState((s) => ({ data: quiet ? s.data : null, error: quiet ? s.error : error, loading: false }));
    }
  }, deps);
  useEffect(() => { run(); }, [run]);
  return { ...state, reload: run, set: (data) => setState({ data, error: null, loading: false }) };
}

/** Call `tick` on an interval, only while the tab can be seen. */
export function useWhileVisible(tick, ms) {
  const latest = useRef(tick);
  latest.current = tick;
  useEffect(() => {
    const id = setInterval(() => document.visibilityState === "visible" && latest.current(), ms);
    return () => clearInterval(id);
  }, [ms]);
}
