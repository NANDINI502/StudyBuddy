import { html, useState, useEffect, useLoad, useWhileVisible, tr, getLang } from "../lib.js";
import { teacherApi } from "../api.js";
import { ErrorNote, Loading, Rich } from "../ui/common.js";
import { Demo, DEMOS } from "../demos/index.js";
import { levelName } from "../student/placement.js";

function useConcepts(client, classId) {
  return useLoad(async () => (await client.get(`?lang=${getLang()}`)).concepts, [classId, getLang()]);
}

function ConceptPicker({ concepts, value, onChange }) {
  return html`
    <div class="field no-print">
      <label for="concept">${tr("Concept", "Concept")}</label>
      <select id="concept" value=${value} onChange=${(e) => onChange(e.target.value)}>
        ${concepts.map((c) => html`<option key=${c.id} value=${c.id}>${c.name}</option>`)}
      </select>
    </div>`;
}

/** Shared shell: load the concept list, then hand the chosen one to the tool. */
function WithConcept({ classId, title, children }) {
  const client = teacherApi(classId);
  const { data, error, loading, reload } = useConcepts(client, classId);
  const [concept, setConcept] = useState(null);
  if (loading) return html`<${Loading}/>`;
  if (error) return html`<${ErrorNote} error=${error} retry=${reload}/>`;
  if (!data.length) return html`<p>${tr("Set up your course first.", "Pehle apna course set karein.")}</p>`;
  const chosen = concept ?? data[0].id;
  return html`
    <div class="screen">
      <h1 class="no-print">${title}</h1>
      <${ConceptPicker} concepts=${data} value=${chosen} onChange=${setConcept}/>
      ${children(client, chosen)}
    </div>`;
}

// Live question

function LiveBoard({ client }) {
  const { data, error, reload } = useLoad(() => client.get(`?lang=${getLang()}`), []);
  useWhileVisible(() => reload(true), 3000);
  const act = (work) => async () => { await work(); await reload(true); };
  const live = data?.live;
  if (error) return html`<${ErrorNote} error=${error} retry=${reload}/>`;
  if (!live) return null;
  const most = Math.max(1, ...live.bars.map((b) => b.count));
  return html`
    <section class="sheet-surface bars" style="margin-bottom:1.5rem">
      <h2><${Rich} text=${live.q}/></h2>
      <p class="muted" aria-live="polite">${tr(`${live.answers} of ${data.students.length} have answered.`, `${data.students.length} mein se ${live.answers} ne jawab diya.`)}</p>
      ${live.bars.map((bar, i) => html`
        <div class=${`bar ${bar.correct ? "correct" : ""}`} key=${i}>
          <div><b>${"ABCD"[i]}</b> ${bar.text}: ${bar.count}${bar.correct ? `. ${tr("Correct", "Sahi")}` : ""}
            ${bar.idea && html`<span class="small muted"> (${tr("thinks", "soch")}: ${bar.idea})</span>`}</div>
          <div class="track"><span style=${`transform:scaleX(${bar.count / most})`}></span></div>
        </div>`)}
      <div class="row">
        ${!live.revealed && html`<button class="btn" onClick=${act(() => client.post("/live/reveal"))}>${tr("Show the answer", "Jawab dikhayein")}</button>`}
        <button class="btn quiet" onClick=${act(() => client.del("/live"))}>${tr("End the question", "Sawal khatam karein")}</button>
      </div>
    </section>`;
}

