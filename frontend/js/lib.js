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
  // A same-route click does not emit hashchange. Avoid leaving a view
  // transition promise pending forever when a user clicks the current link.
  if (location.hash === path) return;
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
  const key = JSON.stringify(deps);
  const latest = useRef(key);
  latest.current = key;
  const [state, setState] = useState({ key, data: null, error: null, loading: true });

  const run = useCallback(async (quiet = false) => {
    if (!quiet) setState({ key, data: null, error: null, loading: true });
    let next;
    try {
      next = { data: await load(), error: null };
    } catch (error) {
      next = { data: null, error };
    }
    if (latest.current !== key) return; // a newer request has taken over
    setState((s) => (quiet && next.error ? s : { key, ...next, loading: false }));
  }, [key]);

  useEffect(() => { run(); }, [run]);

  // Never show what was loaded for something else, not even for one frame.
  const current = state.key === key ? state : { data: null, error: null, loading: true };
  return { ...current, reload: run, set: (data) => setState({ key, data, error: null, loading: false }) };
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
