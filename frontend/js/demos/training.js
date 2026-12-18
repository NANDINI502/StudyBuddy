import { html, useState, useEffect, useRef, useMemo, tr } from "../lib.js";
import { Slider } from "../ui/common.js";
import { Frame, Node, Edge, Signal, fmt, useRunner } from "./frame.js";
import {
  backprop, noisyCurve, fitPolynomial, meanSquared, rng, xorNetwork, xorPredict, xorTrain, xorSolved, XOR,
} from "./math.js";

// Forward in blue, blame back in orange, then one step.

const CHAIN = { x: 2, w1: 0.5, w2: 1.5, target: 1 };
const RATE = 0.05;
const X = [55, 150], H = [235, 150], Y = [415, 150], L = [540, 150];

export function Backward({ goal, notice }) {
  const [weights, setWeights] = useState({ w1: CHAIN.w1, w2: CHAIN.w2 });
  const [stage, setStage] = useState(0); // 0 forward, 1 blame at output, 2 w2, 3 w1
  const [steps, setSteps] = useState(0);
  const pass = backprop({ ...CHAIN, ...weights });
  const reset = () => { setWeights({ w1: CHAIN.w1, w2: CHAIN.w2 }); setStage(0); setSteps(0); };
  const update = () => {
    setWeights({ w1: weights.w1 - RATE * pass.dw1, w2: weights.w2 - RATE * pass.dw2 });
    setStage(0);
    setSteps(steps + 1);
  };
  const forward = `Forward: h = ${fmt(pass.h)}, output = ${fmt(pass.y)} (${pass.y.toFixed(3)}), loss = ${pass.loss.toFixed(3)}.`;
  const state = [
    forward,
    tr(`Blame at the output: ${fmt(pass.dy)}.`, `Output par blame: ${fmt(pass.dy)}.`),
    tr(`Gradient for w2: ${fmt(pass.dw2)}. Blame reaching h: ${fmt(pass.dh)}.`, `w2 ka gradient: ${fmt(pass.dw2)}. h tak pahuncha blame: ${fmt(pass.dh)}.`),
    tr(`Gradient for w1: ${fmt(pass.dw1)}. No weight has moved yet.`, `w1 ka gradient: ${fmt(pass.dw1)}. Abhi koi weight nahi hila.`),
  ][stage];
  const back = (from, to) => html`<${Signal} key=${`${steps}-${stage}`} id=${`${steps}-${stage}`} from=${from} to=${to} colour="var(--negative)" duration=${700}/>`;
  const blame = (x, y, text) => html`<text class="chalk-num" style="fill:var(--negative)" x=${x} y=${y} text-anchor="middle">${text}</text>`;

  return html`
    <${Frame} goal=${goal} notice=${notice} onReset=${reset} met=${steps > 0} state=${state}
      board=${html`
        <svg viewBox="0 0 600 260" role="img" aria-label=${tr("A chain from input to hidden value to output to loss", "Input se hidden, output aur loss tak ki chain")}>
          <${Edge} from=${X} to=${H} weight=${weights.w1} label=${`w1 = ${fmt(weights.w1)}`}/>
          <${Edge} from=${H} to=${Y} weight=${weights.w2} label=${`w2 = ${fmt(weights.w2)}`}/>
          <line class="guess" x1=${Y[0]} y1=${Y[1]} x2=${L[0]} y2=${L[1]}/>
          ${stage === 1 && back(L, Y)}
          ${stage === 2 && back(Y, H)}
          ${stage === 3 && back(H, X)}
          <${Node} at=${X} label="x" value=${CHAIN.x} colour="var(--positive)"/>
          <${Node} at=${H} label="h" value=${fmt(pass.h)} colour="var(--positive)"/>
          <${Node} at=${Y} label="output" value=${fmt(pass.y)} colour="var(--positive)"/>
          <${Node} at=${L} label="loss" value=${fmt(pass.loss)}/>
          <text class="chalk-num" x=${L[0]} y="215" text-anchor="middle">target ${CHAIN.target}</text>
          ${stage >= 1 && blame(Y[0], 215, fmt(pass.dy))}
          ${stage >= 2 && blame((H[0] + Y[0]) / 2, 190, `grad w2 ${fmt(pass.dw2)}`)}
          ${stage >= 3 && blame((X[0] + H[0]) / 2, 190, `grad w1 ${fmt(pass.dw1)}`)}
        </svg>`}>
      <div class="row" style="margin-top:1rem">
        <button type="button" class="btn" disabled=${stage === 3} onClick=${() => setStage(stage + 1)}>${tr("Send blame back", "Blame peeche bhejein")}</button>
        <button type="button" class="btn quiet" disabled=${stage !== 3} onClick=${update}>${tr(`Take one step (rate ${RATE})`, `Ek step lein (rate ${RATE})`)}</button>
      </div>
    <//>`;
}

