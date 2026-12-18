import { html, useState, useEffect, useLoad, tr, uid, store, getLang } from "../lib.js";
import { api, sendKept } from "../api.js";
import { ErrorNote, Formula, Loading, ReadAloud, Rich, StepBar } from "../ui/common.js";
import { Confetti, comfort, praise, say, Says } from "../ui/buddy.js";
import { NetworkMap } from "../ui/map.js";
import { Feedback, Question } from "../ui/question.js";
import { Demo } from "../demos/index.js";
import { Tutor } from "./tutor.js";
import { levelName } from "./placement.js";

const LEVELS = ["new", "some", "strong"];

const FORMULAS = {
  c2: "z = w_1x_1 + w_2x_2 + b",
  c3: "\\sigma(z) = \\frac{1}{1 + e^{-z}} \\qquad \\mathrm{ReLU}(z) = \\max(0, z)",
  c4: "a^{(l)} = f\\left(W^{(l)}a^{(l-1)} + b^{(l)}\\right)",
  c5: "L = (\\hat{y} - y)^2",
  c6: "w \\leftarrow w - \\eta \\, \\frac{dL}{dw}",
  c7: "\\frac{dL}{dw_1} = \\frac{dL}{dy} \\cdot \\frac{dy}{dh} \\cdot \\frac{dh}{dw_1}",
};

const STEP_NAMES = () => ({
  predict: tr("Predict", "Andaaza"),
  play: tr("Play", "Khelein"),
  explain: tr("Explain", "Samjhein"),
  example: tr("Example", "Example"),
  try: tr("Try", "Try karein"),
  check: tr("Check", "Check"),
});

const BUDDY_LINES = () => ({
  predict: tr("What's your guess? No pressure!", "Aapka andaaza kya hai? Tension nahi!"),
  play: tr("Drag things around and see what changes.", "Cheezein hila kar dekhein ki kya badalta hai."),
  explain: tr("Take your time. I can put it another way too.", "Aaram se. Main dusre tareeke se bhi bata sakta hoon."),
  example: tr("Let's walk through one together.", "Chaliye, ek saath karte hain."),
  try: tr("Your turn! Hints are free.", "Aapki baari! Hint lene mein koi nuksaan nahi."),
  check: tr("You've got this!", "Aap kar lenge!"),
  review: tr("A quick one, to keep it fresh.", "Ek chhota sa, taaki yaad taaza rahe."),
});

/** The order changes with the level: someone who knows more meets the problem first. */
function stepsFor(lesson) {
  const has = { predict: lesson.predict, play: lesson.demo, explain: lesson.cards.length, example: lesson.example, try: true, check: true };
  const order = {
    new: ["play", "explain", "example", "try", "check"],
    some: ["predict", "play", "explain", "example", "try", "check"],
    strong: ["try", "play", "explain", "check"],
  }[lesson.level];
  return order.filter((step) => has[step]);
}

function Predict({ predict, onDone }) {
  const [choice, setChoice] = useState(null);
  const [shown, setShown] = useState(false);
  return html`
    <div class="sheet-surface">
      <h2><${Rich} text=${predict.q}/></h2>
      <p class="muted">${tr("Guess first. Nothing is scored here.", "Pehle andaaza lagayein. Yahan kuch score nahi hota.")}</p>
      <div class="choices">${predict.options.map((option, i) => html`
        <button class=${`option ${shown && i === predict.answer ? "right" : ""}`} key=${i} disabled=${shown} aria-pressed=${String(choice === i)} onClick=${() => setChoice(i)}>
          <b>${"ABCD"[i]}</b><span><${Rich} text=${option}/></span>
        </button>`)}</div>
      <div aria-live="polite">
        ${shown && html`<div class="note"><p><b>${choice === predict.answer
          ? tr("You guessed right.", "Aapka andaaza sahi tha.") : tr(`It is ${"ABCD"[predict.answer]}.`, `Jawab ${"ABCD"[predict.answer]} hai.`)}</b> ${predict.reveal}</p></div>`}
      </div>
      <p class="row">
        ${!shown
          ? html`<button class="btn" disabled=${choice === null} onClick=${() => setShown(true)}>${tr("Show me", "Dikhayein")}</button>`
          : html`<button class="btn" onClick=${onDone}>${tr("Next step", "Agla step")}</button>`}
      </p>
    </div>`;
}

