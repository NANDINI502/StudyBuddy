import { html, useState, useEffect, useLoad, tr, getLang } from "../lib.js";
import { teacherApi } from "../api.js";
import { ErrorNote, Loading } from "../ui/common.js";

function Propose({ client, course, onDone }) {
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    if (!form.get("pdf")?.name) form.delete("pdf");
    setBusy(true);
    setError(null);
    try {
      onDone(await client.post("/course", form));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return html`
    <form class="sheet-surface" onSubmit=${submit}>
      <div class="field">
        <label for="topic">${tr("Topic", "Topic")}</label>
        <input id="topic" name="topic" type="text" minlength="2" maxlength="200" required defaultValue=${course?.title ?? ""}/>
      </div>
      <label for="goals">${tr("What should students be able to do at the end?", "Aakhir mein students kya kar paayein?")}</label>
      <textarea id="goals" name="goals" minlength="2" maxlength="1500" required defaultValue=${course?.goals ?? ""}/>
      <label for="notes" style="margin-top:1rem">${tr("Your notes (optional)", "Aapke notes (optional)")}</label>
      <textarea id="notes" name="notes" maxlength="60000" style="min-height:12rem"></textarea>
      <div class="field" style="margin-top:1rem">
        <label for="pdf">${tr("Or a PDF with text, up to 4 MB and 20 pages", "Ya text wali PDF, 4 MB aur 20 pages tak")}</label>
        <input id="pdf" name="pdf" type="file" accept="application/pdf"/>
      </div>
      <p class="small muted">${tr("Do not include student names or other personal details.", "Students ke naam ya personal details na daalein.")}</p>
      <${ErrorNote} error=${error}/>
      <button class="btn" disabled=${busy}>${busy ? tr("Reading your notes", "Notes padh raha hai") : tr("Propose a concept map", "Concept map banayein")}</button>
    </form>`;
}

/** The teacher owns the map: rename, rewrite goals, change what builds on what. */
function MapEditor({ client, course, summarised, onSaved, onRestart }) {
  const [concepts, setConcepts] = useState(course.concepts);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => setConcepts(course.concepts), [course]);

  const change = (id, patch) => { setSaved(false); setConcepts(concepts.map((c) => (c.id === id ? { ...c, ...patch } : c))); };
  const toggle = (concept, other) => change(concept.id, {
    needs: concept.needs.includes(other) ? concept.needs.filter((n) => n !== other) : [...concept.needs, other],
  });
  const remove = (id) => setConcepts(concepts.filter((c) => c.id !== id).map((c) => ({ ...c, needs: c.needs.filter((n) => n !== id) })));
  // Opening the lesson is what writes its questions, so do both from one button.
  const rewrite = async (id) => {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      await client.post("/course/rewrite", { concept: id });
      await client.get(`/lesson/${id}?level=some&lang=${getLang()}`);
      onSaved();
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  };
  const save = async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      await client.put("/course", { concepts: concepts.map(({ id, name, goal, needs }) => ({ id, name, goal, needs })) });
      setSaved(true);
      onSaved();
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  };

  return html`
    <div>
      ${course.status === "draft" && html`<p class="note">${tr("This is a draft. Students see it only after you approve it.", "Yeh draft hai. Aapke approve karne ke baad hi students ko dikhega.")}</p>`}
      ${summarised && html`<p class="note">${tr("Your notes were long, so the map was made from a summary of them.", "Notes lambe the, isliye map unke summary se bana.")}</p>`}
      ${course.not_covered.length > 0 && html`<p class="note warn">${tr("Your notes do not cover", "Aapke notes mein yeh nahi hai")}: ${course.not_covered.join(", ")}</p>`}
      <ol class="list panel">
        ${concepts.map((concept, index) => html`
          <li key=${concept.id}>
            <div class="field"><label for=${`name-${concept.id}`}>${tr(`Concept ${index + 1}`, `Concept ${index + 1}`)}</label>
              <input id=${`name-${concept.id}`} type="text" maxlength="120" value=${concept.name} onInput=${(e) => change(concept.id, { name: e.target.value })}/></div>
            <label for=${`goal-${concept.id}`}>${tr("Goal", "Goal")}</label>
            <textarea id=${`goal-${concept.id}`} maxlength="400" style="min-height:4rem" value=${concept.goal} onInput=${(e) => change(concept.id, { goal: e.target.value })}/>
            ${index > 0 && html`
              <fieldset style="border:0;padding:0;margin:0.5rem 0">
                <legend class="small">${tr("Builds on", "Iski neev")}</legend>
                <div class="row">${concepts.slice(0, index).map((other) => html`
                  <label key=${other.id} style="font-weight:400;margin:0;min-height:44px">
                    <input type="checkbox" checked=${concept.needs.includes(other.id)} onChange=${() => toggle(concept, other.id)}/> ${other.name}</label>`)}</div>
              </fieldset>`}
            ${concept.needs_review && html`<p class="small" style="color:var(--negative-ink)">${tr("Too few questions here passed the automatic check, so students have none yet.", "Yahan bahut kam sawal automatic check mein pass hue, isliye students ke paas abhi sawal nahi hain.")}</p>
              <p><button type="button" class="btn quiet" disabled=${saving} onClick=${() => rewrite(concept.id)}>${saving ? tr("Writing", "Likh raha hai") : tr("Write the questions again", "Sawal dobara likhwayein")}</button></p>`}
            ${concept.written && !concept.checked && html`<p class="small muted">${tr("Lesson written by AI, not checked yet.", "Lesson AI ne likha, abhi check nahi hua.")}</p>`}
            ${concepts.length > 5 && html`<button type="button" class="btn plain small" onClick=${() => remove(concept.id)}>${tr("Remove this concept", "Yeh concept hatayein")}</button>`}
          </li>`)}
      </ol>
      <${ErrorNote} error=${error}/>
      <div class="row">
        <button class="btn" disabled=${saving} aria-busy=${String(saving)} onClick=${save}>
          ${saving ? tr("Saving", "Save ho raha hai") : course.status === "draft" ? tr("Approve the map", "Map approve karein") : tr("Save the map", "Map save karein")}</button>
        <button class="btn quiet" disabled=${saving} onClick=${onRestart}>${tr("Start again from notes", "Notes se dobara shuru karein")}</button>
      </div>
      <p role="status">${saved ? tr("Saved. Now open Lessons to read what students will see.", "Save ho gaya. Ab Lessons kholkar dekhein ki students kya dekhenge.") : ""}</p>
    </div>`;
}

export function CourseTool({ classId }) {
  const client = teacherApi(classId);
  const { data, error, loading, reload, set } = useLoad(() => client.get("/course"), [classId, getLang()]);
  const [restart, setRestart] = useState(false);
  if (loading) return html`<${Loading}/>`;
  if (error) return html`<${ErrorNote} error=${error} retry=${reload}/>`;

  const restartNow = () => {
    if (confirm(tr("A new map replaces the current lessons and questions. Continue?", "Naya map purane lessons aur sawal hata dega. Aage badhein?"))) setRestart(true);
  };
  return html`
    <div class="screen">
      <h1>${data.course?.title ?? tr("Build your course", "Apna course banayein")}</h1>
      ${data.course && data.course.status !== "chosen" && !restart
        ? html`<${MapEditor} client=${client} course=${data.course} summarised=${data.summarised} onSaved=${() => reload(true)} onRestart=${restartNow}/>`
        : html`<${Propose} client=${client} course=${data.course} onDone=${(made) => { setRestart(false); set({ course: made, summarised: made.summarised }); }}/>`}
    </div>`;
}
