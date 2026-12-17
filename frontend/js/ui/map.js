import { html, useState, useEffect, useRef, useMemo, tr, reducedMotion } from "../lib.js";

const R = 32;

export const statusName = (status) => ({
  new: tr("not started", "shuru nahi"),
  learning: tr("learning", "seekh rahe"),
  review: tr("review due", "review karein"),
  mastered: tr("mastered", "mastered"),
})[status];

function useNarrow() {
  const query = useMemo(() => matchMedia("(max-width: 640px)"), []);
  const [narrow, setNarrow] = useState(query.matches);
  useEffect(() => {
    const update = () => setNarrow(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, [query]);
  return narrow;
}

/** On a phone the network runs top to bottom, so nothing scrolls sideways. */
function layout(concepts, narrow) {
  const points = concepts.map((c) => (narrow ? [c.y * 0.95, c.x * 0.98] : [c.x, c.y]));
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const side = narrow ? 80 : 85;
  const box = [Math.min(...xs) - side, Math.min(...ys) - 50,
    Math.max(...xs) - Math.min(...xs) + side * 2, Math.max(...ys) - Math.min(...ys) + 130];
  return { at: Object.fromEntries(concepts.map((c, i) => [c.id, points[i]])), box: box.join(" ") };
}

function edgePath([x1, y1], [x2, y2], narrow) {
  if (narrow) {
    const mid = (y1 + y2) / 2;
    return `M${x1} ${y1}C${x1} ${mid} ${x2} ${mid} ${x2} ${y2}`;
  }
  const mid = (x1 + x2) / 2;
  return `M${x1} ${y1}C${mid} ${y1} ${mid} ${y2} ${x2} ${y2}`;
}

function words(name, max = 16) {
  return name.split(" ").reduce((lines, word) => {
    const last = lines[lines.length - 1];
    if (last && `${last} ${word}`.length <= max) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
    return lines;
  }, []);
}

/** The big moment: the node fills like a glass, then a signal runs to the next ones. */
function useMasteryMotion(root, celebrate) {
  useEffect(() => {
    if (!celebrate || !root.current || reducedMotion()) return;
    root.current.querySelector(`[data-node="${celebrate}"] .fill`)?.animate(
      [{ transform: `translateY(${R * 2}px)` }, { transform: "translateY(0)" }],
      { duration: 650, easing: "cubic-bezier(0.3, 0, 0.2, 1)", fill: "backwards" });
    for (const pulse of root.current.querySelectorAll(`[data-from="${celebrate}"]`)) {
      const length = pulse.getTotalLength();
      pulse.style.strokeDasharray = `40 ${length}`;
      pulse.animate(
        [{ strokeDashoffset: 40, opacity: 1 }, { strokeDashoffset: -length, opacity: 1 }],
        { duration: 550, delay: 600, easing: "ease-in-out", fill: "both" });
    }
  }, [celebrate]);
}

export function NetworkMap({ concepts, href, next, celebrate, counts, label }) {
  const narrow = useNarrow();
  const root = useRef();
  const { at, box } = layout(concepts, narrow);
  const edges = concepts.flatMap((c) => c.needs.map((from) => ({ from, to: c.id })));
  const done = (id) => ["mastered", "review"].includes(concepts.find((c) => c.id === id)?.status);
  const wakes = new Set(edges.filter((e) => e.from === celebrate).map((e) => e.to));
  useMasteryMotion(root, celebrate);

  return html`
    <svg class="net" viewBox=${box} ref=${root} role="group" aria-label=${label ?? tr("Concept network", "Concept network")}>
      ${edges.map((e) => html`<path key=${e.from + e.to} class=${`edge ${done(e.from) ? "on" : ""}`} d=${edgePath(at[e.from], at[e.to], narrow)}/>`)}
      ${celebrate && edges.filter((e) => e.from === celebrate).map((e) => html`
        <path key=${`p${e.to}`} class="pulse" data-from=${e.from} d=${edgePath(at[e.from], at[e.to], narrow)} opacity="0"/>`)}
      ${concepts.map((c) => {
        const [x, y] = at[c.id];
        const status = c.status ?? "new";
        const share = counts ? counts.share(c) : status === "new" ? 0 : status === "learning" ? 0.5 : 1;
        const spoken = `${c.name}, ${counts ? counts.label(c) : statusName(status)}`;
        const Tag = href ? "a" : "g";
        return html`
          <${Tag} key=${c.id} href=${href?.(c)} data-node=${c.id} aria-label=${spoken}
            class=${`node ${status} ${next === c.id ? "next" : ""}`}>
            <g class=${wakes.has(c.id) ? "wake" : ""}>
              ${status === "review" && html`<circle class="halo" cx=${x} cy=${y} r=${R + 8}/>`}
              <circle class="ring" cx=${x} cy=${y} r=${R}/>
              <clipPath id=${`glass-${c.id}`}><circle cx=${x} cy=${y} r=${R - 3}/></clipPath>
              <g clip-path=${`url(#glass-${c.id})`}>
                <rect class="fill" x=${x - R} y=${y + R - 3 - share * (R * 2 - 6)} width=${R * 2} height=${R * 2}/>
              </g>
              ${counts
                ? html`<text class="count" x=${x} y=${y + 6} text-anchor="middle">${counts.value(c)}</text>`
                : done(c.id) && html`<path class="mark" d=${`M${x - 12} ${y}l8 9 16-18`}/>`}
            </g>
            <text class="name" text-anchor="middle">
              ${words(c.name).map((line, i) => html`<tspan key=${i} x=${x} y=${y + R + 24 + i * 19}>${line}</tspan>`)}
            </text>
            ${!counts && html`<text class="state" x=${x} y=${y + R + 24 + words(c.name).length * 19} text-anchor="middle">${statusName(status)}</text>`}
          </${Tag}>`;
      })}
    </svg>`;
}