// Fit noisy points. The test points stay hidden until the student has guessed.

const DATA = noisyCurve(7);
const FITS = Array.from({ length: 10 }, (_, i) => {
  const model = fitPolynomial(DATA.train, i + 1);
  return { model, train: meanSquared(model, DATA.train), test: meanSquared(model, DATA.test) };
});
const fx = (x) => 30 + ((x + 1) / 2) * 320;
const fy = (y) => 150 - Math.max(-1.35, Math.min(1.35, y)) * 100;
const errorY = (e) => 270 - (Math.min(e, 0.3) / 0.3) * 230;
const errorX = (d) => 390 + ((d - 1) / 9) * 170;

export function Overfit({ goal, notice }) {
  const [degree, setDegree] = useState(1);
  const [guess, setGuess] = useState(0.05);
  const [revealed, setRevealed] = useState(false);
  const fit = FITS[degree - 1];
  const curve = Array.from({ length: 161 }, (_, i) => {
    const x = -1 + i / 80;
    return `${i ? "L" : "M"}${fx(x).toFixed(1)} ${fy(fit.model(x)).toFixed(1)}`;
  }).join("");
  const line = (key) => FITS.map((f, i) => `${i ? "L" : "M"}${errorX(i + 1)} ${errorY(f[key])}`).join("");
  const reset = () => { setDegree(1); setGuess(0.05); setRevealed(false); };

  return html`
    <${Frame} goal=${goal} notice=${notice} onReset=${reset} met=${revealed}
      state=${revealed
        ? tr(`Flexibility ${degree}: training error ${fit.train.toFixed(3)}, test error ${fit.test.toFixed(3)}. You guessed ${guess.toFixed(3)}.`,
             `Flexibility ${degree}: training error ${fit.train.toFixed(3)}, test error ${fit.test.toFixed(3)}. Aapka andaaza ${guess.toFixed(3)} tha.`)
        : tr(`Flexibility ${degree}: training error ${fit.train.toFixed(3)}. Test points are hidden.`,
             `Flexibility ${degree}: training error ${fit.train.toFixed(3)}. Test points chhupe hain.`)}
      board=${html`
        <svg viewBox="0 0 580 300" role="img" aria-label=${tr("Noisy points with a fitted curve, and an error chart", "Noisy points, fit ki hui curve aur error chart")}>
          <path class="curve" d=${curve}/>
          ${DATA.train.map(([x, y], i) => html`<circle key=${i} cx=${fx(x)} cy=${fy(y)} r="6" class="dot-pos"/>`)}
          ${revealed && DATA.test.map(([x, y], i) => html`<rect key=${i} x=${fx(x) - 5} y=${fy(y) - 5} width="10" height="10" class="dot-neg"/>`)}
          <path class="axis" d="M390 40V270H560"/>
          <path d=${line("train")} fill="none" stroke="var(--positive)" stroke-width="3"/>
          ${revealed && html`<path d=${line("test")} fill="none" stroke="var(--negative)" stroke-width="3"/>`}
          <line class="guess" x1="390" x2="560" y1=${errorY(guess)} y2=${errorY(guess)}/>
          <line class="axis" x1=${errorX(degree)} x2=${errorX(degree)} y1="40" y2="270"/>
          <text class="chalk-text" x="390" y="26">error</text>
          <text class="chalk-text" x="475" y="292" text-anchor="middle">flexibility</text>
        </svg>`}>
      <div class="controls">
        <${Slider} label="Flexibility" min="1" max="10" step="1" value=${degree} onInput=${setDegree}/>
        ${!revealed && html`
          <${Slider} label=${tr("Your guess for test error", "Test error ka aapka andaaza")} min="0" max="0.3" step="0.005"
            value=${guess} format=${(v) => v.toFixed(3)} onInput=${setGuess}/>`}
      </div>
      ${!revealed && html`<p><button type="button" class="btn" onClick=${() => setRevealed(true)}>${tr("Reveal the test points", "Test points dikhayein")}</button></p>`}
    <//>`;
}

