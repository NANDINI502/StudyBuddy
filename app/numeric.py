"""Number questions, built from a seed and solved in Python."""

from math import exp
from random import Random

from app.text import num

TOLERANCE = 0.011


def _pick(rng, values):
    return rng.choice(values)


def _sum(rng):
    x1, x2 = _pick(rng, (0.5, 1, 2)), _pick(rng, (-2, -1, 1, 3))
    w1, w2 = _pick(rng, (0.2, 0.4, 0.6, -0.5)), _pick(rng, (0.3, 0.5, -0.4, 0.2))
    b = _pick(rng, (0.1, -0.2, 0.5, 1))
    a, c = w1 * x1, w2 * x2
    return {
        "values": dict(x1=x1, x2=x2, w1=w1, w2=w2, b=b),
        "answer": a + c + b,
        "steps": [
            f"{num(w1)} x {num(x1)} = {num(a)}",
            f"{num(w2)} x {num(x2)} = {num(c)}",
            f"{num(a)} + {num(c)} + {num(b)} = {num(a + c + b)}",
        ],
        "slips": [(a + c, "bias_forgot"), (x1 + x2 + b, "weights_forgot")],
    }


def _rule(rng):
    w, b, x = _pick(rng, (2, 3, 4, 5)), _pick(rng, (10, 20, 30)), _pick(rng, (4, 6, 7, 9))
    return {
        "values": dict(w=w, b=b, x=x),
        "answer": w * x + b,
        "steps": [f"{w} x {x} = {w * x}", f"{w * x} + {b} = {w * x + b}"],
        "slips": [(w * x, "bias_forgot"), (w + x + b, "weights_forgot")],
    }


def _relu(rng):
    x, w, b = _pick(rng, (1, 2, 3)), _pick(rng, (-2, -0.5, 0.5, 1.5)), _pick(rng, (-1, 0.5, 1))
    z = w * x + b
    return {
        "values": dict(x=x, w=w, b=b),
        "answer": max(0, z),
        "steps": [f"{num(w)} x {num(x)} + {num(b)} = {num(z)}", f"ReLU({num(z)}) = {num(max(0, z))}"],
        "slips": [(z, "relu_skipped")],
    }


def _sigmoid(rng):
    z = _pick(rng, (-2, -1, -0.5, 0.2, 0.5, 1, 2))
    out = 1 / (1 + exp(-z))
    return {
        "values": dict(z=z),
        "answer": out,
        "steps": [f"e^({num(-z)}) = {num(exp(-z))}", f"1 / (1 + {num(exp(-z))}) = {num(out)}"],
        "slips": [(z, "activation_skipped")],
    }


def _forward(rng):
    x1, x2 = _pick(rng, (1, 2)), _pick(rng, (-1, 1, 3))
    a, b = _pick(rng, (0.5, 1, -1)), _pick(rng, (0.5, 1, 2))
    c, d = _pick(rng, (1, -0.5, 0.5)), _pick(rng, (-1, 1, 0.5))
    v, u = _pick(rng, (1, 2, 0.5)), _pick(rng, (1, -1, 0.5))
    z1, z2 = a * x1 + b * x2, c * x1 + d * x2
    h1, h2 = max(0, z1), max(0, z2)
    out = v * h1 + u * h2
    return {
        "values": dict(x1=x1, x2=x2, a=a, b=b, c=c, d=d, v=v, u=u),
        "answer": out,
        "steps": [
            f"h1 = ReLU({num(a)} x {num(x1)} + {num(b)} x {num(x2)}) = {num(h1)}",
            f"h2 = ReLU({num(c)} x {num(x1)} + {num(d)} x {num(x2)}) = {num(h2)}",
            f"{num(v)} x {num(h1)} + {num(u)} x {num(h2)} = {num(out)}",
        ],
        "slips": [(v * z1 + u * z2, "relu_skipped"), (h1 + h2, "weights_forgot")],
    }


def _loss(rng):
    target, guess = _pick(rng, (1, 2, 3, 5)), _pick(rng, (0.5, 1.5, 2.5, 4, 6))
    diff = guess - target
    return {
        "values": dict(t=target, y=guess),
        "answer": diff * diff,
        "steps": [f"{num(guess)} - {num(target)} = {num(diff)}", f"{num(diff)} x {num(diff)} = {num(diff * diff)}"],
        "slips": [(abs(diff), "square_forgot")],
    }


def _step(rng):
    w, rate = _pick(rng, (1, 2, 3, 7, 8)), _pick(rng, (0.1, 0.2, 0.25, 0.3))
    target = _pick(rng, (4, 5, 6))
    grad = 2 * (w - target)
    new = w - rate * grad
    return {
        "values": dict(w=w, rate=rate, t=target),
        "answer": new,
        "steps": [
            f"2 x ({w} - {target}) = {grad}",
            f"{w} - {num(rate)} x {grad} = {num(new)}",
        ],
        "slips": [(w + rate * grad, "sign_flipped"), (w - grad, "rate_forgot")],
    }


