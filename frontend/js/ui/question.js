import { html, useState, useRef, tr } from "../lib.js";
import { Icon, ReadAloud, Rich } from "./common.js";

const LETTERS = "ABCD";

function Marked({ graded }) {
  const verdict = { met: tr("Got it", "Sahi"), partly: tr("Partly", "Thoda"), missing: tr("Missing", "Baaki") };
  return html`
    <ul>${graded.points.map((p, i) => html`<li key=${i}><b>${verdict[p.verdict]}:</b> ${p.point}</li>`)}</ul>
    ${graded.good && html`<p><b>${tr("What was right", "Kya sahi tha")}:</b> ${graded.good}</p>`}
    <p><b>${tr("To improve", "Behtar karne ko")}:</b> ${graded.fix}</p>
    <p><b>${tr("Try next", "Aage try karein")}:</b> ${graded.next}</p>`;
}

export function Feedback({ result }) {
  const title = result.correct
    ? tr("That's right", "Sahi jawab")
    : result.misconception
      ? tr(`Not yet: this fits the idea that ${result.misconception.name}`,
           `Abhi nahi: yeh is soch se milta hai ki ${result.misconception.name}`)
      : tr("Not yet", "Abhi nahi");
  return html`
    <div class=${`feedback note ${result.correct ? "yes" : "warn"}`}>
      <h3><${Icon} name=${result.correct ? "check" : "again"}/> ${title}</h3>
      ${result.feedback && html`<p><${Rich} text=${result.feedback}/></p>`}
      ${result.steps && html`<ol>${result.steps.map((s, i) => html`<li key=${i}>${s}</li>`)}</ol>`}
      ${result.graded && html`<${Marked} graded=${result.graded}/>`}
      ${result.retry && html`<p>${tr("Have another go. This one still counts as practice.", "Ek baar aur try karein.")}</p>`}
    </div>`;
}

/** Give it a key with the question's id, so each question starts with a clean answer. */
export function Question({ question, result, busy, onAnswer, onHint, onSolution, solved }) {
  const [choice, setChoice] = useState(null);
  const [judged, setJudged] = useState(null); // the option the result on screen is about
  const [typed, setTyped] = useState("");
  const form = useRef();
  const closed = (result && !result.retry) || Boolean(solved);

  const submit = (event) => {
    event.preventDefault();
    setJudged(choice);
    if (question.type === "choice" && choice !== null) onAnswer({ choice });
    if (question.type === "number" && typed.trim()) onAnswer({ number: Number(typed.replace(",", ".")) });
    if (question.type === "short" && typed.trim()) onAnswer({ text: typed.trim() });
  };
  const ready = question.type === "choice" ? choice !== null
    : question.type === "number" ? typed.trim() !== "" && !Number.isNaN(Number(typed.replace(",", ".")))
    : typed.trim() !== "";

  const look = (i) => (result && !busy && judged === i && choice === i ? (result.correct ? "right" : "wrong") : "");

  return html`
    <form class="sheet-surface card-in" onSubmit=${submit} ref=${form}>
      <h2 id="question-text"><${Rich} text=${question.q}/></h2>
      <p><${ReadAloud} text=${[question.q, ...(question.options ?? [])].join(". ")}/></p>
      ${question.type === "choice" && html`
        <div class="choices" role="group" aria-labelledby="question-text">
          ${question.options.map((option, i) => html`
            <button type="button" class=${`option ${look(i)}`} key=${`${question.id}-${i}`} disabled=${closed}
              aria-pressed=${String(choice === i)} onClick=${() => setChoice(i)}>
              <b>${LETTERS[i]}</b><span><${Rich} text=${option}/></span>
            </button>`)}
        </div>`}
      ${question.type === "number" && html`
        <div class="field">
          <label for="answer">${tr("Your answer", "Aapka jawab")}</label>
          <input id="answer" type="text" inputmode="text" autocomplete="off" value=${typed} disabled=${closed}
            onInput=${(e) => setTyped(e.target.value)}/>
        </div>`}
      ${question.type === "short" && html`
        <label for="answer">${tr("Your answer", "Aapka jawab")}</label>
        <textarea id="answer" maxlength="800" value=${typed} disabled=${closed} onInput=${(e) => setTyped(e.target.value)}/>`}

      ${question.hints?.length > 0 && html`
        <ol class="note">${question.hints.map((h, i) => html`<li key=${i}>${h}</li>`)}</ol>`}

      <div class="row">
        ${!closed && html`<button class="btn" disabled=${!ready || busy}>${busy ? tr("Checking", "Check ho raha hai") : tr("Check answer", "Jawab check karein")}</button>`}
        ${!closed && question.hints_left > 0 && html`
          <button type="button" class="btn quiet" onClick=${onHint}>${tr("Give me a hint", "Hint dijiye")}</button>`}
        ${!closed && (result?.can_solve || question.can_solve) && html`
          <button type="button" class="btn plain" onClick=${onSolution}>${tr("Show the full solution", "Poora solution dikhayein")}</button>`}
      </div>

      <div aria-live="polite">
        ${result && html`<${Feedback} result=${result}/>`}
        ${solved && html`
          <div class="feedback note">
            <h3>${tr("Full solution", "Poora solution")}</h3>
            <ol>${solved.map((s, i) => html`<li key=${i}>${s}</li>`)}</ol>
            <p>${tr("This one is not scored. A fresh question comes next.", "Yeh score nahi hua. Agla naya sawal aayega.")}</p>
          </div>`}
      </div>
    </form>`;
}
