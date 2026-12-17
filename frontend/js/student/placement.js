import { html, useState, useLoad, tr, uid, go } from "../lib.js";
import { api } from "../api.js";
import { ErrorNote, Loading, ReadAloud } from "../ui/common.js";

export const levelName = (level) => ({
  new: tr("Starting out", "Shuruaat"),
  some: tr("Building up", "Aage badhte hue"),
  strong: tr("Going deeper", "Gehrai mein"),
})[level];

const INTERESTS = () => [
  ["cricket", tr("Cricket", "Cricket")], ["music", tr("Music", "Music")],
  ["cooking", tr("Cooking", "Cooking")], ["games", tr("Games", "Games")], ["none", tr("No theme", "Koi theme nahi")],
];

function Result({ state }) {
  const [interest, setInterest] = useState("none");
  const [error, setError] = useState(null);
  const finish = async (path) => {
    try {
      await api.patch("/me", { interest });
      go(path);
    } catch (e) {
      setError(e);
    }
  };
  return html`
    <div class="screen sheet-surface">
      <h1>${tr(`Your starting point: ${levelName(state.level)}`, `Aapka shuruaati point: ${levelName(state.level)}`)}</h1>
      ${state.total > 0 && html`<p>${tr(`You answered ${state.right} of ${state.total}.`, `${state.total} mein se ${state.right} sahi.`)}</p>`}
      <p>${state.level === "new"
        ? tr("We will begin with the first idea and show every step.", "Pehle idea se shuru karenge aur har step dikhayenge.")
        : tr("We will begin at the first idea your answers suggest is still new to you.", "Us pehle idea se shuru karenge jo aapke jawabon ke hisaab se abhi naya hai.")}</p>
      <div class="field">
        <label for="interest">${tr("Which examples would you like?", "Kis tarah ke examples chahiye?")}</label>
        <select id="interest" value=${interest} onChange=${(e) => setInterest(e.target.value)}>
          ${INTERESTS().map(([value, name]) => html`<option key=${value} value=${value}>${name}</option>`)}
        </select>
      </div>
      <${ErrorNote} error=${error}/>
      <div class="row">
        <button class="btn" onClick=${() => finish(`#/learn/${state.start}`)}>${tr("Start here", "Yahin se shuru karein")}</button>
        <button class="btn quiet" onClick=${() => finish("#/map")}>${tr("I want to start somewhere else", "Kahin aur se shuru karna hai")}</button>
      </div>
    </div>`;
}

export function Placement() {
  const { data, error, loading, reload, set } = useLoad(() => api.get("/placement"), []);
  const [choice, setChoice] = useState(null);
  const [begun, setBegun] = useState(false);
  const [failed, setFailed] = useState(null);
  const [busy, setBusy] = useState(false);

  if (loading) return html`<${Loading}/>`;
  if (error) return html`<${ErrorNote} error=${error} retry=${reload}/>`;
  if (data.done) return html`<${Result} state=${data}/>`;

  const send = async (answer) => {
    setBusy(true);
    setFailed(null);
    try {
      set(await api.post("/placement", { attempt_id: uid(), question_id: data.question.id, choice: answer }));
      setChoice(null);
    } catch (e) {
      setFailed(e);
    } finally {
      setBusy(false);
    }
  };

  if (data.ask_level) {
    const pickLevel = async (level) => {
      try {
        await api.patch("/me", { level });
        await reload();
      } catch (e) {
        setFailed(e);
      }
    };
    return html`
      <div class="screen">
        <h1>${tr("Where would you like to start?", "Aap kahan se shuru karna chahenge?")}</h1>
        <div class="row">${["new", "some", "strong"].map((l) => html`
          <button key=${l} class="btn quiet" onClick=${() => pickLevel(l)}>${levelName(l)}</button>`)}</div>
        <${ErrorNote} error=${failed}/>
      </div>`;
  }

  if (!begun && data.number === 1) {
    return html`
      <div class="screen">
        <h1>${tr("A few questions to find your starting point", "Aapka shuruaati point dhoondhne ke kuch sawal")}</h1>
        <p>${tr("This is not a test, and 'I don't know yet' is a good answer.", "Yeh test nahi hai, aur 'Abhi nahi pata' bhi achha jawab hai.")}</p>
        <button class="btn" onClick=${() => setBegun(true)}>${tr("Start", "Shuru karein")}</button>
      </div>`;
  }

  const { question } = data;
  return html`
    <div class="screen" key=${question.id}>
      <p class="muted">${tr(`Question ${data.number}`, `Sawal ${data.number}`)}</p>
      <h2 id="placement-q">${question.q}</h2>
      <p><${ReadAloud} text=${[question.q, ...question.options].join(". ")}/></p>
      <div role="group" aria-labelledby="placement-q">
        ${question.options.map((option, i) => html`
          <button class="option" key=${i} aria-pressed=${String(choice === i)} onClick=${() => setChoice(i)}>
            <b>${"ABCD"[i]}</b><span>${option}</span>
          </button>`)}
      </div>
      <${ErrorNote} error=${failed}/>
      <div class="row">
        <button class="btn" disabled=${choice === null || busy} onClick=${() => send(choice)}>${tr("Next", "Aage")}</button>
        <button class="btn quiet" disabled=${busy} onClick=${() => send(null)}>${tr("I don't know yet", "Abhi nahi pata")}</button>
      </div>
    </div>`;
}
