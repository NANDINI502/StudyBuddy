import { html, render, useState, useEffect, useWhileVisible, tr, store, getLang, setLang, go } from "./lib.js";
import { api, flushUnsent, teacherApi } from "./api.js";
import { Header } from "./ui/common.js";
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

/** A student's language is saved with them, so questions come back in it. */
async function saveLanguage(lang) {
  if (store.get("student")) await api.patch("/me", { lang }).catch(() => {});
  window.dispatchEvent(new Event("langchange"));
}

function useLiveQuestion(active) {
  const [live, setLive] = useState(null);
  const check = () => active && api.get("/live").then((d) => setLive(d.live)).catch(() => {});
  useEffect(() => { check(); }, [active]);
  useWhileVisible(check, 8000);
  return active ? live : null;
}

const STUDENT_PAGES = ["start", "map", "learn", "progress", "live", "xor"];

function StudentArea({ page, arg }) {
  const [waiting, setWaiting] = useState(false);
  const live = useLiveQuestion(page === "map" || page === "learn");
  useEffect(() => { flushUnsent(); }, []);
  const links = [["#/map", tr("Map", "Map")], ["#/progress", tr("My progress", "Meri progress")]];

  return html`
    ${waiting && html`<p class="banner" role="status">${tr("Saved on this device. Sending when you are back online.",
      "Is device par save hai. Online aate hi bhej denge.")}</p>`}
    <${Header} home="#/" links=${page === "start" ? [] : links} current=${`#/${page}`} onLang=${saveLanguage}/>
    <main id="main" class=${page === "map" ? "" : "narrow"} key=${getLang()}>
      ${live && !live.answered && html`<p class="note"><b>${tr("Your teacher asked a question.", "Teacher ne ek sawal poochha hai.")}</b>
        ${" "}<a href="#/live">${tr("Answer it", "Jawab dein")}</a></p>`}
      ${page === "start" && html`<${Placement}/>`}
      ${page === "map" && html`<${MapScreen}/>`}
      ${page === "learn" && html`<${LessonScreen} key=${arg} concept=${arg} onWaiting=${setWaiting}/>`}
      ${page === "progress" && html`<${Progress}/>`}
      ${page === "live" && html`<${LiveScreen}/>`}
      ${page === "xor" && html`<${Finale}/>`}
    </main>`;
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
    </main>`;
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
    <${Header} onLang=${saveLanguage}/>
    <main id="main" class=${page === "join" || page === "teach" ? "narrow" : ""} key=${getLang()}>
      ${page === "join" ? html`<${Join}/>`
        : page === "teach" ? html`<${TeacherStart}/>`
        : page === "demo" ? html`<${Dashboard}/>`
        : html`<${Home}/>`}
    </main>`;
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
