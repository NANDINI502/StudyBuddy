import { html, useState, store, tr, getLang } from "../lib.js";
import { api } from "../api.js";
import { ErrorNote } from "../ui/common.js";

export function rememberTeacher(classId, token, name) {
  store.set("teachers", { ...store.get("teachers", {}), [classId]: token });
  if (name) store.set("classes", { ...store.get("classes", {}), [classId]: name });
}

export const teacherLink = (classId, token) => `${location.origin}${location.pathname}#/teacher/${classId}/${token}`;

function Created({ made, name }) {
  const link = teacherLink(made.class_id, made.teacher_token);
  const [copied, setCopied] = useState(false);
  const copy = () => navigator.clipboard.writeText(link).then(() => setCopied(true));
  const download = () => {
    const text = `${name}\nClass code for students: ${made.code}\nTeacher link (keep private): ${link}\n`;
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    Object.assign(document.createElement("a"), { href: url, download: "layerwise-teacher-link.txt" }).click();
    URL.revokeObjectURL(url);
  };
  return html`
    <div class="screen">
      <h1>${tr("Your class is ready", "Aapki class ready hai")}</h1>
      <p>${tr("Students join with this code.", "Students is code se join karte hain.")}</p>
      <p class="big-code">${made.code}</p>
      <div class="sheet-surface">
        <h2>${tr("Your private teacher link", "Aapka private teacher link")}</h2>
        <p>${tr("Keep this link. Anyone who has it can see this class.", "Is link ko sambhal kar rakhein. Jiske paas yeh hai, woh class dekh sakta hai.")}</p>
        <p class="small">${link}</p>
        <div class="row">
          <button class="btn quiet" onClick=${copy}>${copied ? tr("Copied", "Copy ho gaya") : tr("Copy link", "Link copy karein")}</button>
          <button class="btn quiet" onClick=${download}>${tr("Download as a file", "File download karein")}</button>
        </div>
      </div>
      <p style="margin-top:1.5rem">
        <a class="btn" href=${`#/teacher/${made.class_id}/${made.teacher_token}`}>${tr("Open the dashboard", "Dashboard kholein")}</a>
      </p>
    </div>`;
}

export function TeacherStart() {
  const [name, setName] = useState("");
  const [custom, setCustom] = useState(false);
  const [made, setMade] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const known = Object.entries(store.get("classes", {}));
  const tokens = store.get("teachers", {});

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const data = await api.post("/classes", { name: name.trim(), lang: getLang(), custom });
      rememberTeacher(data.class_id, data.teacher_token, name.trim());
      setMade(data);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  if (made) return html`<${Created} made=${made} name=${name}/>`;

  return html`
    <div class="screen">
      <h1>${tr("Make a class", "Class banayein")}</h1>
      <form onSubmit=${submit}>
        <div class="field">
          <label for="class-name">${tr("Class name", "Class ka naam")}</label>
          <input id="class-name" type="text" maxlength="80" required value=${name} onInput=${(e) => setName(e.target.value)}/>
        </div>
        <fieldset style="border:0;padding:0;margin:0 0 1rem">
          <legend><b>${tr("What will they learn?", "Kya padhenge?")}</b></legend>
          <label style="font-weight:400"><input type="radio" name="course" checked=${!custom} onChange=${() => setCustom(false)}/>
            ${" "}${tr("Neural networks, ready to use", "Neural networks, taiyaar course")}</label>
          <label style="font-weight:400"><input type="radio" name="course" checked=${custom} onChange=${() => setCustom(true)}/>
            ${" "}${tr("My own topic, from my notes", "Mera apna topic, mere notes se")}</label>
        </fieldset>
        <${ErrorNote} error=${error}/>
        <button class="btn" disabled=${busy || !name.trim()}>${tr("Create class", "Class banayein")}</button>
      </form>
      ${known.length > 0 && html`
        <h2 style="margin-top:2.5rem">${tr("Your classes on this device", "Is device par aapki classes")}</h2>
        <ul class="list">${known.map(([id, className]) => html`
          <li key=${id}><a href=${`#/teacher/${id}/${tokens[id]}`}>${className}</a></li>`)}</ul>`}
    </div>`;
}