function Questions({ client, concept, edit }) {
  const { data, error, loading, reload } = useLoad(() => client.get(`/questions/${concept}?lang=${getLang()}`), [concept, getLang()]);
  const [editing, setEditing] = useState(null);
  const [failed, setFailed] = useState(null);
  const [sent, setSent] = useState(null);
  if (loading) return html`<${Loading}/>`;
  if (error) return html`<${ErrorNote} error=${error} retry=${reload}/>`;

  const attempt = async (work) => {
    setFailed(null);
    try {
      await work();
      await reload(true);
      return true;
    } catch (e) {
      setFailed(e);
      return false;
    }
  };
  const save = async (event) => {
    event.preventDefault();
    const { id, q, options } = editing;
    if (await attempt(() => client.put("/question", { question_id: id, lang: getLang(), q, options }))) setEditing(null);
  };
  const ask = (id) => attempt(async () => { await client.post("/live", { question_id: id }); setSent(id); scrollTo({ top: 0 }); });

  return html`
    <div>
      <${ErrorNote} error=${failed}/>
      ${!data.length && html`<p class="muted">${tr("No questions yet. Open the lesson preview to have them written.", "Abhi koi sawal nahi. Lesson preview kholein to likhe jaayenge.")}</p>`}
      <ul class="list panel">
        ${data.map((question) => editing?.id === question.id
          ? html`
            <li key=${question.id}>
              <form onSubmit=${save}>
                <label for="edit-q">${tr("Question", "Sawal")}</label>
                <textarea id="edit-q" maxlength="600" value=${editing.q} onInput=${(e) => setEditing({ ...editing, q: e.target.value })}/>
                ${editing.options.map((option, i) => html`
                  <div class="field" key=${i}>
                    <label for=${`option-${i}`}>${i === 0 ? tr("Correct answer", "Sahi jawab") : tr(`Wrong answer ${i}`, `Galat jawab ${i}`)}</label>
                    <input id=${`option-${i}`} type="text" required value=${option}
                      onInput=${(e) => setEditing({ ...editing, options: editing.options.map((o, k) => (k === i ? e.target.value : o)) })}/>
                  </div>`)}
                <div class="row">
                  <button class="btn">${tr("Save question", "Sawal save karein")}</button>
                  <button type="button" class="btn quiet" onClick=${() => setEditing(null)}>${tr("Cancel", "Cancel")}</button>
                </div>
              </form>
            </li>`
          : html`
            <li key=${question.id}>
              <p><b><${Rich} text=${question.q}/></b><br/><span class="small muted">${levelName(["new", "some", "strong"][question.tier - 1])}. ${tr("Answer", "Jawab")}: ${question.options[0]}</span></p>
              <div class="row">
                ${edit
                  ? html`
                    <button class="btn quiet" onClick=${() => setEditing({ ...question, options: [...question.options] })}>${tr("Edit", "Badlein")}</button>
                    <button class="btn quiet" aria-pressed=${String(question.hidden)}
                      onClick=${() => attempt(() => client.put("/question", { question_id: question.id, lang: getLang(), hidden: !question.hidden }))}>
                      ${question.hidden ? tr("Hidden. Show it again", "Chhupa hai. Wapas dikhayein") : tr("Hide", "Chhupayein")}</button>`
                  : html`
                    <button class="btn quiet" disabled=${question.hidden} onClick=${() => ask(question.id)}>
                      ${sent === question.id ? tr("Sent to the class", "Class ko bhej diya") : tr("Ask the class", "Class se poochhein")}</button>`}
              </div>
            </li>`)}
      </ul>
    </div>`;
}

export const LiveTool = ({ classId }) => html`
  <${WithConcept} classId=${classId} title=${tr("Ask the whole class", "Poori class se poochhein")}>
    ${(client, concept) => html`
      <${LiveBoard} client=${client}/>
      <${Questions} client=${client} concept=${concept}/>`}
  <//>`;

// Lessons and questions, editable

function LessonEditor({ client, concept }) {
  const [level, setLevel] = useState("some");
  const [text, setText] = useState(null);
  const [status, setStatus] = useState("");
  const [failed, setFailed] = useState(null);
  const lesson = useLoad(() => client.get(`/lesson/${concept}?level=${level}&lang=${getLang()}`), [concept, level, getLang()]);
  useEffect(() => { setText(null); setStatus(""); }, [concept, level]);
  useEffect(() => {
    if (!lesson.data?.writing) return;
    const id = setTimeout(() => lesson.reload(true), 4000);
    return () => clearTimeout(id);
  }, [lesson.data]);

  const act = async (work, done) => {
    setFailed(null);
    try {
      await work();
      setStatus(done);
      setText(null);
      await lesson.reload(true);
    } catch (e) {
      setFailed(e);
    }
  };
  const base = { concept, level, lang: getLang() };
  const data = lesson.data;
  const cards = text ?? data?.cards?.join("\n\n") ?? "";

  return html`
    <section class="sheet-surface" style="margin-bottom:2rem">
      <h2>${tr("Explanation", "Explanation")}</h2>
      <div class="field">
        <label for="level">${tr("Level", "Level")}</label>
        <select id="level" value=${level} onChange=${(e) => setLevel(e.target.value)}>
          ${["new", "some", "strong"].map((l) => html`<option key=${l} value=${l}>${levelName(l)}</option>`)}
        </select>
      </div>
      <${ErrorNote} error=${lesson.error} retry=${lesson.reload}/>
      ${(lesson.loading || data?.writing) && html`<${Loading} text=${data?.writing ? tr("Writing the lesson", "Lesson likha ja raha hai") : null}/>`}
      ${data && !data.writing && !lesson.loading && html`
        ${data.written_by_ai && html`<p class="note">${tr("Written by AI.", "AI ne likha hai.")} ${data.checked
          ? tr("You have checked it.", "Aapne check kar liya hai.") : tr("Please read it before students rely on it.", "Students se pehle ek baar padh lein.")}</p>`}
        <label for="cards">${tr("Cards, separated by an empty line", "Cards, beech mein ek khaali line")}</label>
        <textarea id="cards" style="min-height:14rem" value=${cards} onInput=${(e) => setText(e.target.value)} disabled=${data.hidden}/>
        <div class="row" style="margin-top:0.75rem">
          <button class="btn" disabled=${text === null}
            onClick=${() => act(() => client.put("/lesson", { ...base, cards: cards.split(/\n\s*\n/) }), tr("Saved.", "Save ho gaya."))}>${tr("Save changes", "Save karein")}</button>
          <button class="btn quiet" aria-pressed=${String(data.hidden)}
            onClick=${() => act(() => client.put("/lesson", { ...base, hidden: !data.hidden }), "")}>
            ${data.hidden ? tr("Hidden. Show it again", "Chhupa hai. Wapas dikhayein") : tr("Hide from students", "Students se chhupayein")}</button>
          ${data.written_by_ai && !data.checked && html`
            <button class="btn quiet" onClick=${() => act(() => client.post("/course/checked", { concept }), tr("Marked as checked.", "Checked mark ho gaya."))}>
              ${tr("Mark as checked", "Checked mark karein")}</button>`}
        </div>
        <p class="small" role="status">${status}</p>`}
      <${ErrorNote} error=${failed}/>
    </section>`;
}

