import { html, useState, store, tr, go, getLang } from "../lib.js";
import { api } from "../api.js";
import { ErrorNote } from "../ui/common.js";
import { Buddy, Says } from "../ui/buddy.js";
import { Signal } from "../demos/frame.js";
import { sigmoid } from "../demos/math.js";

// The small network on the home page is a real neuron: switching inputs changes what it says.

const INPUTS = [[50, 50], [50, 160], [50, 270]];
const WEIGHTS = [2.2, -1.6, 1.4];
const BODY = [260, 160];
const OUT = [395, 160];

function TinyNeuron() {
  const [on, setOn] = useState([1, 0, 1]);
  const [turn, setTurn] = useState(0);
  const out = sigmoid(on.reduce((sum, x, i) => sum + x * WEIGHTS[i], -1.2));
  const flip = (i) => { setOn(on.map((x, k) => (k === i ? 1 - x : x))); setTurn(turn + 1); };
  const press = (i) => (event) => {
    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); flip(i); }
  };

  return html`
    <div class="board">
      <svg viewBox="0 0 450 345" role="group" aria-label=${tr("A small neuron you can switch", "Ek chhota neuron jise aap switch kar sakte hain")}>
        ${INPUTS.map(([x, y], i) => html`
          <line key=${i} x1=${x} y1=${y} x2=${BODY[0]} y2=${BODY[1]} stroke=${WEIGHTS[i] > 0 ? "var(--positive)" : "var(--negative)"}
            stroke-width=${Math.abs(WEIGHTS[i]) * 3} opacity=${on[i] ? 0.95 : 0.2}/>`)}
        <line x1=${BODY[0]} y1=${BODY[1]} x2=${OUT[0]} y2=${OUT[1]} stroke="var(--orange)" stroke-width=${2 + out * 8}/>
        ${INPUTS.map((from, i) => on[i] ? html`
          <${Signal} key=${i} id=${turn} from=${from} to=${BODY} colour="var(--chalk)" duration=${650}/>` : null)}
        ${INPUTS.map(([x, y], i) => html`
          <g key=${i} role="switch" tabindex="0" aria-checked=${String(Boolean(on[i]))} aria-label=${`Input ${i + 1}`}
            style="cursor:pointer" onClick=${() => flip(i)} onKeyDown=${press(i)}>
            <circle cx=${x} cy=${y} r="30" fill=${on[i] ? "var(--mint)" : "var(--board)"} stroke="var(--learned)" stroke-width="2.5"/>
            <text class="chalk-num" x=${x} y=${y + 6} text-anchor="middle" style=${on[i] ? "fill:var(--dark)" : ""}>${on[i]}</text>
          </g>`)}
        <circle cx=${BODY[0]} cy=${BODY[1]} r="34" fill="var(--board-raised)" stroke="var(--chalk)" stroke-width="2.5"/>
        <text class="chalk-num" x=${BODY[0]} y=${BODY[1] + 6} text-anchor="middle">+</text>
        <clipPath id="hero-glass"><circle cx=${OUT[0]} cy=${OUT[1]} r="35"/></clipPath>
        <circle cx=${OUT[0]} cy=${OUT[1]} r="38" fill="var(--board)" stroke="var(--orange)" stroke-width="3"/>
        <g clip-path="url(#hero-glass)">
          <rect x=${OUT[0] - 36} y=${OUT[1] - 35} width="72" height="70" fill="var(--butter)"
            style=${`transform: translateY(${(1 - out) * 70}px); transition: transform 500ms var(--ease) 450ms`}/>
        </g>
        <text class="chalk-text" x=${OUT[0]} y=${OUT[1] + 66} text-anchor="middle">${out.toFixed(2)}</text>
        <text class="chalk-text" x="225" y="330" text-anchor="middle">${tr("Tap the inputs", "Inputs par tap karein")}</text>
      </svg>
    </div>`;
}

