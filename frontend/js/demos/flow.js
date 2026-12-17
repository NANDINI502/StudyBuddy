import { html, useState, useRef, tr } from "../lib.js";
import { Slider } from "../ui/common.js";
import { Frame, Node, Edge, Signal, fmt, useRunner, signColour } from "./frame.js";
import { forwardPass, squaredLoss, descentStep } from "./math.js";

// A signal moving through a 2-2-1 network, one layer at a time.

const NET = { hidden: [{ w: [1, 1], b: 0 }, { w: [-1, 1], b: 0 }], out: { w: [2, 1], b: 0 } };
const INPUTS = [2, 1];
const IN = [[60, 70], [60, 230]];
const HID = [[290, 70], [290, 230]];
const OUT = [520, 150];

export function Forward({ goal, notice }) {
  const [x, setX] = useState(INPUTS);
  const [layer, setLayer] = useState(0);
  const [speed, setSpeed] = useState(1);
  const { hidden, out } = forwardPass(x, NET);
  const duration = 700 / speed;
  const runner = useRunner(() => {
    if (layer >= 2) return false;
    setLayer(layer + 1);
  }, duration + 200);
  const reset = () => { runner.setRunning(false); setX(INPUTS); setLayer(0); };
  const state = [
    tr("The inputs are ready. Nothing has been calculated yet.", "Inputs ready hain. Abhi kuch calculate nahi hua."),
    tr(`Hidden layer: h1 = ${fmt(hidden[0].a)}, h2 = ${fmt(hidden[1].a)}.`, `Hidden layer: h1 = ${fmt(hidden[0].a)}, h2 = ${fmt(hidden[1].a)}.`),
    tr(`Output = ${fmt(out)}. The weights have not changed.`, `Output = ${fmt(out)}. Weights nahi badle.`),
  ][layer];
  const signal = (key, from, to) => html`
    <${Signal} key=${key} id=${`${x}-${layer}`} from=${from} to=${to} colour="var(--positive)" duration=${duration}/>`;

  return html`
    <${Frame} goal=${goal} notice=${notice} onReset=${reset} met=${layer === 2 && Math.abs(out - 2) < 0.01} state=${state}
      board=${html`
        <svg viewBox="0 0 580 290" ref=${runner.target} role="img" aria-label=${tr("A network with two inputs, two hidden neurons and one output", "Do inputs, do hidden neurons aur ek output wala network")}>
          ${IN.map((from, i) => HID.map((to, j) => html`
            <${Edge} key=${`${i}${j}`} from=${from} to=${to} weight=${NET.hidden[j].w[i]} label=${fmt(NET.hidden[j].w[i])} at=${i === j ? 0.5 : 0.25}/>`))}
          ${HID.map((from, j) => html`<${Edge} key=${j} from=${from} to=${OUT} weight=${NET.out.w[j]} label=${fmt(NET.out.w[j])}/>`)}
          ${layer === 1 && IN.map((from, i) => HID.map((to, j) => signal(`s${i}${j}`, from, to)))}
          ${layer === 2 && HID.map((from, j) => signal(`o${j}`, from, OUT))}
          ${IN.map((at, i) => html`<${Node} key=${i} at=${at} label=${`x${i + 1}`} value=${fmt(x[i])} colour=${signColour(x[i])}/>`)}
          ${HID.map((at, i) => html`<${Node} key=${i} at=${at} label=${`h${i + 1} (ReLU)`} value=${layer >= 1 ? fmt(hidden[i].a) : "?"}/>`)}
          <${Node} at=${OUT} label="output" value=${layer >= 2 ? fmt(out) : "?"} colour="var(--learned)" r=${36}/>
        </svg>`}>
      <div class="row" style="margin-top:1rem">
        <button type="button" class="btn" onClick=${() => { if (layer >= 2) setLayer(0); runner.setRunning(!runner.running); }}>
          ${runner.running ? "Pause" : "Play"}</button>
        <button type="button" class="btn quiet" onClick=${() => { runner.setRunning(false); setLayer((layer + 1) % 3); }}>
          ${tr("Step", "Agla step")}</button>
      </div>
      <div class="controls">
        ${[0, 1].map((i) => html`
          <${Slider} key=${i} label=${`x${i + 1}`} min="-3" max="3" step="0.5" value=${x[i]}
            onInput=${(value) => setX(x.map((old, k) => (k === i ? value : old)))}/>`)}
        <${Slider} label="Speed" min="0.5" max="2" step="0.5" value=${speed} format=${(v) => `${v}x`} onInput=${setSpeed}/>
      </div>
    <//>`;
}

// Drag predictions and watch each error square.

const TARGETS = [3, 6, 4];
const GUESSES = [5, 3, 4];
const COLUMNS = [90, 260, 430];
const UNIT = 32;
const yOf = (v) => 300 - v * UNIT;

