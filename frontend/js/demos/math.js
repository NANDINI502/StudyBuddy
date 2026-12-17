// The arithmetic behind every demo, kept free of the DOM so it can be tested.

export const relu = (z) => Math.max(0, z);
export const sigmoid = (z) => 1 / (1 + Math.exp(-z));
export const ACTIVATIONS = { relu, sigmoid, tanh: Math.tanh };

export function neuron(inputs, weights, bias) {
  return inputs.reduce((sum, x, i) => sum + x * weights[i], bias);
}

// Two tiny layers in a row, with or without a bend between them.
export function twoLayers(x, { w, b, v, c }, activation) {
  const z = w * x + b;
  return v * (activation ? ACTIVATIONS[activation](z) : z) + c;
}

export function forwardPass([x1, x2], net) {
  const hidden = net.hidden.map(({ w, b }) => {
    const z = neuron([x1, x2], w, b);
    return { z, a: relu(z) };
  });
  const out = neuron(hidden.map((h) => h.a), net.out.w, net.out.b);
  return { hidden, out };
}

export const squaredLoss = (prediction, target) => (prediction - target) ** 2;

export const descentStep = (w, rate, target = 5) => w - rate * 2 * (w - target);

export function descentPath(start, rate, steps) {
  const path = [start];
  for (let i = 0; i < steps; i++) path.push(descentStep(path[i], rate));
  return path;
}

export function backprop({ x, w1, w2, target }) {
  const z = w1 * x;
  const h = relu(z);
  const y = w2 * h;
  const loss = squaredLoss(y, target);
  const dy = 2 * (y - target);
  const dw2 = dy * h;
  const dh = dy * w2;
  const dz = dh * (z > 0 ? 1 : 0);
  const dw1 = dz * x;
  return { z, h, y, loss, dy, dw2, dh, dz, dw1 };
}

// Seeded, so a reset gives back the same picture.
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Least squares polynomial fit on inputs in [-1, 1], using a Legendre basis to stay stable.
function basis(x, degree) {
  const p = [1, x];
  for (let n = 1; n < degree; n++) p.push(((2 * n + 1) * x * p[n] - n * p[n - 1]) / (n + 1));
  return p.slice(0, degree + 1);
}

function solve(matrix, vector) {
  const n = vector.length;
  const m = matrix.map((row, i) => [...row, vector[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(m[r][col]) > Math.abs(m[pivot][col])) pivot = r;
    [m[col], m[pivot]] = [m[pivot], m[col]];
    for (let r = col + 1; r < n; r++) {
      const factor = m[r][col] / m[col][col];
      for (let c = col; c <= n; c++) m[r][c] -= factor * m[col][c];
    }
  }
  const out = Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let rest = m[r][n];
    for (let c = r + 1; c < n; c++) rest -= m[r][c] * out[c];
    out[r] = rest / m[r][r];
  }
  return out;
}

export function fitPolynomial(points, degree) {
  const rows = points.map(([x]) => basis(x, degree));
  const n = degree + 1;
  const ata = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => rows.reduce((s, row) => s + row[i] * row[j], i === j ? 1e-9 : 0)));
  const atb = Array.from({ length: n }, (_, i) => rows.reduce((s, row, k) => s + row[i] * points[k][1], 0));
  const weights = solve(ata, atb);
  return (x) => basis(x, degree).reduce((s, v, i) => s + v * weights[i], 0);
}

export const meanSquared = (model, points) =>
  points.reduce((s, [x, y]) => s + squaredLoss(model(x), y), 0) / points.length;

export function noisyCurve(seed) {
  const random = rng(seed);
  const truth = (x) => Math.sin(2.6 * x) * 0.6 + 0.2 * x;
  const sample = (n, shift) =>
    Array.from({ length: n }, (_, i) => {
      const x = -0.97 + (1.94 * (i + shift)) / n;
      const noise = (random() + random() + random() - 1.5) * 0.35;
      return [x, truth(x) + noise];
    });
  return { train: sample(11, 0.3), test: sample(9, 0.75) };
}

// Logistic regression on 2D points: the "network" of the first demo.
export function trainLine(state, points, rate = 0.5) {
  const grad = [0, 0, 0];
  for (const [x, y, label] of points) {
    const error = sigmoid(state[0] * x + state[1] * y + state[2]) - label;
    grad[0] += error * x;
    grad[1] += error * y;
    grad[2] += error;
  }
  return state.map((w, i) => w - (rate * grad[i]) / points.length);
}

export const XOR = [[0, 0, 0], [0, 1, 1], [1, 0, 1], [1, 1, 0]];

export function xorNetwork(hiddenCount, random) {
  const w = () => random() * 2 - 1;
  return {
    hidden: Array.from({ length: hiddenCount }, () => [w(), w(), w()]),
    out: Array.from({ length: hiddenCount + 1 }, w),
  };
}

export function xorPredict(net, x1, x2) {
  const h = net.hidden.map(([a, b, c]) => Math.tanh(a * x1 + b * x2 + c));
  const y = sigmoid(h.reduce((s, v, i) => s + v * net.out[i], net.out[h.length]));
  return { h, y };
}

// One step is one pass over all four cases, updating after each.
export function xorTrain(net, rate = 0.5) {
  for (const [x1, x2, target] of XOR) {
    const { h, y } = xorPredict(net, x1, x2);
    const delta = 2 * (y - target) * y * (1 - y); // slope of the squared loss
    h.forEach((value, i) => {
      const back = delta * net.out[i] * (1 - value * value);
      const unit = net.hidden[i];
      unit[0] -= rate * back * x1;
      unit[1] -= rate * back * x2;
      unit[2] -= rate * back;
      net.out[i] -= rate * delta * value;
    });
    net.out[h.length] -= rate * delta;
  }
}

export const xorSolved = (net) =>
  XOR.every(([x1, x2, t]) => Math.abs(xorPredict(net, x1, x2).y - t) < 0.5);