export function Home() {
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [chosen, setChosen] = useState(false);
  const returning = store.get("student");

  const tryNow = async () => {
    setBusy(true);
    setChosen(true);
    try {
      const { token } = await api.post("/try");
      store.set("student", token);
      await api.patch("/me", { lang: getLang() });
      go("#/start");
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };

  return html`
    <div class="screen">
      <div class="hero">
        <div>
          <h1>${tr(html`Hi, I'm Buddy.<br/>Let's learn <span>anything</span> together.`,
                   html`Hi, main Buddy hoon.<br/>Chalo <span>kuch bhi</span> seekhte hain.`)}</h1>
          <p class="lede">${tr("I find out what you already know, explain it your way, and cheer when it clicks.",
            "Pehle dekhta hoon aapko kya aata hai, phir aapke tareeke se samjhata hoon. Samajh aaya to khushi bhi manata hoon.")}</p>
          <div class="row">
            ${returning && html`<a class="btn" href="#/map">${tr("Continue learning", "Padhai jaari rakhein")}</a>`}
            <a class=${`btn ${returning ? "quiet" : ""}`} href="#/join">${tr("Join a class", "Class join karein")}</a>
            <a class="btn quiet" href="#/teach">${tr("I'm a teacher", "Main teacher hoon")}</a>
          </div>
          <div class="chips">
            <button class="chip sky" disabled=${busy} onClick=${tryNow}>${tr("Try neural networks now", "Neural networks abhi try karein")}</button>
            <a class="chip mint" href="#/demo">${tr("See a demo class as a teacher", "Teacher ki tarah demo class dekhein")}</a>
          </div>
          <${ErrorNote} error=${error}/>
        </div>
        <div class="stage" aria-hidden="true">
          <i class="orb o1"></i><i class="orb o2"></i><i class="orb o3"></i>
          <${Buddy} mood=${chosen ? "wow" : null}/>
          <div class="bubble" key=${String(chosen)}>${chosen ? tr("Ooh, good choice!", "Waah, achhi choice!")
            : returning ? tr("Welcome back! Ready to learn?", "Wapas aaye! Seekhne ko ready?")
            : tr("Hey there! What shall we learn today?", "Kya seekhna hai aaj?")}</div>
        </div>
      </div>
      <div class="how">
        <div class="mint"><b aria-hidden="true">1</b><h2>${tr("Join your class", "Apni class join karein")}</h2>
          <p>${tr("A class code and a nickname are all you need.", "Bas class code aur ek nickname chahiye.")}</p></div>
        <div class="sky"><b aria-hidden="true">2</b><h2>${tr("A few quick questions", "Kuch chhote sawal")}</h2>
          <p>${tr("So Buddy knows where you're starting from.", "Taaki Buddy jaan le ki aap kahan se shuru kar rahe hain.")}</p></div>
        <div class="butter"><b aria-hidden="true">3</b><h2>${tr("Learn and play", "Seekhein aur khelein")}</h2>
          <p>${tr("Explanations at your level, hints when you're stuck, honest feedback.", "Aapke level ki explanation, atakne par hint, aur sachcha feedback.")}</p></div>
      </div>
      <section class="taste">
        <div><h2>${tr("This is one neuron", "Yeh ek neuron hai")}</h2>
          <p>${tr("It adds up its inputs and decides how strongly to react. Switch them on and off and watch the glass fill.",
            "Yeh apne inputs jodta hai aur tay karta hai ki kitna react karna hai. Unhe on-off karke dekhein ki glass kaise bharta hai.")}</p></div>
        <${TinyNeuron}/>
      </section>
    </div>`;
}

export function Join() {
  const [returning, setReturning] = useState(false);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [resume, setResume] = useState("");
  const [resumeCode, setResumeCode] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const data = returning
        ? await api.post("/resume", { code: code.trim(), resume_code: resume.trim() })
        : await api.post("/join", { code: code.trim(), nickname: name.trim() });
      store.set("student", data.token);
      if (returning) return go("#/map");
      await api.patch("/me", { lang: getLang() });
      setResumeCode(data.resume_code);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  if (resumeCode) {
    return html`
      <div class="screen sheet-surface">
        <${Says} text=${tr("Nice to meet you! Write this down first.", "Milkar achha laga! Pehle ise likh lein.")}/>
        <h1>${tr("Save your resume code", "Apna resume code save karein")}</h1>
        <p class="big-code">${resumeCode}</p>
        <p>${tr("You need it to continue on another phone or computer. It is shown only now.",
                "Dusre phone ya computer par aage badhne ke liye yeh chahiye. Yeh sirf abhi dikhega.")}</p>
        <a class="btn" href="#/start">${tr("I have saved it", "Maine save kar liya")}</a>
      </div>`;
  }

  return html`
    <form class="screen sheet-surface" onSubmit=${submit}>
      <${Says} text=${tr("Got a code from your teacher? Type it in.", "Teacher ne code diya hai? Yahan likhein.")}/>
      <h1>${returning ? tr("Continue where you left off", "Jahan chhoda tha wahin se") : tr("Join a class", "Class join karein")}</h1>
      <div class="field">
        <label for="code">${tr("Class code", "Class code")}</label>
        <input id="code" class="code" type="text" maxlength="5" autocomplete="off" required value=${code} onInput=${(e) => setCode(e.target.value)}/>
      </div>
      ${returning
        ? html`
          <div class="field">
            <label for="resume">${tr("Resume code", "Resume code")}</label>
            <input id="resume" class="code" type="text" maxlength="8" autocomplete="off" required value=${resume} onInput=${(e) => setResume(e.target.value)}/>
          </div>`
        : html`
          <div class="field">
            <label for="name">${tr("Nickname", "Nickname")}</label>
            <input id="name" type="text" maxlength="30" autocomplete="off" required value=${name} onInput=${(e) => setName(e.target.value)}/>
            <span class="small muted">${tr("Use a nickname, not your full name. Your teacher can see your answers and progress.",
              "Poora naam nahi, nickname likhein. Aapke teacher aapke jawab aur progress dekh sakte hain.")}</span>
          </div>`}
      <${ErrorNote} error=${error}/>
      <div class="row">
        <button class="btn" disabled=${busy}>${returning ? tr("Continue", "Aage badhein") : tr("Join", "Join karein")}</button>
        <button type="button" class="btn plain" onClick=${() => { setReturning(!returning); setError(null); }}>
          ${returning ? tr("I'm new here", "Main naya hoon") : tr("I have a resume code", "Mere paas resume code hai")}</button>
      </div>
    </form>`;
}