export function Loss({ goal, notice }) {
  const [guesses, setGuesses] = useState(GUESSES);
  const svg = useRef();
  const dragging = useRef(null);
  const losses = guesses.map((g, i) => squaredLoss(g, TARGETS[i]));
  const total = losses.reduce((a, b) => a + b, 0);
  const set = (i, value) => setGuesses((old) => old.map((g, k) => (k === i ? value : g)));

  const move = (event) => {
    if (dragging.current === null) return;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.current.getScreenCTM().inverse());
    set(dragging.current, Math.max(0, Math.min(8, Math.round(((300 - point.y) / UNIT) * 10) / 10)));
  };
  const stop = () => (dragging.current = null);

  return html`
    <${Frame} goal=${goal} notice=${notice} onReset=${() => setGuesses(GUESSES)} met=${total < 1}
      state=${tr(`Losses: ${losses.map(fmt).join(", ")}. Total ${fmt(total)}.`, `Losses: ${losses.map(fmt).join(", ")}. Total ${fmt(total)}.`)}
      board=${html`
        <svg viewBox="0 0 600 340" ref=${svg} onPointerMove=${move} onPointerUp=${stop} onPointerCancel=${stop}
          role="img" aria-label=${tr("Three predictions, their targets and the squared error of each", "Teen predictions, unke targets aur har ek ka squared error")}>
          <path class="axis" d="M20 300H580"/>
          ${guesses.map((g, i) => {
            const x = COLUMNS[i], side = Math.abs(g - TARGETS[i]) * UNIT;
            const colour = signColour(g - TARGETS[i]);
            return html`
              <g key=${i}>
                <rect x=${x} y=${Math.min(yOf(g), yOf(TARGETS[i]))} width=${side} height=${side} fill=${colour} fill-opacity="0.3" stroke=${colour}/>
                <line x1=${x - 30} x2=${x + 30} y1=${yOf(TARGETS[i])} y2=${yOf(TARGETS[i])} stroke="var(--learned)" stroke-width="4"/>
                <circle cx=${x} cy=${yOf(g)} r="15" fill="var(--chalk)" style="cursor:ns-resize"
                  onPointerDown=${(e) => { dragging.current = i; svg.current.setPointerCapture(e.pointerId); }}/>
                <text class="chalk-num" x=${x} y="325" text-anchor="middle">target ${TARGETS[i]}, guess ${fmt(g)}</text>
              </g>`;
          })}
        </svg>`}>
      <div class="controls">
        ${guesses.map((g, i) => html`
          <${Slider} key=${i} label=${`Prediction ${i + 1}`} min="0" max="8" step="0.1" value=${g} onInput=${(v) => set(i, v)}/>`)}
      </div>
    <//>`;
}

// A ball on the loss curve (w - 5)^2.

const wx = (w) => 30 + ((w + 1) / 12) * 520;
const ly = (loss) => 280 - (Math.min(loss, 40) / 40) * 250;
const clampW = (w) => Math.max(-1, Math.min(11, w));
const CURVE = Array.from({ length: 121 }, (_, i) => {
  const w = -1 + i / 10;
  return `${i ? "L" : "M"}${wx(w).toFixed(1)} ${ly((w - 5) ** 2).toFixed(1)}`;
}).join("");

export function Descent({ goal, notice }) {
  const [rate, setRate] = useState(0.1);
  const [path, setPath] = useState([2]);
  const w = path[path.length - 1];
  const loss = (w - 5) ** 2;
  const offChart = w < -1 || w > 11;
  const lost = Math.abs(w - 5) > 100;

  const step = () => setPath((old) => [...old, descentStep(old[old.length - 1], rate)]);
  const runner = useRunner(() => {
    if (lost || Math.abs(w - 5) < 0.01 || path.length > 40) return false;
    step();
  }, 450);
  const reset = () => { runner.setRunning(false); setPath([2]); };
  const at = (value) => [wx(clampW(value)), ly((clampW(value) - 5) ** 2)];

  return html`
    <${Frame} goal=${goal} notice=${notice} onReset=${reset} met=${Math.abs(w - 5) < 0.1}
      state=${`Step ${path.length - 1}: w = ${fmt(w)}, loss = ${fmt(loss)}, gradient = ${fmt(2 * (w - 5))}.`
        + (offChart ? tr(" The ball has flown off the board.", " Ball board se bahar ud gayi.") : "")}
      board=${html`
        <svg viewBox="0 0 580 320" ref=${runner.target} role="img" aria-label=${tr("A ball on a valley shaped loss curve", "Valley jaisi loss curve par ek ball")}>
          <path class="axis" d="M30 280H550"/>
          <path class="curve" d=${CURVE}/>
          ${path.slice(0, -1).slice(-12).map((p, i) => html`<circle key=${i} class="guess" cx=${at(p)[0]} cy=${at(p)[1]} r="9"/>`)}
          <circle r="12" fill="var(--learned)"
            style=${`transform: translate(${at(w)[0]}px, ${at(w)[1]}px); transition: transform 350ms var(--ease)`}/>
          <line class="guess" x1=${wx(5)} x2=${wx(5)} y1="280" y2="292"/>
          <text class="chalk-num" x=${wx(5)} y="310" text-anchor="middle">w = 5</text>
          <text class="chalk-num" x=${wx(2)} y="310" text-anchor="middle">${tr("start 2", "shuru 2")}</text>
        </svg>`}>
      <div class="controls">
        <${Slider} label="Learning rate" min="0.05" max="1.2" step="0.05" value=${rate}
          onInput=${(v) => { setRate(v); reset(); }}/>
      </div>
      <div class="row">
        <button type="button" class="btn" disabled=${lost} onClick=${() => { runner.setRunning(false); step(); }}>${tr("Step", "Ek step")}</button>
        <button type="button" class="btn quiet" disabled=${lost} onClick=${() => runner.setRunning(!runner.running)}>
          ${runner.running ? "Pause" : "Play"}</button>
      </div>
    <//>`;
}
