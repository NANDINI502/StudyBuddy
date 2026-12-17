import { html, useState, tr } from "../lib.js";
import { Slider } from "../ui/common.js";
import { Frame, Node, Edge, fmt, useRunner, signColour } from "./frame.js";
import { neuron, twoLayers, ACTIVATIONS, rng, trainLine } from "./math.js";

// Sorting points: write a rule by hand, then watch a line be learned from the same points.

const POINTS = (() => {
  const random = rng(11);
  const out = [];
  while (out.length < 36) {
    const x = random() * 2 - 1, y = random() * 2 - 1;
    const side = 0.9 * x + y - 0.15;
    if (Math.abs(side) > 0.14) out.push([x, y, side > 0 ? 1 : 0]);
  }
  return out;
})();

const START = [-1.2, 0.2, 0];
const accuracy = ([a, b, c]) => POINTS.filter(([x, y, l]) => (a * x + b * y + c > 0 ? 1 : 0) === l).length;
const px = (x) => 210 + x * 170;
const py = (y) => 190 - y * 170;

function boundary([a, b, c]) {
  if (Math.abs(b) > Math.abs(a)) return [-1, 1].map((x) => [px(x), py(-(a * x + c) / b)]);
  return [-1, 1].map((y) => [px(-(b * y + c) / a), py(y)]);
}

export function Sorting({ goal, notice }) {
  const [tilt, setTilt] = useState(0);
  const [height, setHeight] = useState(0);
  const [learned, setLearned] = useState(null);
  const [rounds, setRounds] = useState(0);
  const model = learned ?? [-tilt, 1, -height];
  const right = accuracy(model);

  const runner = useRunner(() => {
    let next = learned;
    for (let i = 0; i < 4; i++) next = trainLine(next, POINTS, 1.5);
    setLearned(next);
    setRounds((n) => n + 4);
    return rounds < 400 && accuracy(next) < POINTS.length;
  }, 40);

  const byHand = (set) => (value) => { runner.setRunning(false); setLearned(null); set(value); };
  const reset = () => { runner.setRunning(false); setLearned(null); setRounds(0); setTilt(0); setHeight(0); };
  const [[x1, y1], [x2, y2]] = boundary(model);

  return html`
    <${Frame} goal=${goal} notice=${notice} onReset=${reset} met=${learned && right === POINTS.length}
      state=${learned
        ? tr(`The network's line sorts ${right} of ${POINTS.length} points after ${rounds} rounds.`,
             `${rounds} rounds ke baad network ki line ne ${POINTS.length} mein se ${right} points sahi baante.`)
        : tr(`Your rule sorts ${right} of ${POINTS.length} points correctly.`,
             `Aapke rule ne ${POINTS.length} mein se ${right} points sahi baante.`)}
      board=${html`
        <svg viewBox="30 10 360 360" ref=${runner.target} role="img"
          aria-label=${tr("Blue circles and orange squares with a dividing line", "Blue circles, orange squares aur unhe baantne wali line")}>
          <clipPath id="sort-area"><rect x="40" y="20" width="340" height="340"/></clipPath>
          <rect x="40" y="20" width="340" height="340" class="axis"/>
          <line clip-path="url(#sort-area)" x1=${x1} y1=${y1} x2=${x2} y2=${y2} stroke-width="4"
            stroke=${learned ? "var(--learned)" : "var(--chalk)"} stroke-dasharray=${learned ? null : "8 6"}/>
          ${POINTS.map(([x, y, label], i) => label
            ? html`<circle key=${i} cx=${px(x)} cy=${py(y)} r="7" class="dot-pos"/>`
            : html`<rect key=${i} x=${px(x) - 6} y=${py(y) - 6} width="12" height="12" class="dot-neg"/>`)}
        </svg>`}>
      <div class="controls">
        <${Slider} label=${tr("Your rule: tilt", "Aapka rule: tilt")} min="-2" max="2" step="0.1" value=${tilt} onInput=${byHand(setTilt)}/>
        <${Slider} label=${tr("Your rule: height", "Aapka rule: height")} min="-1" max="1" step="0.05" value=${height} onInput=${byHand(setHeight)}/>
      </div>
      <p><button type="button" class="btn" disabled=${runner.running}
        onClick=${() => { setLearned(START); setRounds(0); runner.setRunning(true); }}>
        ${tr("Let the network learn", "Network ko seekhne dein")}</button></p>
    <//>`;
}

// One neuron.

const NEURON = { x1: 0.5, x2: -1, w1: 0.6, w2: 0.2, b: 0.1 };