export const ContentTool = ({ classId }) => html`
  <${WithConcept} classId=${classId} title=${tr("Check lessons and questions", "Lessons aur sawal check karein")}>
    ${(client, concept) => html`
      <${LessonEditor} client=${client} concept=${concept}/>
      <h2>${tr("Questions", "Sawal")}</h2>
      <${Questions} client=${client} concept=${concept} edit=${true}/>`}
  <//>`;

// Worksheets

function Sheets({ client, concept }) {
  const { data, error, loading, reload } = useLoad(() => client.get(`/worksheets/${concept}?lang=${getLang()}`), [concept, getLang()]);
  const [keys, setKeys] = useState(true);
  if (loading) return html`<${Loading}/>`;
  if (error) return html`<${ErrorNote} error=${error} retry=${reload}/>`;
  return html`
    <div class="row no-print" style="margin-bottom:1rem">
      <button class="btn" onClick=${() => print()}>${tr("Print", "Print karein")}</button>
      <label style="font-weight:400;margin:0"><input type="checkbox" checked=${keys} onChange=${(e) => setKeys(e.target.checked)}/>
        ${" "}${tr("Include answer keys", "Answer key bhi")}</label>
    </div>
    <p class="small muted no-print">${data.sheets.map((s) => `${s.symbol} ${levelName(s.level)}`).join(", ")}. ${tr("Only the symbol is printed on a student's sheet.", "Student ki sheet par sirf symbol chhapta hai.")}</p>
    ${data.sheets.map((sheet) => html`
      <article class="worksheet" key=${sheet.level}>
        <h2>${data.concept} ${sheet.symbol}</h2>
        <p>${data.goal}</p>
        <p>${tr("Name", "Naam")}: ______________________</p>
        ${sheet.example && html`<p><b>${tr("Example", "Example")}:</b> ${sheet.example.q}</p>
          <ul>${sheet.example.steps.map((s, i) => html`<li key=${i}>${s}</li>`)}</ul>`}
        <ol>${sheet.questions.map((q, i) => html`
          <li key=${i}><${Rich} text=${q.q}/>
            ${q.options
              ? html`<ol type="A">${q.options.map((o, k) => html`<li key=${k}>${o}</li>`)}</ol>`
              : html`<div class="write-line"></div>`}
          </li>`)}</ol>
      </article>`)}
    ${keys && html`
      <article class="worksheet">
        <h2>${tr("Answer keys, for the teacher", "Answer keys, teacher ke liye")}</h2>
        ${data.sheets.map((sheet) => html`
          <h3 key=${sheet.level}>${sheet.symbol}</h3>
          <ol>${sheet.key.map((k, i) => html`<li key=${i}>${k}</li>`)}</ol>`)}
      </article>`}`;
}

export const WorksheetTool = ({ classId }) => html`
  <${WithConcept} classId=${classId} title=${tr("Printable worksheets", "Print karne wali worksheets")}>
    ${(client, concept) => html`<${Sheets} client=${client} concept=${concept}/>`}
  <//>`;

// Projector view: one demo, large, with nothing about any student on screen.

function PresentedDemo({ client, concept }) {
  const { data, error, reload } = useLoad(() => client.get(`/lesson/${concept}?level=some&lang=${getLang()}`), [concept, getLang()]);
  if (error) return html`<${ErrorNote} error=${error} retry=${reload}/>`;
  if (!data?.play) return html`<${Loading}/>`;
  return html`<${Demo} concept=${concept} goal=${data.play.goal} notice=${data.play.notice}/>`;
}

export function Present({ classId, concept, base }) {
  const client = teacherApi(classId);
  const { data, error, reload } = useConcepts(client, classId);
  const [chosen, setChosen] = useState(concept ?? "c1");
  if (error) return html`<${ErrorNote} error=${error} retry=${reload}/>`;
  if (!data) return html`<${Loading}/>`;
  const shown = data.filter((c) => DEMOS[c.id]);
  if (!shown.length) return html`<p>${tr("Demos are available for the neural networks course.", "Demos sirf neural networks course ke liye hain.")}</p>`;
  const current = shown.find((c) => c.id === chosen) ?? shown[0];
  return html`
    <div class="present">
      <div class="row spread">
        <select aria-label=${tr("Demo", "Demo")} value=${current.id} onChange=${(e) => setChosen(e.target.value)} style="max-width:20rem">
          ${shown.map((c) => html`<option key=${c.id} value=${c.id}>${c.name}</option>`)}
        </select>
        <a class="btn quiet" href=${base}>${tr("Close", "Band karein")}</a>
      </div>
      <${PresentedDemo} key=${current.id} client=${client} concept=${current.id}/>
    </div>`;
}