// Train a real network on XOR.

const SIZE = 48;
const LOW = [163, 74, 0];
const HIGH = [31, 95, 191];

function paint(area, points, net) {
  const context = area.getContext("2d");
  const image = context.createImageData(SIZE, SIZE);
  for (let row = 0; row < SIZE; row++) {
    for (let col = 0; col < SIZE; col++) {
      const x = -0.25 + (1.5 * col) / (SIZE - 1);
      const y = 1.25 - (1.5 * row) / (SIZE - 1);
      const p = xorPredict(net, x, y).y;
      const at = (row * SIZE + col) * 4;
      for (let c = 0; c < 3; c++) image.data[at + c] = LOW[c] + (HIGH[c] - LOW[c]) * p;
      image.data[at + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);

  const marks = points.getContext("2d");
  marks.clearRect(0, 0, 384, 384);
  marks.lineWidth = 3;
  marks.strokeStyle = "#fffaf6";
  for (const [x, y, target] of XOR) {
    const px = ((x + 0.25) / 1.5) * 384, py = ((1.25 - y) / 1.5) * 384;
    marks.fillStyle = target ? "#8cc8ff" : "#ffb27a";
    marks.beginPath();
    if (target) marks.arc(px, py, 15, 0, 2 * Math.PI);
    else marks.rect(px - 14, py - 14, 28, 28);
    marks.fill();
    marks.stroke();
  }
}

export function Xor() {
  const [hidden, setHidden] = useState(2);
  const [seed, setSeed] = useState(1);
  const [steps, setSteps] = useState(0);
  const net = useMemo(() => xorNetwork(hidden, rng(seed * 7919 + hidden)), [hidden, seed]);
  const area = useRef();
  const points = useRef();
  const count = useRef(0);
  const draw = () => area.current && paint(area.current, points.current, net);

  const runner = useRunner(() => {
    for (let i = 0; i < 20; i++) xorTrain(net);
    count.current += 20;
    setSteps(count.current);
    draw();
    return count.current < 2000;
  });
  useEffect(() => { runner.setRunning(false); count.current = 0; setSteps(0); draw(); }, [net]);

  const right = XOR.filter(([x, y, t]) => Math.abs(xorPredict(net, x, y).y - t) < 0.5).length;
  const stuck = steps >= 2000 && !xorSolved(net);

  return html`
    <${Frame} goal=${tr("Train the network until all four corners are on the right side.", "Network ko tab tak train karein jab tak chaaron kone sahi na hon.")}
      onReset=${() => { setHidden(2); setSeed(1); }} met=${steps > 0 && xorSolved(net)}
      notice=${tr("Sometimes it gets stuck. Try a new random start. One hidden neuron can never solve this.",
                  "Kabhi kabhi atak jaata hai. Naya random start try karein. Ek hidden neuron se yeh kabhi solve nahi hota.")}
      state=${tr(`${steps} of 2000 steps. ${right} of 4 corners correct.`, `2000 mein se ${steps} steps. 4 mein se ${right} kone sahi.`)
        + (stuck ? tr(" Stuck. Try a new random start.", " Atak gaya. Naya random start try karein.") : "")}
      board=${html`
        <div ref=${runner.target} style="position:relative;max-width:24rem;margin:0 auto">
          <canvas ref=${area} width=${SIZE} height=${SIZE} role="img"
            aria-label=${tr("The decision area of the network", "Network ka decision area")}></canvas>
          <canvas ref=${points} width="384" height="384" style="position:absolute;inset:0" aria-hidden="true"></canvas>
        </div>`}>
      <div class="controls">
        <${Slider} label="Hidden neurons" min="1" max="4" step="1" value=${hidden} onInput=${setHidden}/>
      </div>
      <div class="row">
        <button type="button" class="btn" disabled=${steps >= 2000} onClick=${() => runner.setRunning(!runner.running)}>
          ${runner.running ? "Pause" : tr("Train", "Train karein")}</button>
        <button type="button" class="btn quiet" onClick=${() => setSeed(seed + 1)}>${tr("New random start", "Naya random start")}</button>
      </div>
    <//>`;
}
