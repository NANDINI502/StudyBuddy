import { html, useState, useEffect, useLoad, useWhileVisible, tr, go, store } from "../lib.js";
import { api } from "../api.js";
import { ErrorNote, Loading } from "../ui/common.js";
import { NetworkMap } from "../ui/map.js";
import { Xor } from "../demos/index.js";
import { levelName } from "./placement.js";

export function MapScreen() {
  const { data, error, loading, reload } = useLoad(() => api.get("/me"), []);
  const [celebrate] = useState(() => store.get("celebrate"));
  useEffect(() => store.set("celebrate", null), []);

  if (loading) return html`<${Loading}/>`;
  if (error) return html`<${ErrorNote} error=${error} retry=${reload}/>`;
  if (!data.level) {
    go("#/start");
    return null;
  }
  const next = data.next && data.concepts.find((c) => c.id === data.next.concept);
  const allDone = data.concepts.every((c) => c.status === "mastered");
  const action = data.next?.kind === "review" ? tr("Review", "Review karein")
    : data.next?.kind === "learning" ? tr("Continue", "Jaari rakhein") : tr("Start", "Shuru karein");

  return html`
    <div class="screen">
      <div class="next-step">
        <div>
          <h1>${data.class_name ?? tr("Your map", "Aapka map")}</h1>
          <p class="muted">${levelName(data.level)}${next ? `. ${tr("Next", "Agla")}: ${next.name}` : ""}</p>
          ${next?.helps_first.length > 0 && html`<p class="small muted">${tr("It builds on", "Iski neev hai")}: ${next.helps_first.join(", ")}</p>`}
        </div>
        ${next && html`<a class="btn" href=${`#/learn/${next.id}`}>${action}: ${next.name}</a>`}
      </div>
      <div class="board">
        <${NetworkMap} concepts=${data.concepts} next=${next?.id} celebrate=${celebrate}
          href=${(c) => `#/learn/${c.id}`}/>
      </div>
      <p class="small muted">${tr("Each circle is one idea. Choose any of them. A circle fills as you learn it.",
        "Har circle ek idea hai. Koi bhi chunein. Seekhte hue circle bharta jaata hai.")}</p>
      ${allDone && data.builtin && html`
        <p><a class="btn" href="#/xor">${tr("Last step: train your own network", "Aakhri step: apna network train karein")}</a></p>`}
      ${data.ai_left !== null && html`<p class="note">${tr(`${data.ai_left} live AI uses left today.`, `Aaj ${data.ai_left} live AI use baaki hain.`)}</p>`}
    </div>`;
}

export function Progress() {
  const { data, error, loading, reload } = useLoad(() => api.get("/progress"), []);
  if (loading) return html`<${Loading}/>`;
  if (error) return html`<${ErrorNote} error=${error} retry=${reload}/>`;
  const section = (title, items, render) => items.length > 0 && html`
    <section><h2>${title}</h2><ul class="abilities">${items.map((item, i) => html`<li key=${i}>${render(item)}</li>`)}</ul></section>`;
  const empty = !data.can_do.length && !data.working_on.length;

  return html`
    <div class="screen">
      <h1>${tr("What you can do now", "Ab aap kya kar sakte hain")}</h1>
      ${empty && html`<p>${tr("Nothing here yet. Start with any circle on the map.", "Abhi yahan kuch nahi hai. Map par kisi bhi circle se shuru karein.")}
        <a href="#/map">${tr("Open the map", "Map kholein")}</a></p>`}
      ${data.can_do.length > 0 && html`<ul class="abilities">${data.can_do.map((c) => html`<li key=${c.id}>${c.goal}</li>`)}</ul>`}
      ${section(tr("Working on", "Abhi seekh rahe"), data.working_on, (c) => html`<a href=${`#/learn/${c.id}`}>${c.name}</a>`)}
      ${section(tr("Mix-ups you have cleared up", "Galatfehmiyan jo door hui"), data.fixed, (text) => text)}
      ${section(tr("Worth another look", "Ek baar aur dekhne layak"), data.watch, (text) => text)}
      ${!empty && html`<p class="no-print"><button class="btn quiet" onClick=${() => print()}>${tr("Print this page", "Yeh page print karein")}</button></p>`}
    </div>`;
}

export function LiveScreen() {
  const { data, error, loading, reload, set } = useLoad(() => api.get("/live"), []);
  const [choice, setChoice] = useState(null);
  const [failed, setFailed] = useState(null);
  const [busy, setBusy] = useState(false);
  useWhileVisible(() => reload(true), 4000);
  if (loading) return html`<${Loading}/>`;
  if (error) return html`<${ErrorNote} error=${error} retry=${reload}/>`;
  const live = data.live;
  if (!live) {
    return html`<div class="screen"><h1>${tr("No live question right now", "Abhi koi live sawal nahi")}</h1>
      <p><a href="#/map">${tr("Back to the map", "Map par wapas")}</a></p></div>`;
  }
  const send = async () => {
    if (busy || choice === null) return;
    setBusy(true);
    setFailed(null);
    try {
      set(await api.post("/live", { live_id: live.live_id, choice }));
    } catch (e) {
      setFailed(e);
    } finally {
      setBusy(false);
    }
  };
  return html`
    <div class="screen" key=${live.live_id}>
      <h2>${live.question.q}</h2>
      ${live.question.options.map((option, i) => html`
        <button class="option" key=${i} disabled=${live.answered}
          aria-pressed=${String((live.result ? live.result.yours : choice) === i)} onClick=${() => setChoice(i)}>
          <b>${"ABCD"[i]}</b><span>${option}</span>
        </button>`)}
      <div aria-live="polite">
        ${!live.answered && html`<button class="btn" disabled=${choice === null || busy} aria-busy=${String(busy)} onClick=${send}>
          ${busy ? tr("Sending", "Bhej rahe hain") : tr("Send answer", "Jawab bhejein")}</button>`}
        ${live.answered && !live.result && html`<p class="note">${tr("Answer sent. Waiting for your teacher.", "Jawab bhej diya. Teacher ka intezaar.")}</p>`}
        ${live.result && html`<div class=${`note ${live.result.correct ? "" : "warn"}`}>
          <h3>${live.result.correct ? tr("That's right", "Sahi jawab") : tr("Not yet", "Abhi nahi")}</h3><p>${live.result.feedback}</p></div>`}
      </div>
      <${ErrorNote} error=${failed}/>
    </div>`;
}

export const Finale = () => html`
  <div class="screen">
    <h1>${tr("Train your own network", "Apna network train karein")}</h1>
    <p>${tr("Blue corners and orange corners cannot be split by one straight line. Hidden neurons can bend the boundary.",
            "Blue aur orange kone ek seedhi line se alag nahi ho sakte. Hidden neurons boundary ko mod sakte hain.")}</p>
    <${Xor}/>
  </div>`;
