import { html, useState, useEffect, useRef, getLang, setLang, tr } from "../lib.js";

export const Mark = () => html`
  <svg viewBox="0 0 32 32" aria-hidden="true">
    <path d="M7 16 17 7M7 16l10 9M17 7l8 9M17 25l8-9" stroke="#7fa398" stroke-width="2.2" fill="none"/>
    <circle cx="7" cy="16" r="5" fill="#143a33"/><circle cx="17" cy="7" r="4" fill="#143a33"/>
    <circle cx="17" cy="25" r="4" fill="#143a33"/><circle cx="25" cy="16" r="5" fill="#ffd84d" stroke="#143a33" stroke-width="2"/>
  </svg>`;

export const LangSwitch = ({ onChange }) => html`
  <div class="lang" role="group" aria-label=${tr("Language", "Bhasha")}>
    ${[["en", "English"], ["hi", "Hinglish"]].map(([code, name]) => html`
      <button key=${code} type="button" aria-pressed=${String(getLang() === code)}
        onClick=${() => { setLang(code); onChange?.(code); }}>${name}</button>`)}
  </div>`;

export function Header({ home = "#/", links = [], current, onLang, children }) {
  return html`
    <header class="top">
      <a class="wordmark" href=${home}><${Mark}/> Layerwise</a>
      ${links.length
        ? html`<nav>${links.map(([href, name]) => html`
            <a key=${href} href=${href} aria-current=${current === href ? "page" : null}>${name}</a>`)}</nav>`
        : html`<span class="spacer"></span>`}
      ${children}
      <${LangSwitch} onChange=${onLang}/>
    </header>`;
}

export const Loading = ({ text }) => html`
  <div class="loading" role="status" aria-live="polite">
    <span class="loading-mark" aria-hidden="true"></span>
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
        <input type="range" min=${min} max=${max} step=${step} value=${value}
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
    const utterance = new SpeechSynthesisUtterance(text);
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

export const Icon = ({ name }) => {
  const paths = {
    check: "M4 12.5 9.5 18 20 6.5",
    again: "M5 12a7 7 0 1 0 2-4.9M5 4v4h4",
  };
  return html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d=${paths[name]}/></svg>`;
};
