import { html, useState, useLoad, useWhileVisible, tr, go, store, getLang } from "../lib.js";
import { api, teacherApi } from "../api.js";
import { ErrorNote, Loading } from "../ui/common.js";
import { NetworkMap } from "../ui/map.js";
import { levelName, LEVEL_COLOURS } from "../student/placement.js";
import { Says } from "../ui/buddy.js";

function ago(iso) {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso)) / 60000));
  if (minutes < 2) return tr("just now", "abhi");
  if (minutes < 60) return tr(`${minutes} min ago`, `${minutes} min pehle`);
  if (minutes < 60 * 48) return tr(`${Math.round(minutes / 60)} h ago`, `${Math.round(minutes / 60)} ghante pehle`);
  return tr(`${Math.round(minutes / 1440)} days ago`, `${Math.round(minutes / 1440)} din pehle`);
}

function ClassMap({ board }) {
  const total = board.students.length || 1;
  const counts = {
    share: (c) => c.mastered / total,
    value: (c) => c.mastered,
    label: (c) => tr(`${c.mastered} of ${board.students.length} students learned it`,
                     `${board.students.length} mein se ${c.mastered} students ne seekh liya`),
  };
  return html`
    <section>
      <h2>${tr("Where the class is", "Class kahan tak pahunchi")}</h2>
      <p class="small muted">${tr("The number is how many students have learned each idea.", "Number batata hai ki kitne students ne idea seekh liya.")}</p>
      <div class="board"><${NetworkMap} concepts=${board.concepts} counts=${counts}/></div>
    </section>`;
}

/** How many students are working at each level. */
function Levels({ students }) {
  const counts = ["new", "some", "strong"].map((l) => [l, students.filter((s) => s.level === l).length]).filter(([, n]) => n);
  if (!counts.length) return null;
  return html`<div class="dist">${counts.map(([l, n]) => html`
    <div key=${l} class=${LEVEL_COLOURS[l]} style=${`--n:${n}`}><b>${n}</b><span>${levelName(l)}</span></div>`)}</div>`;
}

function Reteach({ idea, client, base }) {
  const [plan, setPlan] = useState(null);
  const [error, setError] = useState(null);
  const open = async () => {
    setError(null);
    try {
      const data = await client.get(`/reteach/${idea}?lang=${getLang()}`);
      if (data.writing) setError(new Error(tr("Still being written. Try again in a few seconds.", "Abhi likha ja raha hai. Kuch second mein try karein.")));
      else setPlan(data);
    } catch (e) {
      setError(e);
    }
  };
  if (!plan) return html`<button class="btn quiet" onClick=${open}>${tr("How to reteach it", "Dobara kaise padhayein")}</button><${ErrorNote} error=${error}/>`;
  return html`
    <div class="note">
      <p><b>${tr("Open with", "Shuru karein")}:</b> ${plan.open}</p>
      <p><b>${tr("Show", "Dikhayein")}:</b> ${plan.show}</p>
      <p><b>${tr("Then ask", "Phir poochhein")}:</b> ${plan.check}</p>
      ${plan.demo && html`<p><a href=${`${base}/present/${plan.demo}`}>${tr("Show the demo on the projector", "Projector par demo dikhayein")}</a></p>`}
    </div>`;
}

function Stuck({ board, client, base }) {
  const [open, setOpen] = useState(null);
  return html`
    <section class="panel">
      <h2>${tr("Where students are stuck", "Students kahan atak rahe hain")}</h2>
      ${!board.stuck.length && html`<p class="muted">${tr("No wrong ideas have shown up yet.", "Abhi tak koi galatfehmi nahi dikhi.")}</p>`}
      <ul class="list stuck">
        ${board.stuck.slice(0, 6).map((item) => html`
          <li key=${item.id}>
            <button aria-expanded=${String(open === item.id)} onClick=${() => setOpen(open === item.id ? null : item.id)}>
              <b>${tr("Thinks", "Soch")}: ${item.name}</b>
              <span class="small muted" style="display:block">${tr(`${item.count} ${item.count === 1 ? "student" : "students"} showed this, ${item.fixed} ${item.fixed === 1 ? "has" : "have"} since fixed it.`,
                `${item.count} students mein dikha, ${item.fixed} ne theek kar liya.`)}</span>
              <span class="meter" style="display:block"><span style=${`display:block;transform:scaleX(${item.count / board.students.length})`}></span></span>
            </button>
            ${open === item.id && html`
              <div style="margin-top:0.75rem">
                ${item.question && html`
                  <p><b>${tr("Question", "Sawal")}:</b> ${item.question.q}<br/>
                    <b>${tr("They chose", "Unka jawab")}:</b> ${item.question.chose}<br/>
                    <b>${tr("Correct answer", "Sahi jawab")}:</b> ${item.question.right}</p>`}
                ${client && html`<${Reteach} idea=${item.id} client=${client} base=${base}/>`}
              </div>`}
          </li>`)}
      </ul>
    </section>`;
}

