import { html, render, useState, useEffect, useWhileVisible, tr, store, getLang, setLang, go } from "./lib.js";
import { api, flushUnsent, teacherApi } from "./api.js";
import { Header } from "./ui/common.js";
import { Pal } from "./ui/buddy.js";
import { Home, Join } from "./student/home.js";
import { Placement } from "./student/placement.js";
import { MapScreen, Progress, LiveScreen, Finale } from "./student/overview.js";
import { LessonScreen } from "./student/lesson.js";
import { TeacherStart, rememberTeacher } from "./teacher/start.js";
import { Dashboard } from "./teacher/dashboard.js";
import { LiveTool, ContentTool, WorksheetTool, Present } from "./teacher/tools.js";
import { CourseTool } from "./teacher/course.js";

const readRoute = () => location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);

function useRoute() {
  const [parts, setParts] = useState(readRoute);
  const [, redraw] = useState(0);
  useEffect(() => {
    const move = () => { setParts(readRoute()); };
    const relabel = () => redraw((n) => n + 1);
    addEventListener("hashchange", move);
    addEventListener("langchange", relabel);
    return () => { removeEventListener("hashchange", move); removeEventListener("langchange", relabel); };
  }, []);
  return parts;
}

/** A student's language is saved with them first, so whatever loads next already comes back in it. */
async function saveLanguage(lang) {
  if (store.get("student")) await api.patch("/me", { lang }).catch(() => {});
  setLang(lang);
}

function useLiveQuestion(active) {
  const [live, setLive] = useState(null);
  const check = () => active && api.get("/live").then((d) => setLive(d.live)).catch(() => {});
  useEffect(() => { check(); }, [active]);
  useWhileVisible(check, 8000);
  return active ? live : null;
}

const STUDENT_PAGES = ["start", "map", "learn", "progress", "live", "xor"];

const TIPS = () => ({
  start: [tr("Be honest. Starting easy is totally fine.", "Sach sach batayein. Aasaan se shuru karna bilkul theek hai.")],
  map: [tr("You can open any circle, in any order.", "Koi bhi circle khol sakte hain, kisi bhi order mein."),
    tr("Come back tomorrow and try again. It sticks better.", "Kal phir aana. Aise zyada yaad rehta hai.")],
  learn: [tr("Stuck? Try another explanation, or ask me.", "Atak gaye? Dusri explanation dekhein, ya mujhse poochhein."),
    tr("Try saying the idea out loud in your own words.", "Idea ko apne shabdon mein bol kar dekhein."),
    tr("Read every option before you pick.", "Chunne se pehle har option padhein.")],
  other: [tr("Mistakes show you exactly what to practise next.", "Galtiyan batati hain ki aage kya practice karna hai.")],
  teacher: [tr("Two wrong answers with the same idea behind them are worth a minute of class time.", "Ek hi soch wale do galat jawab dikhein to class mein ek minute dena banta hai."),
    tr("A live question is a quick way to see what everyone thinks.", "Live question se jaldi pata chalta hai ki sab kya soch rahe hain.")],
  visitor: [tr("Hi! I'm right here if you need me.", "Hi! Zaroorat ho to main yahin hoon.")],
});

