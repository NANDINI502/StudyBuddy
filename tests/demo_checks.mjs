import assert from "node:assert/strict";
import * as m from "../frontend/js/demos/math.js";

const near = (got, want, tol = 1e-9) => assert.ok(Math.abs(got - want) < tol, `${got} != ${want}`);

near(m.neuron([0.5, -1], [0.6, 0.2], 0.1), 0.2);
near(m.sigmoid(0.2), 0.55, 0.001);

// Without an activation two layers are one straight line.
const net = { w: 1.3, b: -0.4, v: 0.7, c: 0.2 };
const line = [-2, 0, 2].map((x) => m.twoLayers(x, net, null));
near(line[1] - line[0], line[2] - line[1]);

const smooth = m.descentPath(2, 0.1, 3);
[2, 2.6, 3.08, 3.464].forEach((w, i) => near(smooth[i], w));
near(m.descentStep(2, 0.5), 5);
assert.deepEqual(m.descentPath(2, 1.0, 4), [2, 8, 2, 8, 2]);
const away = m.descentPath(2, 1.1, 6).map((w) => Math.abs(w - 5));
assert.ok(away.every((d, i) => i === 0 || d > away[i - 1]));

const before = m.backprop({ x: 2, w1: 0.5, w2: 1.5, target: 1 });
near(before.y, 1.5);
near(before.loss, 0.25);
near(before.dw1, 3);
near(before.dw2, 1);
const after = m.backprop({ x: 2, w1: 0.5 - 0.05 * before.dw1, w2: 1.5 - 0.05 * before.dw2, target: 1 });
near(after.y, 1.015);

near(m.squaredLoss(7, 4), 9);

const data = m.noisyCurve(7);
const errors = [1, 3, 10].map((d) => {
  const model = m.fitPolynomial(data.train, d);
  return [m.meanSquared(model, data.train), m.meanSquared(model, data.test)];
});
assert.ok(errors[0][0] > errors[1][0] && errors[1][0] > errors[2][0], "training error keeps falling");
assert.ok(errors[2][1] > errors[1][1], "test error turns up");

const rate = (hidden) => {
  let solved = 0;
  for (let s = 1; s <= 600; s++) {
    const xor = m.xorNetwork(hidden, m.rng(s * 7919 + hidden));
    for (let i = 0; i < 2000; i++) m.xorTrain(xor);
    solved += m.xorSolved(xor);
  }
  return solved / 600;
};
assert.equal(rate(1), 0);
near(rate(2), 0.62, 0.08);
near(rate(3), 0.94, 0.05);
near(rate(4), 0.99, 0.02);
console.log("demo maths ok");