function Example({ example }) {
  const [typed, setTyped] = useState("");
  const [checked, setChecked] = useState(null);
  const finish = example.answer !== null && example.answer !== undefined && example.ask;
  const check = (event) => {
    event.preventDefault();
    setChecked(Math.abs(Number(typed.replace(",", ".")) - example.answer) <= 0.011);
  };
  return html`
    <div class="sheet-surface">
      <h2>${finish ? tr("Finish this example", "Is example ko poora karein") : tr("A worked example", "Ek solved example")}</h2>
      <p><${Rich} text=${example.setup}/></p>
      <ol class="worked">${example.steps.map((s, i) => html`<li key=${i}><${Rich} text=${s}/></li>`)}</ol>
      ${finish && html`
        <form onSubmit=${check}>
          <div class="field">
            <label for="finish">${example.ask}</label>
            <input id="finish" type="text" autocomplete="off" value=${typed} onInput=${(e) => { setTyped(e.target.value); setChecked(null); }}/>
          </div>
          <button class="btn" disabled=${!typed.trim()}>${tr("Check", "Check karein")}</button>
          <p aria-live="polite">${checked === true ? tr("That's right.", "Sahi jawab.")
            : checked === false ? tr(`Not yet. Work through the last step again. The answer is ${example.answer} if you want to compare.`,
                                     `Abhi nahi. Aakhri step dobara karein. Compare karna ho to jawab ${example.answer} hai.`) : ""}</p>
        </form>`}
    </div>`;
}