export function Neuron({ goal, notice }) {
  const [v, setV] = useState(NEURON);
  const out = neuron([v.x1, v.x2], [v.w1, v.w2], v.b);
  const inA = [70, 70], inB = [70, 230], body = [310, 150], exit = [500, 150];
  const sum = `${fmt(v.w1)} x ${fmt(v.x1)} + ${fmt(v.w2)} x ${fmt(v.x2)} + ${fmt(v.b)}`;

  return html`
    <${Frame} goal=${goal} notice=${notice} onReset=${() => setV(NEURON)} met=${Math.abs(out - 1) < 0.051}
      state=${`${sum} = ${fmt(out)}`}
      board=${html`
        <svg viewBox="0 0 560 290" role="img" aria-label=${tr(`A neuron with two inputs, output ${fmt(out)}`, `Do inputs wala neuron, output ${fmt(out)}`)}>
          <${Edge} from=${inA} to=${body} weight=${v.w1} label=${`w1 = ${fmt(v.w1)}`}/>
          <${Edge} from=${inB} to=${body} weight=${v.w2} label=${`w2 = ${fmt(v.w2)}`}/>
          <${Edge} from=${body} to=${exit} weight=${out}/>
          <${Node} at=${inA} label="x1" value=${fmt(v.x1)} colour=${signColour(v.x1)}/>
          <${Node} at=${inB} label="x2" value=${fmt(v.x2)} colour=${signColour(v.x2)}/>
          <${Node} at=${body} label=${`bias ${fmt(v.b)}`} value="+" r=${38}/>
          <${Node} at=${exit} label="output" value=${fmt(out)} colour="var(--learned)" r=${36}/>
        </svg>`}>
      <div class="controls">
        ${[["x1", "x1"], ["x2", "x2"], ["w1", "w1"], ["w2", "w2"], ["b", "bias"]].map(([key, label]) => html`
          <${Slider} key=${key} label=${label} min="-2" max="2" step="0.1" value=${v[key]}
            onInput=${(value) => setV({ ...v, [key]: value })}/>`)}
      </div>
    <//>`;
}

// Activation functions.

const LAYERS = { w: 1.5, b: 0, v: 1, c: 0, x: 0.2 };

function plot(fn, { left, top, width, height, ys }) {
  const toX = (x) => left + ((x + 4) / 8) * width;
  const toY = (y) => top + height / 2 - (Math.max(-ys, Math.min(ys, y)) / ys) * (height / 2);
  const d = Array.from({ length: 121 }, (_, i) => {
    const x = -4 + i / 15;
    return `${i ? "L" : "M"}${toX(x).toFixed(1)} ${toY(fn(x)).toFixed(1)}`;
  }).join("");
  return { d, toX, toY };
}

export function Activation({ goal, notice }) {
  const [v, setV] = useState(LAYERS);
  const [kind, setKind] = useState("sigmoid");
  const [on, setOn] = useState(true);
  const active = ACTIVATIONS[kind];
  const one = plot(active, { left: 20, top: 40, width: 250, height: 220, ys: 2 });
  const both = plot((x) => twoLayers(x, v, on ? kind : null), { left: 310, top: 40, width: 250, height: 220, ys: 3 });
  const z = v.w * v.x + v.b;
  const y = twoLayers(v.x, v, on ? kind : null);
  const reset = () => { setV(LAYERS); setKind("sigmoid"); setOn(true); };

  return html`
    <${Frame} goal=${goal} notice=${notice} onReset=${reset} met=${!on}
      state=${on
        ? tr(`${kind}(${fmt(v.x)}) is ${active(v.x).toFixed(3)}. The two layers give ${fmt(y)}.`,
             `${kind}(${fmt(v.x)}) = ${active(v.x).toFixed(3)}. Do layers ka output ${fmt(y)} hai.`)
        : tr(`No activation: the two layers are one straight line with slope ${fmt(v.v * v.w)}.`,
             `Activation band: do layers ek seedhi line hain jiska slope ${fmt(v.v * v.w)} hai.`)}
      board=${html`
        <svg viewBox="0 0 580 290" role="img" aria-label=${tr("The activation curve, and the output of two layers", "Activation curve aur do layers ka output")}>
          <text class="chalk-text" x="145" y="24" text-anchor="middle">${kind}</text>
          <text class="chalk-text" x="435" y="24" text-anchor="middle">${tr("two layers together", "do layers milkar")}</text>
          <path class="axis" d="M20 150H270M145 40V260M310 150H560M435 40V260"/>
          <path class="curve" d=${one.d}/>
          <circle cx=${one.toX(v.x)} cy=${one.toY(active(v.x))} r="8" fill="var(--learned)"/>
          <path class="curve" d=${both.d} style=${on ? "" : "stroke:var(--negative)"}/>
          <circle cx=${both.toX(v.x)} cy=${both.toY(y)} r="8" fill="var(--learned)"/>
          <text class="chalk-num" x="145" y="282" text-anchor="middle">x = ${fmt(v.x)}</text>
          <text class="chalk-num" x="435" y="282" text-anchor="middle">z = ${fmt(z)}, y = ${fmt(y)}</text>
        </svg>`}>
      <div class="row" role="group" aria-label="Activation" style="margin-top:1rem">
        ${Object.keys(ACTIVATIONS).map((name) => html`
          <button type="button" key=${name} class=${`btn ${kind === name ? "" : "quiet"}`}
            aria-pressed=${String(kind === name)} onClick=${() => setKind(name)}>${name}</button>`)}
        <button type="button" role="switch" aria-checked=${String(on)} class="btn quiet" onClick=${() => setOn(!on)}>
          ${on ? "Activation: on" : "Activation: off"}</button>
      </div>
      <div class="controls">
        ${[["x", "input x", 4], ["w", "weight 1", 3], ["b", "bias 1", 3], ["v", "weight 2", 3], ["c", "bias 2", 3]]
          .map(([key, label, range]) => html`
            <${Slider} key=${key} label=${label} min=${-range} max=${range} step="0.1" value=${v[key]}
              onInput=${(value) => setV({ ...v, [key]: value })}/>`)}
      </div>
    <//>`;
}
