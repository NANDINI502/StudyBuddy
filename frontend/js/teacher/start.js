import { html, useState, useEffect, useLoad, store, tr, getLang } from "../lib.js";
import { api } from "../api.js";
import { ErrorNote, Loading } from "../ui/common.js";
import { say, Says } from "../ui/buddy.js";

export function rememberTeacher(classId, token, name) {
  store.set("teachers", { ...store.get("teachers", {}), [classId]: token });
  if (name) store.set("classes", { ...store.get("classes", {}), [classId]: name });
}

export const teacherLink = (classId, token) => `${location.origin}${location.pathname}#/teacher/${classId}/${token}`;

function Created({ made, name, custom }) {
  const link = teacherLink(made.class_id, made.teacher_token);
  const [copied, setCopied] = useState(false);
  useEffect(() => scrollTo(0, 0), []);
  const copy = () => navigator.clipboard.writeText(link).then(() => setCopied(true));
  const download = () => {
    const text = `${name}\nClass code for students: ${made.code}\nTeacher link (keep private): ${link}\n`;
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    Object.assign(document.createElement("a"), { href: url, download: "studybuddy-teacher-link.txt" }).click();
    URL.revokeObjectURL(url);
  };
  return html`
    <div class="screen">
      <${Says} text=${tr("Hooray, a new class!", "Waah, ek nayi class!")} mood="wow"/>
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
        ${custom && html`<a class="btn" href=${`#/teacher/${made.class_id}/${made.teacher_token}/course`}>${tr("Set up the course", "Course set up karein")}</a>${" "}`}
        <a class=${`btn ${custom ? "quiet" : ""}`} href=${`#/teacher/${made.class_id}/${made.teacher_token}`}>${tr("Open the dashboard", "Dashboard kholein")}</a>
      </p>
    </div>`;
}

const OTHER = "other";
const NOTHING = { domain: "", subject: "", topic: "", ownSubject: "", ownTopic: "" };

/** What the choices add up to, or null while something is still missing. */
function readPick(domains, pick) {
  const subject = domains[pick.domain]?.subjects[pick.subject];
  const topic = subject?.topics[pick.topic];
  if (topic?.course) return { custom: false };
  const subjectName = subject ? subject.name[getLang()] : pick.ownSubject.trim();
  const topicName = topic ? topic.name : pick.ownTopic.trim();
  if (!subjectName || topicName.length < 2) return null;
  return { custom: true, subject: subjectName, topic: topicName, goals: topic?.goals[getLang()] ?? "" };
}

// One drawing for each domain in the catalogue, in its order, then one for "another".
const DRAWINGS = [
  "M5 4h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM8 20h8M12 16v4",
  "M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3M7.5 15h9",
  "M5 7h6M8 4v6M14 7h6M14 17h6M5 15l5 5M10 15l-5 5",
  "M4 20V10M10 20V4M16 20v-7M21 20H3",
  "M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 19V5",
  "M4 5h16v10H9l-5 4zM8 9h8M8 12h5",
];
const ANOTHER = "M12 5v14M5 12h14";
const PASTELS = ["sky", "mint", "butter", "rose", "lilac", "mint"];

/** A question with one answer. Domains are picture tiles, subjects and topics are pills. */
function Choice({ id, label, value, options, other, tiles, onChange }) {
  const all = [...options.map((name, i) => [String(i), name]), [OTHER, other]];
  return html`
    <fieldset class=${`pick ${tiles ? "" : "panel"}`}>
      <legend>${label}</legend>
      <div class=${tiles ? "fields" : "opts"}>
        ${all.map(([key, name], i) => html`
          <label key=${key} class=${tiles ? (key === OTHER ? "rose" : PASTELS[i % PASTELS.length]) : ""} style=${`animation-delay:${i * 50}ms`}>
            <input type="radio" name=${id} value=${key} required checked=${value === key} onChange=${() => onChange(key)}/>
            ${tiles && html`<svg viewBox="0 0 24 24" aria-hidden="true"><path d=${key === OTHER ? ANOTHER : DRAWINGS[i] ?? ANOTHER}/></svg>`}
            <span>${name}</span>
          </label>`)}
      </div>
    </fieldset>`;
}

function OwnWords({ id, label, value, max, onInput }) {
  return html`
    <div class="field">
      <label for=${id}>${label}</label>
      <input id=${id} type="text" maxlength=${max} required value=${value} onInput=${(e) => onInput(e.target.value)}/>
    </div>`;
}

/** Domain, then subject, then topic. Each list ends with a way to write your own. */
function TopicPicker({ domains, pick, onPick }) {
  const lang = getLang();
  const domain = domains[pick.domain];
  const subject = domain?.subjects[pick.subject];
  const topic = subject?.topics[pick.topic];
  const ownSubject = pick.domain === OTHER || pick.subject === OTHER;
  const ready = tr("ready to use", "taiyaar");
  const chooseDomain = (v) => {
    say(tr("Ooh, nice! Now pick a subject.", "Waah! Ab subject chunein."), "wow");
    onPick({ ...NOTHING, domain: v });
  };
  return html`
    <div>
      <h2>${tr("What will they learn?", "Kya padhenge?")}</h2>
      <${Choice} id="domain" tiles=${true} label=${tr("Domain", "Domain")} value=${pick.domain} other=${tr("Another domain", "Koi aur domain")}
        options=${domains.map((d) => d.name[lang])} onChange=${chooseDomain}/>
      ${domain && html`
        <${Choice} id="subject" key=${`s${pick.domain}`} label=${tr("Subject", "Subject")} value=${pick.subject} other=${tr("Another subject", "Koi aur subject")}
          options=${domain.subjects.map((s) => s.name[lang])} onChange=${(v) => { say(tr("Good one. Which topic?", "Badhiya. Kaunsa topic?")); onPick({ ...NOTHING, domain: pick.domain, subject: v }); }}/>`}
      ${ownSubject && html`
        <${OwnWords} id="own-subject" label=${tr("Name of the subject", "Subject ka naam")} max="70" value=${pick.ownSubject}
          onInput=${(v) => onPick({ ...pick, ownSubject: v })}/>`}
      ${subject && html`
        <${Choice} id="topic" key=${`t${pick.domain}-${pick.subject}`} label=${tr("Topic", "Topic")} value=${pick.topic} other=${tr("Another topic", "Koi aur topic")}
          options=${subject.topics.map((t) => (t.course ? `${t.name} (${ready})` : t.name))} onChange=${(v) => { say(tr("Great choice!", "Zabardast choice!"), "wow"); onPick({ ...pick, topic: v, ownTopic: "" }); }}/>`}
      ${(ownSubject || pick.topic === OTHER) && html`
        <${OwnWords} id="own-topic" label=${tr("Name of the topic", "Topic ka naam")} max="120" value=${pick.ownTopic}
          onInput=${(v) => onPick({ ...pick, ownTopic: v })}/>`}
      <div aria-live="polite">
        ${topic?.course && html`<p class="note">${tr("This course is ready. It has checked lessons, questions and interactive demos.",
          "Yeh course taiyaar hai. Isme check kiye hue lessons, sawal aur interactive demos hain.")}</p>`}
        ${!topic?.course && (topic || ownSubject || pick.topic === OTHER) && html`<p class="note">${tr(
          "AI writes this course from the topic and any notes you add. You approve the map before students see it.",
          "AI yeh course topic aur aapke notes se likhega. Students ko dikhne se pehle aap map approve karenge.")}</p>`}
      </div>
    </div>`;
}

export function TeacherStart() {
  const [name, setName] = useState("");
  const [pick, setPick] = useState(NOTHING);
  const catalog = useLoad(() => api.get("/catalog"), []);
  const [made, setMade] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const known = Object.entries(store.get("classes", {}));
  const tokens = store.get("teachers", {});

  const chosen = catalog.data && readPick(catalog.data.domains, pick);
  const submit = async (event) => {
    event.preventDefault();
    if (!chosen) return;
    setBusy(true);
    setError(null);
    try {
      const data = await api.post("/classes", { name: name.trim(), lang: getLang(), ...chosen });
      rememberTeacher(data.class_id, data.teacher_token, name.trim());
      setMade({ ...data, custom: chosen.custom });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const ready = chosen && (chosen.topic ?? catalog.data.domains[pick.domain].subjects[pick.subject].topics[pick.topic].name);
  if (made) return html`<${Created} made=${made} name=${name} custom=${made.custom}/>`;

  return html`
    <div class="screen">
      <${Says} text=${tr("Name your class, then pick a topic. Anything goes!", "Class ka naam dein, phir topic chunein. Kuch bhi chalega!")}/>
      <h1>${tr("Make a class", "Class banayein")}</h1>
      <form onSubmit=${submit}>
        <div class="field">
          <label for="class-name">${tr("Class name", "Class ka naam")}</label>
          <input id="class-name" type="text" maxlength="80" required value=${name} onInput=${(e) => setName(e.target.value)}/>
        </div>
        ${catalog.loading && html`<${Loading}/>`}
        <${ErrorNote} error=${catalog.error} retry=${catalog.reload}/>
        ${catalog.data && html`<${TopicPicker} domains=${catalog.data.domains} pick=${pick} onPick=${setPick}/>`}
        ${chosen?.custom && !catalog.data.live_ai && html`<p class="note warn">${tr(
          "Live AI is not set up on this server, so this course cannot be written yet.",
          "Is server par live AI set up nahi hai, isliye yeh course abhi nahi likha ja sakta.")}</p>`}
        <${ErrorNote} error=${error}/>
        <div class="go">
          <p>${!chosen ? tr("Pick a topic to begin", "Shuru karne ke liye topic chunein") : !name.trim() ? tr("Give your class a name", "Class ka naam likhein") : ready}</p>
          <button class="btn" disabled=${busy || !name.trim() || !chosen}>${tr("Create class", "Class banayein")}</button>
        </div>
      </form>
      ${known.length > 0 && html`
        <h2 style="margin-top:2.5rem">${tr("Your classes on this device", "Is device par aapki classes")}</h2>
        <ul class="list">${known.map(([id, className]) => html`
          <li key=${id}><a href=${`#/teacher/${id}/${tokens[id]}`}>${className}</a></li>`)}</ul>`}
    </div>`;
}
