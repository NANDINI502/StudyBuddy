import { html, useState, useLoad, useWhileVisible, tr, uid, go } from "../lib.js";
import { api } from "../api.js";
import { ErrorNote, Loading, ReadAloud, Rich } from "../ui/common.js";
import { say, Says } from "../ui/buddy.js";

export const levelName = (level) => ({
  new: tr("Starting out", "Shuruaat"),
  some: tr("Building up", "Aage badhte hue"),
  strong: tr("Going deeper", "Gehrai mein"),
})[level];

const NOTED = () => [tr("Got it!", "Samajh gaya!"), tr("Okay, noted.", "Theek hai, note kar liya."), tr("Thanks!", "Shukriya!"), tr("You're doing great.", "Badhiya chal raha hai.")];
export const LEVEL_COLOURS = { new: "mint", some: "butter", strong: "lilac" };
const DEPTH = { new: 1, some: 2, strong: 3 };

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
    <div class="placement">
      <${Says} text=${tr("All set. Let's go!", "Ho gaya. Chaliye!")} mood="wow"/>
      <div class="result">
      <div class="badge" aria-hidden="true"><b>${DEPTH[state.level]}</b>${tr("of 3", "3 mein se")}</div>
      <div>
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
      </div>
      </div>
    </div>`;
}

/** Shown until the teacher approves the course. It looks again by itself. */
export function NotReady({ check }) {
  useWhileVisible(check, 10000);
  return html`
    <div class="placement">
      <${Says} text=${tr("Good things take a minute.", "Thoda sa intezaar.")} mood="think"/>
      <h1>${tr("Your course is almost here", "Aapka course aane wala hai")}</h1>
      <p role="status">${tr("Your teacher is still preparing it. This page opens by itself when it is ready.",
        "Aapke teacher abhi ise taiyaar kar rahe hain. Ready hote hi yeh page khud khul jaayega.")}</p>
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
  if (data.waiting) return html`<${NotReady} check=${() => reload(true)}/>`;
  if (data.done) return html`<${Result} state=${data}/>`;

  const send = async (answer) => {
    setBusy(true);
    setFailed(null);
    try {
      set(await api.post("/placement", { attempt_id: uid(), question_id: data.question.id, choice: answer }));
      say(NOTED()[data.number % 4]);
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
        <${Says} text=${tr("Pick what feels right. You can change it any time.", "Jo sahi lage woh chunein. Baad mein badal sakte hain.")}/>
        <div class="levels">${["new", "some", "strong"].map((l) => html`
          <button key=${l} class=${`lv ${LEVEL_COLOURS[l]}`} onClick=${() => pickLevel(l)}>
            <span class="pips" aria-hidden="true">${[1, 2, 3].map((n) => html`<i key=${n} class=${n <= DEPTH[l] ? "f" : ""}></i>`)}</span>${levelName(l)}</button>`)}</div>
        <${ErrorNote} error=${failed}/>
      </div>`;
  }

  if (!begun && data.number === 1) {
    return html`
      <div class="placement">
        <${Says} text=${tr("Just a few quick ones. No wrong answers!", "Bas kuch chhote sawal. Koi jawab galat nahi!")}/>
        <h1>${tr("A few questions to find your starting point", "Aapka shuruaati point dhoondhne ke kuch sawal")}</h1>
        <p>${tr("This is not a test, and 'I don't know yet' is a good answer.", "Yeh test nahi hai, aur 'Abhi nahi pata' bhi achha jawab hai.")}</p>
        <button class="btn" onClick=${() => setBegun(true)}>${tr("Start", "Shuru karein")}</button>
      </div>`;
  }

  const { question } = data;
  return html`
    <div class="placement">
      <div class="dots" aria-hidden="true">${Array.from({ length: data.number }, (_, i) => html`<i key=${i} class=${i === data.number - 1 ? "now" : ""}></i>`)}</div>
      <div class="pq" key=${question.id}>
      <p class="kicker">${tr(`Question ${data.number}`, `Sawal ${data.number}`)}</p>
      <h2 id="placement-q"><${Rich} text=${question.q}/></h2>
      <p><${ReadAloud} text=${[question.q, ...question.options].join(". ")}/></p>
      <div class="choices" role="group" aria-labelledby="placement-q">
        ${question.options.map((option, i) => html`
          <button class="option" key=${i} aria-pressed=${String(choice === i)} onClick=${() => setChoice(i)}>
            <b>${"ABCD"[i]}</b><span><${Rich} text=${option}/></span>
          </button>`)}
      </div>
      <${ErrorNote} error=${failed}/>
      <div class="row">
        <button class="btn" disabled=${choice === null || busy} onClick=${() => send(choice)}>${tr("Next", "Aage")}</button>
        <button class="btn quiet" disabled=${busy} onClick=${() => send(null)}>${tr("I don't know yet", "Abhi nahi pata")}</button>
      </div>
      </div>
    </div>`;
}