function Explain({ concept, lesson, name, onLevel }) {
  const [versions, setVersions] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const another = async () => {
    setBusy(true);
    setError(null);
    say(tr("Let me try that another way…", "Ise dusre tareeke se batata hoon…"), "think");
    try {
      const data = await api.post("/explain", { concept, level: lesson.level, seen: versions.length });
      if (data.writing) setError(new Error(tr("Still being written. Try again in a few seconds.", "Abhi likha ja raha hai. Kuch second mein try karein.")));
      else setVersions([...versions, data.cards]);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const at = LEVELS.indexOf(lesson.level);

  return html`
    <div>
      ${lesson.analogy && html`<div class="picture"><span>${tr("Picture it", "Aise sochein")}</span><p>${lesson.analogy}</p></div>`}
      <div class="cards">${lesson.cards.map((card, i) => html`<p key=${i}><${Rich} text=${card}/></p>`)}</div>
      ${FORMULAS[concept] && lesson.level !== "new" && html`<${Formula} tex=${FORMULAS[concept]}/>`}
      ${versions.map((cards, i) => html`
        <section key=${i}>
          <h3>${tr("Another way to see it", "Ise aise bhi samjhein")}</h3>
          <div class="cards">${cards.map((card, k) => html`<p key=${k}><${Rich} text=${card}/></p>`)}</div>
          <p class="small muted">${tr("Written by AI", "AI ne likha")}</p>
        </section>`)}
      ${lesson.written_by_ai && html`<p class="small muted">${tr("Written by AI", "AI ne likha")}${lesson.checked ? "" : `. ${tr("Your teacher has not checked it yet.", "Teacher ne abhi check nahi kiya.")}`}</p>`}
      ${lesson.not_covered.length > 0 && html`<p class="small muted">${tr("Not covered here", "Yahan cover nahi hua")}: ${lesson.not_covered.join(", ")}</p>`}
      <${ErrorNote} error=${error}/>
      <div class="row">
        <${ReadAloud} text=${[name, ...lesson.cards].join(". ")}/>
        <button class="btn quiet" disabled=${busy} onClick=${another}>${busy ? tr("Writing", "Likh raha hai") : tr("Explain another way", "Dusre tareeke se samjhayein")}</button>
        ${at > 0 && html`<button class="btn quiet" onClick=${() => onLevel(LEVELS[at - 1])}>${tr("Simpler", "Aur aasaan")}</button>`}
        ${at < 2 && html`<button class="btn quiet" onClick=${() => onLevel(LEVELS[at + 1])}>${tr("Go deeper", "Aur gehrai mein")}</button>`}
      </div>
    </div>`;
}

function Mastered({ concept }) {
  const { data } = useLoad(() => api.get("/me"), []);
  useEffect(() => store.set("celebrate", null), []);
  if (!data) return html`<${Loading}/>`;
  const name = data.concepts.find((c) => c.id === concept)?.name;
  const next = data.next && data.concepts.find((c) => c.id === data.next.concept);
  return html`
    <div class="screen">
      <${Confetti}/>
      <${Says} text=${tr("You did it! I'm so proud.", "Aapne kar dikhaya! Maza aa gaya.")} mood="wow"/>
      <h2 aria-live="polite">${tr(`You have learned ${name}.`, `Aapne ${name} seekh liya.`)}</h2>
      <div class="board"><${NetworkMap} concepts=${data.concepts} celebrate=${concept} next=${next?.id} href=${(c) => `#/learn/${c.id}`}/></div>
      <p class="row">
        ${next && html`<a class="btn" href=${`#/learn/${next.id}`}>${tr("Next", "Agla")}: ${next.name}</a>`}
        <a class="btn quiet" href="#/map">${tr("Back to the map", "Map par wapas")}</a>
      </p>
    </div>`;
}

function Practice({ concept, phase, onPassed, onCheck, onWaiting }) {
  const [turn, setTurn] = useState(0);
  const { data: question, error, loading, reload, set } = useLoad(() => api.get(`/question/${concept}?phase=${phase}`), [concept, phase, turn]);
  const [result, setResult] = useState(null);
  const [solved, setSolved] = useState(null);
  const [failed, setFailed] = useState(null);
  const [busy, setBusy] = useState(false);
  const [marks, setMarks] = useState([]); // how the last few questions went, for the dots

  const next = () => { setResult(null); setSolved(null); setFailed(null); setTurn(turn + 1); };
  const guard = async (work) => {
    setFailed(null);
    try {
      await work();
    } catch (e) {
      if (e.status === 409) return next();
      setFailed(e);
    }
  };
  const answer = (body) => guard(async () => {
    setBusy(true);
    try {
      const got = await sendKept("/answer", { question_id: question.id, ...body }, onWaiting);
      setResult(got);
      (got.correct ? praise : comfort)();
      if (!got.retry) setMarks([...marks, got.correct].slice(-8));
      if (got.just_mastered) store.set("celebrate", concept);
    } finally {
      setBusy(false);
    }
  });
  const hint = () => guard(async () => {
    set({ ...question, ...(await api.post("/hint", { question_id: question.id })) });
    say(tr("Here's a little nudge.", "Yeh lijiye, ek chhota ishaara."), "think");
  });
  const solution = () => guard(async () => setSolved((await api.post("/solution", { question_id: question.id })).steps));

  if (loading) return html`<${Loading}/>`;
  if (error) return html`<${ErrorNote} error=${error} retry=${reload}/>`;
  const finished = solved || (result && !result.retry);

  return html`
    <div>
      ${phase === "check" && html`<p class="muted">${tr("No hints now. Show what you can do on your own.", "Ab hints nahi. Dikhayein ki aap khud kya kar sakte hain.")}</p>`}
      <div class="dots" aria-hidden="true">${marks.map((right, i) => html`<i key=${i} class=${right ? "y" : "n"}></i>`)}${!finished && html`<i class="now"></i>`}</div>
      <${Question} key=${`${turn}-${question.id}`} question=${question} result=${result} solved=${solved} busy=${busy}
        onAnswer=${answer} onHint=${hint} onSolution=${solution}/>
      <${ErrorNote} error=${failed}/>
      ${failed?.status === 503 && question.type === "short" && html`
        <p><button class="btn" onClick=${next}>${tr("Continue with another question", "Dusre sawal ke saath aage badhein")}</button></p>`}
      <div aria-live="polite">
        ${result?.revisit && html`
          <div class="note"><h3>${tr("This has come up twice", "Yeh do baar hua hai")}</h3><p>${result.revisit.fix}</p>
            ${result.revisit.demo && html`<p><a href=${`#/learn/${result.revisit.demo}`}>${tr("Play with it again", "Ise dobara khel kar dekhein")}</a></p>`}</div>`}
        ${result?.bridge && html`
          <div class="note"><h3>${result.bridge.name}</h3>${result.bridge.cards.map((c, i) => html`<p key=${i}>${c}</p>`)}</div>`}
        ${result?.note === "eased" && html`<p class="note">${tr("This one will show more steps, because the last check was tricky.", "Is baar zyada steps dikhenge, kyunki pichhla check mushkil raha.")}</p>`}
        ${result?.note === "stepped_up" && html`<p class="note">${tr("That went well. The next ideas will go deeper.", "Bahut badhiya. Agle ideas thode gehre honge.")}</p>`}
        ${result?.outcome === "failed" && html`<p class="note">${tr("Not there yet, and that is fine. Look at the explanation again, then come back.",
          "Abhi thoda baaki hai, koi baat nahi. Explanation dobara dekhein, phir aayein.")}</p>`}
      </div>
      <p class="row" style="margin-top:1rem">
        ${result?.just_mastered
          ? html`<button class="btn" onClick=${onPassed}>${tr("See what you unlocked", "Dekhein aage kya khula")}</button>`
          : finished && html`<button class="btn" onClick=${next}>${tr("Next question", "Agla sawal")}</button>`}
        ${phase === "try" && finished && onCheck && !result?.just_mastered && html`
          <button class="btn quiet" onClick=${onCheck}>${tr("I'm ready for the check", "Main check ke liye ready hoon")}</button>`}
      </p>
    </div>`;
}

function TeachBack({ concept }) {
  const [prompt, setPrompt] = useState(null);
  const [text, setText] = useState("");
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const open = () => api.get(`/teachback/${concept}`).then((d) => setPrompt(d.q)).catch(setError);
  const send = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setResult(await api.post("/teachback", { concept, attempt_id: uid(), text: text.trim() }));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return html`
    <section style="margin-top:2rem">
      ${!prompt
        ? html`<button class="btn quiet" onClick=${open}>${tr("Explain it in your own words", "Apne shabdon mein samjhayein")}</button>`
        : html`
          <form class="sheet-surface" onSubmit=${send}>
            <label for="teachback">${prompt}</label>
            <textarea id="teachback" maxlength="800" value=${text} onInput=${(e) => setText(e.target.value)}/>
            <p><button class="btn" disabled=${busy || !text.trim()}>${busy ? tr("Reading", "Padh raha hai") : tr("Get feedback", "Feedback lein")}</button></p>
            <div aria-live="polite">${result && html`<${Feedback} result=${result}/>`}</div>
          </form>`}
      <${ErrorNote} error=${error}/>
    </section>`;
}

function Report({ concept }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const send = async (event) => {
    event.preventDefault();
    if (busy || !text.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await api.post("/report", { concept, text: text.trim() });
      setSent(true);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  if (sent) return html`<p class="small muted" role="status">${tr("Thanks. Your teacher can see this.", "Shukriya. Aapke teacher ise dekh sakte hain.")}</p>`;
  if (!open) return html`<button class="btn plain small" onClick=${() => setOpen(true)}>${tr("Something wrong?", "Kuch galat hai?")}</button>`;
  return html`
    <form onSubmit=${send}>
      <label for="report">${tr("What looks wrong?", "Kya galat lag raha hai?")}</label>
      <textarea id="report" maxlength="500" required value=${text} onInput=${(e) => setText(e.target.value)}/>
      <${ErrorNote} error=${error}/>
      <p><button class="btn quiet" disabled=${busy}>${busy ? tr("Sending", "Bhej rahe hain") : tr("Send report", "Report bhejein")}</button></p>
    </form>`;
}

export function LessonScreen({ concept, onWaiting }) {
  const [level, setLevel] = useState(null);
  const [step, setStep] = useState(null);
  const [mastered, setMastered] = useState(false);
  const [asking, setAsking] = useState(false);
  const me = useLoad(() => api.get("/me"), [concept, getLang()]);
  const lesson = useLoad(() => api.get(`/lesson/${concept}${level ? `?level=${level}` : ""}`), [concept, level, getLang()]);

  // A custom lesson may still be on its way; ask again until it arrives.
  useEffect(() => {
    if (!lesson.data?.writing) return;
    const id = setTimeout(() => lesson.reload(true), 4000);
    return () => clearTimeout(id);
  }, [lesson.data]);

  if (me.error || lesson.error) return html`<${ErrorNote} error=${me.error || lesson.error} retry=${() => { me.reload(); lesson.reload(); }}/>`;
  if (!me.data || lesson.loading || !lesson.data) return html`<${Loading}/>`;
  if (lesson.data.writing) return html`<${Loading} text=${tr("Writing this lesson. It takes under a minute.", "Yeh lesson likha ja raha hai. Ek minute se kam lagega.")}/>`;
  if (mastered) return html`<${Mastered} concept=${concept}/>`;

  const data = lesson.data;
  const info = me.data.concepts.find((c) => c.id === concept);
  const review = info.status === "review";
  const steps = data.hidden ? ["try", "check"] : stepsFor(data);
  const current = review ? "review" : steps.includes(step) ? step : steps[0];
  const at = steps.indexOf(current);
  const goStep = (next) => { setStep(next); scrollTo({ top: 0 }); };
  const goNext = () => goStep(steps[at + 1]);

  return html`
    <div class="screen">
      <header class="lesson-head">
        <p class="small"><a href="#/map">${tr("Map", "Map")}</a> / ${levelName(data.level)}</p>
        <h1>${info.name}</h1>
        <p class="goal"><mark>${info.goal}</mark></p>
      </header>

      ${!review && html`
        <${StepBar} names=${steps.map((name) => STEP_NAMES()[name])} at=${at} label=${tr("Lesson steps", "Lesson ke steps")}
          onStep=${(i) => goStep(steps[i])}/>`}
      ${review && html`<p class="note">${tr("Time for a quick review, so it stays with you.", "Ek chhota review, taaki yaad rahe.")}</p>`}
      ${data.hidden && html`<p class="note">${tr("Your teacher has hidden this explanation.", "Aapke teacher ne yeh explanation chhupa di hai.")}</p>`}

      <div class="screen" key=${current}>
        <${Says} text=${BUDDY_LINES()[current]}/>
        ${current === "predict" && html`<${Predict} predict=${data.predict} onDone=${goNext}/>`}
        ${current === "play" && html`<${Demo} concept=${data.demo} goal=${data.play.goal} notice=${data.play.notice}/>`}
        ${current === "explain" && html`<${Explain} concept=${concept} lesson=${data} name=${info.name} onLevel=${setLevel}/>`}
        ${current === "example" && html`<${Example} example=${data.example}/>`}
        ${(current === "try" || current === "check" || current === "review") && html`
          <${Practice} concept=${concept} phase=${current} onWaiting=${onWaiting}
            onPassed=${() => setMastered(true)} onCheck=${current === "try" ? () => goStep("check") : null}/>`}
      </div>

      ${["play", "explain", "example"].includes(current) && html`
        <p style="margin-top:1.5rem"><button class="btn" onClick=${goNext}>${tr("Next step", "Agla step")}: ${STEP_NAMES()[steps[at + 1]]}</button></p>`}
      ${current === "check" && html`<${TeachBack} concept=${concept}/>`}
      ${!review && html`<p style="margin-top:2rem"><${Report} concept=${concept}/></p>`}

      ${current !== "check" && current !== "review" && !asking && html`
        <button class="btn ask-button" onClick=${() => setAsking(true)}>${tr("Ask", "Poochhein")}</button>`}
      ${asking && current !== "check" && current !== "review" && html`<${Tutor} concept=${concept} onClose=${() => setAsking(false)}/>`}
    </div>`;
}
