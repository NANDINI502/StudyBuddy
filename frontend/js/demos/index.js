import { html } from "../lib.js";
import { Sorting, Neuron, Activation } from "./basics.js";
import { Forward, Loss, Descent } from "./flow.js";
import { Backward, Overfit, Xor } from "./training.js";

export const DEMOS = {
  c1: Sorting, c2: Neuron, c3: Activation, c4: Forward, c5: Loss, c6: Descent, c7: Backward, c8: Overfit,
};

export const Demo = ({ concept, goal, notice }) => {
  const Component = DEMOS[concept];
  return Component ? html`<${Component} goal=${goal} notice=${notice}/>` : null;
};

export { Xor };