function Groups({ board }) {
  if (!board.groups.length) return null;
  return html`
    <section class="panel">
      <h2>${tr("Groups to sit with", "In groups ke saath baithein")}</h2>
      <ul class="list groups">${board.groups.map((group) => html`
        <li key=${group.idea}><b>${group.students.join(", ")}</b><br/>${group.reason}</li>`)}</ul>
    </section>`;
}

function Students({ board, client, reload, onError }) {
  const act = async (work) => {
    try {
      await work();
      await reload(true);
    } catch (e) {
      onError(e);
    }
  };
  const setLevel = (id, level) => act(() => client.patch(`/students/${id}`, { level: level || null }));
  const remove = (student) => {
    if (confirm(tr(`Remove ${student.nickname} and their answers? This cannot be undone.`,
                   `${student.nickname} aur unke jawab hata dein? Yeh wapas nahi hoga.`))) {
      act(() => client.del(`/students/${student.id}`));
    }
  };
  const sorted = [...board.students].sort((a, b) => b.help.length - a.help.length);

  return html`
    <section class="panel">
      <h2>${tr("Students", "Students")}</h2>
      ${!board.students.length && html`<p class="muted">${board.class.demo
        ? tr("Demo preview: no real students are connected yet.", "Demo preview: abhi koi real student connected nahi hai.")
        : tr(`No students yet. Share code ${board.class.code} to get started.`, `Abhi koi student nahi. Shuru karne ke liye code ${board.class.code} share karein.`)}</p>`}
      ${board.students.length > 0 && html`
        <div class="table-wrap">
          <table>
            <thead><tr>
              <th>${tr("Nickname", "Nickname")}</th><th>${tr("Working on", "Abhi")}</th><th>${tr("Learned", "Seekha")}</th>
              <th>${tr("Level", "Level")}</th><th>${tr("Last seen", "Aakhri baar")}</th>
              ${client && html`<th><span class="sr-only">${tr("Actions", "Actions")}</span></th>`}
            </tr></thead>
            <tbody>
              ${sorted.map((s) => html`
                <tr key=${s.id}>
                  <td><b>${s.nickname}</b>${s.help.length > 0 && html`
                    <div class="small" style="color:var(--negative-ink)">${tr("May need help", "Madad chahiye ho sakti hai")}: ${s.help.join(", ")}</div>`}</td>
                  <td>${s.current ?? "-"}</td>
                  <td>${s.mastered} / ${board.concepts.length}</td>
                  <td>${client
                    ? html`<select aria-label=${tr(`Level for ${s.nickname}`, `${s.nickname} ka level`)} value=${s.forced ? s.level : ""}
                        onChange=${(e) => setLevel(s.id, e.target.value)} style="min-width:9rem">
                        <option value="">${tr("Automatic", "Automatic")}${!s.forced && s.level ? ` (${levelName(s.level)})` : ""}</option>
                        ${["new", "some", "strong"].map((l) => html`<option key=${l} value=${l}>${levelName(l)}</option>`)}
                      </select>`
                    : levelName(s.level) ?? "-"}</td>
                  <td class="small">${ago(s.last_active)}</td>
                  ${client && html`<td><button class="btn plain small" onClick=${() => remove(s)}>${tr("Remove", "Hatayein")}</button></td>`}
                </tr>`)}
            </tbody>
          </table>
        </div>`}
    </section>`;
}