def _blame(rng):
    x, w1, w2 = _pick(rng, (1, 2, 3)), _pick(rng, (0.5, 1)), _pick(rng, (0.5, 1.5, 2))
    target = _pick(rng, (0, 1))
    hidden = max(0, w1 * x)
    out = w2 * hidden
    grad = 2 * (out - target) * w2 * x
    return {
        "values": dict(x=x, w1=w1, w2=w2, t=target),
        "answer": grad,
        "steps": [
            f"h = {num(w1)} x {num(x)} = {num(hidden)}",
            f"y = {num(w2)} x {num(hidden)} = {num(out)}",
            f"2 x ({num(out)} - {target}) x {num(w2)} x {num(x)} = {num(grad)}",
        ],
        "slips": [(2 * (out - target) * hidden, "other_weight")],
    }


def _gap(rng):
    train = _pick(rng, (0.02, 0.05, 0.1, 0.2))
    tests = [_pick(rng, (0.3, 0.4, 0.6, 0.8, 0.9)) for _ in range(3)]
    mean = sum(tests) / 3
    return {
        "values": dict(train=train, a=tests[0], b=tests[1], c=tests[2]),
        "answer": mean - train,
        "steps": [
            f"({' + '.join(num(t) for t in tests)}) / 3 = {num(mean)}",
            f"{num(mean)} - {num(train)} = {num(mean - train)}",
        ],
        "slips": [(mean, "gap_forgot")],
    }


KINDS = {
    "rule": ("c1", 1, _rule),
    "sum": ("c2", 1, _sum),
    "relu": ("c3", 1, _relu),
    "sigmoid": ("c3", 2, _sigmoid),
    "forward": ("c4", 2, _forward),
    "loss": ("c5", 1, _loss),
    "step": ("c6", 2, _step),
    "blame": ("c7", 3, _blame),
    "gap": ("c8", 2, _gap),
}

PROMPTS = {
    "rule": {
        "en": "A network learned this rule for an auto fare: fare = {w} x km + {b}. What fare does it predict for {x} km?",
        "hi": "Ek network ne auto ke kiraye ka yeh rule seekha: fare = {w} x km + {b}. {x} km ke liye woh kitna fare predict karega?",
    },
    "sum": {
        "en": "A neuron has inputs {x1} and {x2}, weights {w1} and {w2}, and bias {b}. What is its weighted sum plus bias?",
        "hi": "Ek neuron ke inputs {x1} aur {x2} hain, weights {w1} aur {w2}, aur bias {b}. Weighted sum plus bias kitna hoga?",
    },
    "relu": {
        "en": "A neuron has input {x}, weight {w} and bias {b}, followed by ReLU. What comes out?",
        "hi": "Ek neuron ka input {x}, weight {w} aur bias {b} hai, uske baad ReLU lagta hai. Output kya aayega?",
    },
    "sigmoid": {
        "en": "The weighted sum is {z}. What is sigmoid({z})?",
        "hi": "Weighted sum {z} hai. sigmoid({z}) kitna hoga?",
    },
    "forward": {
        "en": "Inputs x1 = {x1}, x2 = {x2}. h1 = ReLU({a} x1 + {b} x2), h2 = ReLU({c} x1 + {d} x2), output = {v} h1 + {u} h2. No biases. What is the output?",
        "hi": "Inputs x1 = {x1}, x2 = {x2}. h1 = ReLU({a} x1 + {b} x2), h2 = ReLU({c} x1 + {d} x2), output = {v} h1 + {u} h2. Bias nahi hai. Output kya hai?",
    },
    "loss": {
        "en": "The target is {t} and the network predicts {y}. What is the squared loss?",
        "hi": "Target {t} hai aur network {y} predict karta hai. Squared loss kitna hai?",
    },
    "step": {
        "en": "The loss is (w - {t})^2. Now w = {w} and the learning rate is {rate}. What is w after one gradient step?",
        "hi": "Loss (w - {t})^2 hai. Abhi w = {w} aur learning rate {rate} hai. Ek gradient step ke baad w kya hoga?",
    },
    "blame": {
        "en": "h = ReLU(w1 x), y = w2 h, loss = (y - target)^2. With x = {x}, w1 = {w1}, w2 = {w2}, target = {t}: what is the gradient of the loss for w1?",
        "hi": "h = ReLU(w1 x), y = w2 h, loss = (y - target)^2. x = {x}, w1 = {w1}, w2 = {w2}, target = {t} ho toh w1 ke liye loss ka gradient kya hai?",
    },
    "gap": {
        "en": "A model's training loss is {train}. Its loss on three test sets is {a}, {b} and {c}. How much higher is the average test loss than the training loss?",
        "hi": "Ek model ka training loss {train} hai. Teen test sets par loss {a}, {b} aur {c} hai. Average test loss training loss se kitna zyada hai?",
    },
}

