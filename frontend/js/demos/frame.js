import { html, useState, useEffect, useRef, tr, reducedMotion } from "../lib.js";

export const fmt = (v) => String(Math.round(v * 100) / 100);
export const signColour = (v) => (v < 0 ? "var(--negative)" : "var(--positive)");

export function Frame({ goal, met, board, state, notice, onReset, children }) {
  return html`
    <div class="demo">
      <p><b>${tr("Goal", "Lakshya")}:</b> ${goal} ${met && html`<strong>${tr("Done.", "Ho gaya.")}</strong>`}</p>
      <div class="board">${board}</div>
      ${children}
      <p aria-live="polite">${state}</p>
      <p><button type="button" class="btn quiet" onClick=${onReset}>${tr("Reset", "Reset")}</button></p>
      ${notice && html`<p class="note"><b>${tr("What to notice", "Dhyan dein")}:</b> ${notice}</p>`}
    </div>`;
}

/** Run `step` repeatedly while on. It waits while off screen and stops when step returns false. */
export function useRunner(step, every = 0) {
  const [running, setRunning] = useState(false);
  const latest = useRef(step);
  const target = useRef();
  latest.current = step;

  useEffect(() => {
    if (!running) return;
    let frame, last = 0, visible = true;
    const watcher = new IntersectionObserver(([entry]) => (visible = entry.isIntersecting));
    if (target.current) watcher.observe(target.current);
    const loop = (time) => {
      if (visible && time - last >= every) {
        last = time;
        if (latest.current() === false) return setRunning(false);
      }
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(frame); watcher.disconnect(); };
  }, [running, every]);

  return { running, setRunning, target };
}

/** Move a dot along a straight edge to show a signal passing. */
export function Signal({ from, to, colour, duration = 600, id }) {
  const dot = useRef();
  useEffect(() => {
    if (reducedMotion()) return;
    const animation = dot.current.animate(
      [{ transform: `translate(${from[0]}px, ${from[1]}px)`, opacity: 1 },
       { transform: `translate(${to[0]}px, ${to[1]}px)`, opacity: 1 }],
      { duration, easing: "ease-in-out", fill: "both" });
    animation.onfinish = () => dot.current && animation.cancel();
    return () => animation.cancel();
  }, [id]);
  return html`<circle ref=${dot} r="7" fill=${colour} style="opacity:0"/>`;
}

export function Node({ at, label, value, colour, r = 30 }) {
  const [x, y] = at;
  return html`
    <g>
      <circle cx=${x} cy=${y} r=${r} fill="var(--board-raised)" stroke=${colour ?? "var(--chalk)"} stroke-width="2.5"/>
      <text class="chalk-num" x=${x} y=${y + 6} text-anchor="middle">${value}</text>
      <text class="chalk-text" x=${x} y=${y - r - 10} text-anchor="middle">${label}</text>
    </g>`;
}

export function Edge({ from, to, weight, label, at = 0.5 }) {
  const x = from[0] + (to[0] - from[0]) * at;
  const y = from[1] + (to[1] - from[1]) * at;
  return html`
    <g>
      <line x1=${from[0]} y1=${from[1]} x2=${to[0]} y2=${to[1]} stroke=${signColour(weight)}
        stroke-width=${1.5 + Math.min(Math.abs(weight), 2) * 4.5} stroke-linecap="round" opacity=${weight === 0 ? 0.25 : 0.9}/>
      ${label && html`<text class="chalk-num" x=${x} y=${y - 10} text-anchor="middle">${label}</text>`}
    </g>`;
}
