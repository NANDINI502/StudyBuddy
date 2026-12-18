import { html, useState, useEffect, useRef, tr } from "../lib.js";
import { api } from "../api.js";
import { Hop, Rich } from "../ui/common.js";
import { Face } from "../ui/buddy.js";

export function Tutor({ concept, onClose }) {
  const [turns, setTurns] = useState([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef();
  const thread = useRef();

  useEffect(() => {
    const opener = document.activeElement;
    input.current.focus();
    const close = (e) => e.key === "Escape" && onClose();
    addEventListener("keydown", close);
    return () => { removeEventListener("keydown", close); opener?.focus?.(); };
  }, []);
  useEffect(() => { thread.current.scrollTop = thread.current.scrollHeight; }, [turns, busy]);

  const send = async (event) => {
    event.preventDefault();
    const message = text.trim();
    if (!message || busy) return;
    setText("");
    setBusy(true);
    setTurns((t) => [...t, { mine: true, text: message }]);
    try {
      const reply = await api.post("/tutor", { concept, message });
      setTurns((t) => [...t, { text: reply.reply, ai: reply.written_by_ai }]);
    } catch (e) {
      setTurns((t) => [...t, { text: e.message }]);
    } finally {
      setBusy(false);
    }
  };

  return html`
    <aside class="ask" role="dialog" aria-labelledby="ask-title">
      <header>
        <${Face}/><h2 id="ask-title">${tr("Ask", "Poochhein")}</h2>
        <button class="btn quiet" onClick=${onClose}>${tr("Close", "Band karein")}</button>
      </header>
      <div class="thread" ref=${thread} aria-live="polite">
        ${!turns.length && html`<p class="muted">${tr("Ask about this idea. You will get a nudge to work it out, not a finished answer.",
          "Is idea ke baare mein poochhein. Poora jawab nahi, sochne mein madad milegi.")}</p>`}
        ${turns.map((turn, i) => html`
          <div key=${i} class=${`turn ${turn.mine ? "mine" : ""}`}>
            ${turn.mine ? turn.text : html`<${Rich} text=${turn.text}/>`}
            ${turn.ai && html`<div class="small muted">${tr("Written by AI", "AI ne likha")}</div>`}
          </div>`)}
        ${busy && html`<div class="turn"><${Hop}/><span class="sr-only">${tr("Thinking", "Soch raha hai")}</span></div>`}
      </div>
      <form onSubmit=${send}>
        <input ref=${input} type="text" maxlength="500" aria-label=${tr("Your question", "Aapka sawal")} value=${text} onInput=${(e) => setText(e.target.value)}/>
        <button class="btn" disabled=${busy || !text.trim()}>${tr("Send", "Bhejein")}</button>
      </form>
    </aside>`;
}