ROUNDING = {
    "en": "Round to 2 decimal places if needed.",
    "hi": "Zarurat ho toh 2 decimal places tak round karein.",
}

SLIPS = {
    "bias_forgot": {"en": "That leaves out the bias. It is added once, after the weighted inputs.", "hi": "Isme bias chhoot gaya. Bias weighted inputs ke baad ek baar add hota hai."},
    "weights_forgot": {"en": "That adds the values without using the weights. Multiply first.", "hi": "Isme weights use hi nahi hue. Pehle multiply karein."},
    "relu_skipped": {"en": "ReLU turns a negative value into 0 before anything else uses it.", "hi": "ReLU negative value ko aage jaane se pehle 0 bana deta hai."},
    "activation_skipped": {"en": "That is the weighted sum itself. Sigmoid still has to squash it between 0 and 1.", "hi": "Yeh toh weighted sum hi hai. Sigmoid ko ise abhi 0 aur 1 ke beech laana hai."},
    "square_forgot": {"en": "That is the size of the miss. Squared loss multiplies the miss by itself.", "hi": "Yeh miss ka size hai. Squared loss mein miss ko khud se multiply karte hain."},
    "sign_flipped": {"en": "That step went uphill. The gradient points up, so subtract it.", "hi": "Yeh step upar ki taraf gaya. Gradient upar point karta hai, isliye subtract karein."},
    "rate_forgot": {"en": "That used the whole gradient. Multiply it by the learning rate first.", "hi": "Isme poora gradient use ho gaya. Pehle learning rate se multiply karein."},
    "other_weight": {"en": "That is the gradient for w2. For w1 the blame travels back through w2 and then x.", "hi": "Yeh w2 ka gradient hai. w1 ke liye blame w2 se hokar x tak wapas jaata hai."},
    "gap_forgot": {"en": "That is the average test loss. The question asks how far it is above training loss.", "hi": "Yeh average test loss hai. Sawal puchta hai ki yeh training loss se kitna upar hai."},
}


def kinds_for(concept: str) -> list[str]:
    return [kind for kind, (cid, _, _) in KINDS.items() if cid == concept]


def build(kind: str, seed: int) -> dict:
    concept, tier, make = KINDS[kind]
    item = make(Random(f"{kind}:{seed}"))
    item["answer"] = round(item["answer"], 6)
    return {"id": f"num:{kind}:{seed}", "kind": kind, "concept": concept, "tier": tier, **item}


def prompt(item: dict, lang: str) -> str:
    values = {name: num(value) for name, value in item["values"].items()}
    return f"{PROMPTS[item['kind']][lang].format(**values)} {ROUNDING[lang]}"


def is_correct(item: dict, given: float) -> bool:
    return abs(given - item["answer"]) <= TOLERANCE


def slip(item: dict, given: float) -> str | None:
    for value, name in item["slips"]:
        if abs(given - value) <= TOLERANCE and abs(value - item["answer"]) > TOLERANCE:
            return name
    return None


POINTERS = {
    "rule": {"en": "Multiply first, then add the fixed starting amount.", "hi": "Pehle multiply karein, phir shuru wali fixed rakam jodein."},
    "sum": {"en": "Multiply each input by its own weight before adding anything.", "hi": "Kuch bhi jodne se pehle har input ko uske weight se multiply karein."},
    "relu": {"en": "Find the weighted sum plus bias first. Then ask what ReLU does to a number of that sign.", "hi": "Pehle weighted sum plus bias nikaalein. Phir sochein us sign wale number ke saath ReLU kya karta hai."},
    "sigmoid": {"en": "Sigmoid is 1 / (1 + e^-z). Work out e^-z first.", "hi": "Sigmoid hai 1 / (1 + e^-z). Pehle e^-z nikaalein."},
    "forward": {"en": "Finish both hidden values, including ReLU, before the output.", "hi": "Output se pehle dono hidden values ReLU samet poori karein."},
    "loss": {"en": "Find the gap between prediction and target, then square it.", "hi": "Prediction aur target ka gap nikaalein, phir square karein."},
    "step": {"en": "Find the gradient 2(w - target) first. Then move against it.", "hi": "Pehle gradient 2(w - target) nikaalein. Phir uske ulte chalein."},
    "blame": {"en": "Run forward to get h and y. Then multiply the changes from the loss back to w1.", "hi": "Forward chalakar h aur y nikaalein. Phir loss se w1 tak badlaavon ko multiply karein."},
    "gap": {"en": "Average the three test losses before comparing.", "hi": "Compare karne se pehle teeno test losses ka average lein."},
}


def hints(item: dict, lang: str) -> list[str]:
    """A pointer, then the early working. Never a line that already states the answer."""
    working = [
        step for step in item["steps"][:-1]
        if abs(float(step.rsplit("=", 1)[-1]) - item["answer"]) > TOLERANCE
    ]
    return [POINTERS[item["kind"]][lang], *working[:2]]