function StudentArea({ page, arg }) {
  const [waiting, setWaiting] = useState(false);
  const live = useLiveQuestion(page === "map" || page === "learn");
  useEffect(() => { flushUnsent(); }, []);
  const links = [["#/map", tr("Map", "Map")], ["#/progress", tr("My progress", "Meri progress")]];

  return html`
    ${waiting && html`<p class="banner" role="status">${tr("Saved on this device. Sending when you are back online.",
      "Is device par save hai. Online aate hi bhej denge.")}</p>`}
    <${Header} home="#/" links=${page === "start" ? [] : links} current=${`#/${page}`} step=${1} onLang=${saveLanguage}/>
    <main id="main" class=${page === "map" ? "" : "narrow"} key=${getLang()}>
      ${live && !live.answered && html`<p class="note"><b>${tr("Your teacher asked a question.", "Teacher ne ek sawal poochha hai.")}</b>
        ${" "}<a href="#/live">${tr("Answer it", "Jawab dein")}</a></p>`}
      ${page === "start" && html`<${Placement}/>`}
      ${page === "map" && html`<${MapScreen}/>`}
      ${page === "learn" && html`<${LessonScreen} key=${arg} concept=${arg} onWaiting=${setWaiting}/>`}
      ${page === "progress" && html`<${Progress}/>`}
      ${page === "live" && html`<${LiveScreen}/>`}
      ${page === "xor" && html`<${Finale}/>`}
    </main>
    <${Pal} tips=${TIPS()[page] ?? TIPS().other}/>`;
}

function TeacherArea({ classId, token, page, arg }) {
  if (token) rememberTeacher(classId, token);
  const base = `#/teacher/${classId}/${token}`;
  const [custom, setCustom] = useState(false);
  useEffect(() => {
    teacherApi(classId).get().then((board) => {
      rememberTeacher(classId, token, board.class.name);
      setCustom(!board.class.builtin);
    }).catch(() => {});
  }, [classId]);

  const links = [
    [base, tr("Class", "Class")],
    [`${base}/live`, tr("Ask the class", "Class se poochhein")],
    [`${base}/content`, tr("Lessons", "Lessons")],
    [`${base}/worksheets`, tr("Worksheets", "Worksheets")],
    custom ? [`${base}/course`, tr("Course", "Course")] : [`${base}/present`, tr("Projector", "Projector")],
  ];
  if (page === "present") return html`<main id="main"><${Present} classId=${classId} concept=${arg} base=${base}/></main>`;

  return html`
    <${Header} home="#/teach" links=${links} current=${page ? `${base}/${page}` : base}/>
    <main id="main" key=${getLang()}>
      ${!page && html`<${Dashboard} classId=${classId} base=${base}/>`}
      ${page === "live" && html`<${LiveTool} classId=${classId}/>`}
      ${page === "content" && html`<${ContentTool} classId=${classId}/>`}
      ${page === "worksheets" && html`<${WorksheetTool} classId=${classId}/>`}
      ${page === "course" && html`<${CourseTool} classId=${classId}/>`}
    </main>
    <${Pal} tips=${TIPS().teacher}/>`;
}

function App() {
  const [page = "", a, b, c] = useRoute();
  useEffect(() => { scrollTo(0, 0); }, [page, a]);

  if (page === "teacher" && a) return html`<${TeacherArea} key=${a} classId=${a} token=${b} page=${c} arg=${readRoute()[4]}/>`;
  if (STUDENT_PAGES.includes(page)) {
    if (!store.get("student")) { go("#/"); return null; }
    return html`<${StudentArea} page=${page} arg=${a}/>`;
  }
  return html`
    <${Header} step=${["teach", "demo"].includes(page) ? undefined : 0} onLang=${saveLanguage}/>
    <main id="main" class=${page === "join" || page === "teach" ? "narrow" : ""} key=${getLang()}>
      ${page === "join" ? html`<${Join}/>`
        : page === "teach" ? html`<${TeacherStart}/>`
        : page === "demo" ? html`<${Dashboard}/>`
        : html`<${Home}/>`}
    </main>
    ${["join", "teach", "demo"].includes(page) && html`<${Pal} tips=${TIPS()[page === "join" ? "visitor" : "teacher"]}/>`}`;
}

setLang(getLang());
render(html`<${App}/>`, document.getElementById("app"));

// The hash is the router, so the skip link moves focus itself.
document.querySelector(".skip").addEventListener("click", (event) => {
  event.preventDefault();
  const main = document.getElementById("main");
  main.tabIndex = -1;
  main.focus();
});
