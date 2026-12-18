import { html, useState, useEffect, useRef, getLang, setLang, tr } from "../lib.js";
import { Face } from "./buddy.js";

export const LangSwitch = ({ onChange }) => html`
  <div class="lang" role="group" aria-label=${tr("Language", "Bhasha")}>
    ${[["en", "English"], ["hi", "Hinglish"]].map(([code, name]) => html`
      <button key=${code} type="button" aria-pressed=${String(getLang() === code)}
        onClick=${() => (onChange ?? setLang)(code)}>${name}</button>`)}
  </div>`;

/** Numbered dots joined by a line. With onStep each one is a button, without it they only show the way. */
export const StepBar = ({ names, at, label, onStep }) => html`
  <ol class=${onStep ? "steps" : "journey"} aria-label=${label}>
    ${names.map((name, i) => {
      const inside = html`<i aria-hidden="true">${i < at ? html`<${Icon} name="check"/>` : i + 1}</i><span>${name}</span>`;
      const look = `step-link ${i < at ? "done" : ""}`;
      const now = i === at ? "step" : null;
      return html`<li key=${i} class=${i <= at ? "reached" : ""}>${onStep
        ? html`<button class=${look} aria-current=${now} onClick=${() => onStep(i)}>${inside}</button>`
        : html`<span class=${look} aria-current=${now}>${inside}</span>`}</li>`;
    })}
  </ol>`;

const JOURNEY = () => [tr("Join", "Join"), tr("Level", "Level"), tr("Learn", "Seekhein"), tr("Check", "Check")];

/** `step` shows a new student where they are on the way in; everyone else gets page links. */
export function Header({ home = "#/", links = [], current, step, onLang, children }) {
  return html`
    <header class="top">
      <a class="wordmark" href=${home}><${Face}/><span>Study<b>Buddy</b></span></a>
      ${links.length
        ? html`<nav>${links.map(([href, name]) => html`
            <a key=${href} href=${href} aria-current=${current === href ? "page" : null}>${name}</a>`)}</nav>`
        : step !== undefined
          ? html`<${StepBar} names=${JOURNEY()} at=${step} label=${tr("Your way in", "Aapka raasta")}/>`
          : html`<span class="spacer"></span>`}
      ${children}
      <${LangSwitch} onChange=${onLang}/>
    </header>`;
}

export const Hop = () => html`<span class="hop" aria-hidden="true"><i></i><i></i><i></i></span>`;

export const Loading = ({ text }) => html`
  <div class="loading" role="status" aria-live="polite">
    <${Hop}/>
    <span>${text ?? tr("Loading", "Load ho raha hai")}</span>
  </div>`;

export const ErrorNote = ({ error, retry, children }) => error && html`
  <div class="note warn" role="alert">
    <p>${error.message}</p>
    ${retry && html`<button class="btn quiet" onClick=${() => retry()}>${tr("Try again", "Dobara try karein")}</button>`}
    ${children}
  </div>`;

export function Slider({ label, value, min, max, step, onInput, format = (v) => v }) {
  return html`
    <div class="slider">
      <label><span>${label}</span> <output>${format(value)}</output>
        <input type="range" min=${min} max=${max} step=${step} value=${value} style=${`--v:${((value - min) / (max - min)) * 100}%`}
          aria-label=${label} aria-valuetext=${String(format(value))}
          onInput=${(e) => onInput(Number(e.target.value))}/>
      </label>
    </div>`;
}

export function ReadAloud({ text }) {
  const [voices, setVoices] = useState(() => window.speechSynthesis?.getVoices?.() ?? []);
  const [speaking, setSpeaking] = useState(false);
  useEffect(() => {
    if (!window.speechSynthesis) return;
    const update = () => setVoices(window.speechSynthesis.getVoices());
    window.speechSynthesis.addEventListener?.("voiceschanged", update);
    update();
    return () => { window.speechSynthesis.removeEventListener?.("voiceschanged", update); window.speechSynthesis.cancel(); };
  }, []);
  if (!voices.length) return null;

  const toggle = () => {
    window.speechSynthesis.cancel();
    if (speaking) return setSpeaking(false);
    const utterance = new SpeechSynthesisUtterance(text.replace(/```\w*|`/g, ""));
    utterance.lang = "en-IN";
    utterance.onend = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(utterance);
  };
  return html`<button type="button" class="btn quiet" onClick=${toggle}>
    ${speaking ? tr("Stop reading", "Padhna rokein") : tr("Read aloud", "Padh kar sunayein")}</button>`;
}

let katexReady;
function loadKatex() {
  katexReady ??= new Promise((resolve, reject) => {
    const style = Object.assign(document.createElement("link"), { rel: "stylesheet", href: "vendor/katex/katex.min.css" });
    const script = Object.assign(document.createElement("script"), { src: "vendor/katex/katex.min.js" });
    script.onload = () => resolve(window.katex);
    script.onerror = reject;
    document.head.append(style, script);
  });
  return katexReady;
}

export function Formula({ tex, label }) {
  const node = useRef();
  useEffect(() => {
    loadKatex().then((katex) => {
      if (node.current) katex.render(tex, node.current, { displayMode: true, trust: false, throwOnError: false });
    }).catch(() => {});
  }, [tex]);
  return html`<div class="formula" ref=${node} role="math" aria-label=${label ?? tex}>${label ?? tex}</div>`;
}

/** Text that may hold code between backticks, the way the model writes it. */
export const Rich = ({ text }) => text.split(/```(?:\w*\n)?([\s\S]*?)```/).map((part, i) => (i % 2
  ? html`<code class="block">${part.trim()}</code>`
  : part.split(/`([^`\n]+)`/).map((piece, k) => (k % 2 ? html`<code>${piece}</code>` : piece))));

export const Icon = ({ name }) => {
  const paths = {
    check: "M4 12.5 9.5 18 20 6.5",
    again: "M5 12a7 7 0 1 0 2-4.9M5 4v4h4",
  };
  return html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d=${paths[name]}/></svg>`;
};