function Settings({ board, client, classId, onError }) {
  const [typed, setTyped] = useState("");
  const download = async () => {
    try {
      const csv = await client.get(`/export?lang=${getLang()}`);
      const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
      Object.assign(document.createElement("a"), { href: url, download: "class-progress.csv" }).click();
      URL.revokeObjectURL(url);
    } catch (e) {
      onError(e);
    }
  };
  const destroy = async (event) => {
    event.preventDefault();
    try {
      await client.del("", { name: typed });
      for (const key of ["teachers", "classes"]) {
        const saved = store.get(key, {});
        delete saved[classId];
        store.set(key, saved);
      }
      go("#/teach");
    } catch (e) {
      onError(e);
    }
  };
  return html`
    <section style="margin-top:3rem">
      <p><button class="btn quiet" onClick=${download}>${tr("Download progress as CSV", "Progress CSV download karein")}</button></p>
      <details>
        <summary>${tr("Delete this class", "Yeh class delete karein")}</summary>
        <form onSubmit=${destroy} style="margin-top:0.75rem">
          <div class="field">
            <label for="confirm-name">${tr(`Type "${board.class.name}" to delete the class and every answer in it.`,
              `Class aur saare jawab delete karne ke liye "${board.class.name}" type karein.`)}</label>
            <input id="confirm-name" type="text" autocomplete="off" value=${typed} onInput=${(e) => setTyped(e.target.value)}/>
          </div>
          <button class="btn danger" disabled=${typed !== board.class.name}>${tr("Delete class", "Class delete karein")}</button>
        </form>
      </details>
    </section>`;
}

export function Dashboard({ classId, base }) {
  const client = classId ? teacherApi(classId) : null;
  const { data: board, error, loading, reload } = useLoad(
    () => (client ? client.get(`?lang=${getLang()}`) : api.get(`/demo?lang=${getLang()}`)), [classId, getLang()]);
  const [failed, setFailed] = useState(null);
  useWhileVisible(() => reload(true), 10000);

  if (loading) return html`<${Loading}/>`;
  if (error) return html`<${ErrorNote} error=${error} retry=${reload}/>`;

  return html`
    <div class="screen">
      <${Says} text=${board.students.length ? tr("Here's how your class is doing.", "Dekhiye, class kaisa kar rahi hai.") : tr("Share the code and I'll welcome them in.", "Code share karein, baaki main sambhal loonga.")}/>
      ${!client && html`<p class="note"><b>${tr("Demo class. These students are made up.", "Demo class. Yeh students banaye hue hain.")}</b></p>`}
      <div class="row spread">
        <h1>${board.class.name}</h1>
        ${board.class.code && html`<p class="code-tag">${tr("Class code", "Class code")} <b>${board.class.code}</b></p>`}
      </div>
      ${client && html`<p class="small muted">${tr(`Live AI used today: ${board.ai_used} of ${board.ai_limit}.`, `Aaj live AI: ${board.ai_limit} mein se ${board.ai_used} use.`)}</p>`}
      <${ErrorNote} error=${failed}/>
      ${client && !board.class.ready && html`
        <div class="note" style="margin-bottom:1.5rem"><p>${tr("Students can join now, but they see the course only after you approve its map.",
          "Students abhi join kar sakte hain, par course aapke map approve karne ke baad hi dikhega.")}</p>
          <p><a class="btn" href=${`${base}/course`}>${tr("Set up the course", "Course set up karein")}</a></p></div>`}
      <${Levels} students=${board.students}/>
      <div class="columns">
        <${Stuck} board=${board} client=${client} base=${base}/>
        <${Groups} board=${board}/>
      </div>
      ${board.concepts.length > 0 && html`<${ClassMap} board=${board}/>`}
      <${Students} board=${board} client=${client} reload=${reload} onError=${setFailed}/>
      ${board.reports.length > 0 && html`
        <section class="panel"><h2>${tr("Students reported", "Students ne report kiya")}</h2>
          <ul class="list">${board.reports.map((r, i) => html`
            <li key=${i}><b>${board.concepts.find((c) => c.id === r.concept)?.name}</b>: ${r.text}</li>`)}</ul></section>`}
      ${client && html`<${Settings} board=${board} client=${client} classId=${classId} onError=${setFailed}/>`}
    </div>`;
}
