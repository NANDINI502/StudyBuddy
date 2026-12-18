import { html, useState, useEffect, useRef, tr, reducedMotion } from "../lib.js";

// Buddy is the face of the app. Any screen can call say() and he reacts,
// without that screen knowing where he is standing.

const listeners = new Set();
let line = null;

function publish(next) {
  line = next;
  listeners.forEach((hear) => hear(next));
}

/** Moods: happy, sad, think, wow. `aloud` is for words a screen reader would otherwise miss. */
export const say = (text, mood = "happy", { aloud = false } = {}) => publish({ text, mood, aloud, at: performance.now() });

const anyOf = (list) => list[Math.floor(Math.random() * list.length)];

export const praise = () => say(anyOf([
  tr("Yes! Nailed it.", "Haan! Bilkul sahi pakda."), tr("Brilliant!", "Kamaal!"), tr("You're on fire!", "Kya baat hai!"),
]), "happy");
export const comfort = () => say(anyOf([
  tr("Close! Let's look at why.", "Kareeb the! Dekhte hain kyun."),
  tr("That's how we learn. Read the note.", "Aise hi seekhte hain. Note padhein."),
]), "sad");

/** Buddy says this when the screen it sits on appears. */
export function Says({ text, mood }) {
  useEffect(() => { say(text, mood); }, [text]);
  return null;
}

addEventListener("hashchange", () => publish(null));

let frame = 0;
addEventListener("pointermove", (event) => {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    for (const pupil of document.querySelectorAll(".pupil")) {
      const eye = pupil.parentElement.getBoundingClientRect();
      const dx = event.clientX - (eye.left + eye.width / 2);
      const dy = event.clientY - (eye.top + eye.height / 2);
      const reach = Math.min(eye.width * 0.22, Math.hypot(dx, dy) / 14);
      const angle = Math.atan2(dy, dx);
      pupil.style.transform = `translate(${Math.cos(angle) * reach}px, ${Math.sin(angle) * reach}px)`;
    }
  });
});

/** `turn` changes each time the mood should play again. Thinking lasts until something else happens. */
export function Buddy({ mood, turn }) {
  const body = useRef();
  useEffect(() => {
    const face = body.current.classList;
    face.remove("happy", "sad", "think", "wow");
    if (!mood) return;
    void body.current.offsetWidth; // restarts the jump when the same mood comes twice
    face.add(mood);
    if (mood === "think") return;
    const id = setTimeout(() => face.remove(mood), 2400);
    return () => clearTimeout(id);
  }, [mood, turn]);
  return html`
    <span class="buddy" ref=${body} aria-hidden="true">
      <span class="eyes"><span class="eye"><i class="pupil"></i></span><span class="eye"><i class="pupil"></i></span></span>
      <i class="cheek l"></i><i class="cheek r"></i><i class="mouth"></i>
    </span>`;
}

export const Face = () => html`<span class="face" aria-hidden="true"><i></i><i></i></span>`;

/** The companion in the corner. Tap him for a tip. */
export function Pal({ tips }) {
  const [heard, setHeard] = useState(line);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    setHeard(line);
    listeners.add(setHeard);
    return () => listeners.delete(setHeard);
  }, []);
  useEffect(() => {
    setLeaving(false);
    if (!heard) return;
    const id = setTimeout(() => setLeaving(true), 4000);
    return () => clearTimeout(id);
  }, [heard]);
  return html`
    <div class="pal">
      ${heard && html`<div key=${heard.at} class=${`bubble ${leaving ? "leaving" : ""}`} aria-hidden="true">${heard.text}</div>`}
      <span class="sr-only" role="status">${heard?.aloud ? heard.text : ""}</span>
      <button type="button" class="pal-buddy" aria-label=${tr("Buddy, tap for a tip", "Buddy, tip ke liye tap karein")}
        onClick=${() => say(anyOf(tips), "wow", { aloud: true })}><${Buddy} mood=${heard?.mood} turn=${heard?.at}/></button>
    </div>`;
}

const CONFETTI = ["#ff7a2f", "#8fe3c3", "#8ec5ff", "#ffd66b", "#ffb3c1", "#c9b6ff"];

export function Confetti() {
  const [pieces, setPieces] = useState(() => (reducedMotion() ? [] : Array.from({ length: 46 }, () => ({
    size: 10 + Math.random() * 18, left: Math.random() * 100, drift: (Math.random() - 0.5) * 240,
    colour: anyOf(CONFETTI), lasts: 2.2 + Math.random() * 1.8, after: Math.random() * 0.6,
  }))));
  useEffect(() => {
    const id = setTimeout(() => setPieces([]), 4800);
    return () => clearTimeout(id);
  }, []);
  return html`<div class="confetti" aria-hidden="true">${pieces.map((p, i) => html`
    <i key=${i} style=${`left:${p.left}%;width:${p.size}px;height:${p.size}px;background:${p.colour};--dx:${p.drift}px;animation-duration:${p.lasts}s;animation-delay:${p.after}s`}></i>`)}</div>`;
}
