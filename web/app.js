"use strict";

const PYODIDE_URL = "https://cdn.jsdelivr.net/pyodide/v0.29.5/full/";

// ---------------------------------------------------------------------------
// Model and parameter descriptions
// ---------------------------------------------------------------------------

const order = {
  name: "order",
  label: "Order",
  type: "int",
  min: 0,
  max: 20,
  default: 3,
  help: "How many previous notes form the context for the next one. 0 ignores context and just picks notes by how common they are; low orders sound aimless; high orders copy the chorales almost note for note.",
};

const temperature = (extra = "") => ({
  name: "temperature",
  label: "Temperature",
  type: "range",
  min: 0,
  max: 3,
  step: 0.05,
  default: 1,
  help: "How adventurous the choices are. 1 uses the trained probabilities as they are; below 1 favours the most common choices (0 always picks the most common); above 1 makes rare choices more likely." + extra,
});

const MODELS = {
  BasicMarkov: {
    label: "Basic Markov",
    description:
      "A plain Markov chain over notes. Each next note is drawn from the notes that followed the same preceding notes somewhere in the training data, in proportion to how often they did. When the model reaches a context it never saw, such as the end of a phrase, it starts again from the beginning of a phrase.",
    params: [order, temperature()],
  },
  MusicMarkov: {
    label: "Smoothed Markov",
    description:
      "A Markov chain with add-k smoothing, so it can make moves it never saw in training. Every transition gets k extra counts, and so does every note that never followed the current context. When the context was never seen at all, it falls back to how often each note occurs overall.",
    params: [
      order,
      {
        name: "k",
        label: "Smoothing (k)",
        type: "float",
        min: 0,
        max: 10,
        step: 0.01,
        default: 0.1,
        help: "Extra count given to every possible note. 0 only plays transitions seen in training; larger values make unseen moves more likely.",
      },
      {
        name: "unseen_notes",
        label: "Allow unseen notes",
        type: "bool",
        default: false,
        help: "Also allow notes that never appear in the training data: any pitch in the part's range, or a rest, with a duration from ¼ to 4 beats. With this on, use a small k, or the output is mostly random.",
      },
      temperature(),
    ],
  },
  WanderMarkov: {
    label: "Wandering Markov",
    description:
      "Behaves like the basic model, but now and then it wanders: it sets its context aside and plays notes drawn from how often each note occurs in the training data overall, ignoring what came before. The wander ends when it lands back on the note it left from, or when it reaches its length limit. Then the model resumes exactly where it left off. Wanders are shown in color in the score.",
    params: [
      order,
      {
        name: "drunkenness",
        label: "Drunkenness",
        type: "range",
        min: 0,
        max: 1,
        step: 0.01,
        default: 0.1,
        help: "The chance of starting a wander on any note that isn't already part of a wander or a hangover.",
      },
      {
        name: "hangover_time",
        label: "Hangover time",
        type: "int",
        min: 0,
        max: 100,
        default: 8,
        help: "How many notes must pass after a wander before another one can start.",
      },
      {
        name: "max_wander_length",
        label: "Max wander length",
        type: "int",
        min: 0,
        max: 1000,
        default: 8,
        help: "The most notes a single wander can last before the model gives up and resumes. 0 means no limit.",
      },
      temperature(" During a wander it applies to the overall note distribution."),
    ],
  },
  LayeredMarkov: {
    label: "Layered Markov",
    description:
      "Combines basic Markov models of every order, from the chosen order down to 0, using Jelinek-Mercer interpolation. For each note, the highest order gets the first chance to pick it, with a probability set by its weight; otherwise the choice passes to the next order down, and so on, until order 0 picks a note by how often it occurs overall. If an order never saw the current context, it's skipped. This keeps the long-range shape of a high order while still being able to make moves a high order alone never saw.",
    params: [
      {
        ...order,
        max: 12,
        help: "The highest order used. The model combines every order from this one down to 0.",
      },
      {
        name: "weights",
        label: "Weights",
        type: "weights",
        default: 0.5,
        help: "Each order's weight is the chance it picks the next note, given that no higher order did. The rest passes down to the orders below, and order 0 gets whatever is left, so the weights don't need to add up to anything.",
      },
      temperature(" Applies to the combined probabilities of all orders."),
    ],
  },
};

const POLY_MODELS = {
  NaiveMarkov: {
    label: "Naive Markov",
    description:
      "Each voice is generated by its own monophonic model, trained on that voice's part, with no knowledge of the other voices. The voices only share a key and a length, so they don't respond to each other: expect clashes and parallel motion that Bach would never write. It's a baseline to compare coordinated models against.",
    modelLabel: "Voice model",
    modelHelp:
      "The monophonic model every voice uses. Each voice gets its own copy, with the parameters below, trained on its own part.",
    models: ["BasicMarkov", "MusicMarkov", "WanderMarkov", "LayeredMarkov"],
  },
  ChordalMarkov: {
    label: "Chordal Markov",
    description:
      "A single Markov model whose states are whole chords instead of single notes, so the voices move together the way they did in the chorales. The training chorales are cut into chords wherever any of the chosen voices starts a new note; each chord records every voice's pitch, whether that voice is holding its note from the previous chord, and how long the chord lasts. The model learns which chords follow which, then the generated chords are turned back into one melody per voice. Chords are far more varied than notes (four voices make over 11,000 different chords), so low orders, 1 or 2, work best; higher orders mostly replay passages from the chorales.",
    modelLabel: "Chord model",
    modelHelp:
      "The Markov model that learns the sequence of chords, with the parameters below. The smoothed model isn't offered because its smoothing invents single notes, not chords.",
    models: ["BasicMarkov", "LayeredMarkov", "WanderMarkov"],
  },
  FollowTheLeader: {
    label: "Follow the Leader",
    description:
      "One voice leads and the others follow. The leader is generated by an ordinary monophonic model. Every other voice follows one voice of your choice, either the leader or another follower: it picks each of its notes given what that voice is playing at that moment and just before. Followers learned from the chorales how their voice moves against the voice they follow, so they tend to stay consonant with it and move with it, while the leader's line keeps its own shape. Following the leader directly keeps mistakes from piling up along a chain; in tests, having every voice follow the bass came closest to Bach's consonance between all pairs of voices.",
    modelLabel: "Leader model",
    modelHelp:
      "The monophonic model that generates the leader, with the parameters below. The followers use their own settings, further down.",
    models: ["BasicMarkov", "MusicMarkov", "WanderMarkov", "LayeredMarkov"],
    hierarchy: true,
  },
};

// settings shared by every follower in Follow the Leader
const FOLLOWER_PARAMS = [
  {
    name: "leader_order",
    label: "Followed notes",
    type: "int",
    min: 1,
    max: 8,
    default: 2,
    help: "How many notes of the voice it follows a follower looks at: the one sounding when the follower's note starts, plus the ones just before it.",
  },
  {
    name: "own_order",
    label: "Own notes",
    type: "int",
    min: 0,
    max: 4,
    default: 1,
    help: "How many of the follower's own previous notes it also looks at. 0 makes a follower depend on the voice it follows alone; 1 or more gives it a smoother line of its own.",
  },
  {
    name: "weight",
    label: "Context weight",
    type: "range",
    min: 0,
    max: 1,
    step: 0.05,
    default: 0.7,
    help: "The chance the most specific context seen in training picks the note. Otherwise the choice falls back to less context: fewer notes of the followed voice, then its current note alone, then how common each note is in that voice.",
  },
  { ...temperature(), help: "How adventurous the followers' choices are. 1 uses the trained probabilities as they are; below 1 favours the most common choices; above 1 makes rare choices more likely." },
];
const FOLLOWERS = "__followers"; // key for the followers' values in paramValues

const VOICE_NAMES = { soprano: "Soprano", alto: "Alto", tenor: "Tenor", bass: "Bass" };
const VOICE_IDS = { soprano: "S", alto: "A", tenor: "T", bass: "B" };

// tonic choices: semitones to transpose from C, matching audio.py's range
const KEYS = [
  ["random", "Random"],
  [0, "C"], [1, "D♭ / C♯"], [2, "D"], [3, "E♭"], [4, "E"], [5, "F"],
  [-6, "G♭ / F♯"], [-5, "G"], [-4, "A♭ / G♯"], [-3, "A"], [-2, "B♭"], [-1, "B"],
];

const CLEFS = { soprano: "treble", alto: "treble", tenor: "treble-8", bass: "bass" };

// ---------------------------------------------------------------------------
// Form
// ---------------------------------------------------------------------------

const $ = (id) => document.getElementById(id);
const paramValues = {}; // model name -> { param name -> value }, kept across model switches

function setupForm() {
  for (const [name, model] of Object.entries(MODELS)) {
    $("model").add(new Option(model.label, name));
    // weights are kept per order number, so changing the order keeps the
    // weights already set for orders that are still in use
    paramValues[name] = Object.fromEntries(
      model.params.map((p) => [p.name, p.type === "weights" ? {} : p.default])
    );
  }
  for (const [value, label] of KEYS) $("key").add(new Option(label, value));
  for (const [name, model] of Object.entries(POLY_MODELS)) {
    $("poly-model").add(new Option(model.label, name));
  }

  paramValues[FOLLOWERS] = Object.fromEntries(FOLLOWER_PARAMS.map((p) => [p.name, p.default]));
  for (const param of FOLLOWER_PARAMS) {
    $("follower-params").append(paramField(FOLLOWERS, param, "follower"));
  }

  // who follows whom: a leader, and for every other voice the voice it
  // follows (or Not included); by default every voice follows the bass
  for (const [value, name] of Object.entries(VOICE_NAMES)) $("leader").add(new Option(name, value));
  $("leader").value = "bass";
  for (const voice of Object.keys(VOICE_NAMES)) {
    const select = $(`follows-${voice}`);
    select.add(new Option("Not included", ""));
    for (const [value, name] of Object.entries(VOICE_NAMES)) {
      if (value !== voice) select.add(new Option(name, value));
    }
    select.value = voice === "bass" ? "soprano" : "bass";
  }
  let previousLeader = $("leader").value;
  $("leader").addEventListener("change", () => {
    // the old leader becomes a follower of the new one
    const leader = $("leader").value;
    $(`follows-${previousLeader}`).value = leader;
    previousLeader = leader;
    updateLeader();
  });
  updateLeader();

  $("texture").addEventListener("change", updateTexture);
  $("poly-model").addEventListener("change", updateTexture);
  $("model").addEventListener("change", renderModel);
  $("controls").addEventListener("submit", (e) => {
    e.preventDefault();
    generate();
  });

  updateTexture();
  renderModel();
}

// hide the leader's own "follows" field
function updateLeader() {
  const leader = $("leader").value;
  for (const voice of Object.keys(VOICE_NAMES)) {
    $(`follows-${voice}`).closest(".field").hidden = voice === leader;
  }
}

// the voices to generate and who follows whom, read from the form; voices
// lists the leader first, then the followers from soprano down
function readFollows() {
  const leader = $("leader").value;
  const follows = {};
  for (const voice of Object.keys(VOICE_NAMES)) {
    const target = voice === leader ? "" : $(`follows-${voice}`).value;
    if (target) follows[voice] = target;
  }
  for (const [voice, target] of Object.entries(follows)) {
    if (target !== leader && !(target in follows)) {
      throw new Error(`${VOICE_NAMES[voice]} follows ${VOICE_NAMES[target]}, which isn't included.`);
    }
  }
  // every follower must lead back to the leader
  for (const voice of Object.keys(follows)) {
    const seen = new Set([voice]);
    for (let v = follows[voice]; v !== leader; v = follows[v]) {
      if (seen.has(v)) {
        throw new Error(`${[...seen].map((x) => VOICE_NAMES[x]).join(", ")} follow each other in a loop; one of them has to follow ${VOICE_NAMES[leader]} (the leader).`);
      }
      seen.add(v);
    }
  }
  return { voices: [leader, ...Object.keys(follows)], follows };
}

function updateTexture() {
  const poly = $("texture").value === "poly";
  const polyModel = POLY_MODELS[$("poly-model").value];
  $("texture-help").textContent = poly
    ? "Several voices at once, on separate staves."
    : "A single voice: one note at a time.";
  $("poly-settings").hidden = !poly;
  $("poly-model-description").textContent = polyModel.description;

  // in polyphony the monophonic model generates each voice (or the chords),
  // the voices replace the single part, and length is measured in bars
  const label = poly ? polyModel.modelLabel : "Model";
  $("model-heading").textContent = label;
  $("model-label").textContent = label;
  $("model-help").textContent = poly ? polyModel.modelHelp : "";
  $("model-help").hidden = !poly;
  $("part-field").hidden = poly;
  $("length-field").hidden = poly;
  $("bars-field").hidden = !poly;

  // Follow the Leader picks who follows whom and has follower settings
  const hierarchy = poly && Boolean(polyModel.hierarchy);
  $("voice-checkboxes").hidden = hierarchy;
  $("hierarchy").hidden = !hierarchy;
  $("follower-section").hidden = !hierarchy;

  // offer only the models the polyphonic model can use, keeping the
  // current choice if it's still allowed
  const allowed = poly ? polyModel.models : Object.keys(MODELS);
  const current = $("model").value;
  const options = [...$("model").options].map((o) => o.value);
  if (JSON.stringify(options) !== JSON.stringify(allowed)) {
    $("model").replaceChildren(...allowed.map((name) => new Option(MODELS[name].label, name)));
    $("model").value = allowed.includes(current) ? current : allowed[0];
    if ($("model").value !== current) renderModel();
  }
}

function renderModel() {
  const name = $("model").value;
  const model = MODELS[name];
  $("model-description").textContent = model.description;

  const container = $("params");
  container.replaceChildren();
  for (const param of model.params) {
    if (param.type === "weights") {
      const { field, update } = weightsField(name, param);
      container.append(field);
      $("param-order").addEventListener("input", update);
      update();
    } else {
      container.append(paramField(name, param));
    }
  }
}

// The weights for each order from the current order down to 1, highest first
function currentWeights(modelName, param) {
  const values = paramValues[modelName];
  const weights = [];
  for (let k = values.order; k >= 1; k--) weights.push(values[param.name][k] ?? param.default);
  return weights;
}

// One slider per order, rebuilt when the order changes, plus a readout of
// how often each order ends up picking the note
function weightsField(modelName, param) {
  const values = paramValues[modelName];
  const field = document.createElement("div");
  field.className = "field wide";

  const label = document.createElement("span");
  label.className = "label";
  label.textContent = param.label;

  const sliders = document.createElement("div");
  sliders.className = "weights";

  const shares = document.createElement("p");
  shares.className = "shares";

  const help = document.createElement("p");
  help.className = "help";
  help.textContent = param.help;

  field.append(label, help, sliders, shares);

  const updateShares = () => {
    const weights = currentWeights(modelName, param);
    let remaining = 1;
    const parts = weights.map((w, i) => {
      const share = remaining * w;
      remaining *= 1 - w;
      return [values.order - i, share];
    });
    parts.push([0, remaining]);
    shares.textContent =
      "When every order has seen its context, each order picks the note this often: " +
      parts.map(([k, s]) => `order ${k} ${Math.round(s * 1000) / 10}%`).join(" · ");
  };

  const update = () => {
    const order = values.order;
    sliders.replaceChildren();
    if (!Number.isInteger(order) || order < 0 || order > 12) {
      shares.textContent = "";
      return;
    }
    if (order === 0) {
      sliders.textContent = "With order 0 there's only one order, so there are no weights to set.";
      shares.textContent = "";
      return;
    }
    for (let k = order; k >= 1; k--) {
      const id = `weight-${k}`;
      const row = document.createElement("div");
      row.className = "range-row";
      const rowLabel = document.createElement("label");
      rowLabel.htmlFor = id;
      rowLabel.textContent = `Order ${k}`;
      const input = document.createElement("input");
      input.type = "range";
      input.id = id;
      input.min = 0;
      input.max = 1;
      input.step = 0.05;
      input.value = values[param.name][k] ?? param.default;
      const output = document.createElement("output");
      output.htmlFor = id;
      output.textContent = input.value;
      input.addEventListener("input", () => {
        values[param.name][k] = parseFloat(input.value);
        output.textContent = input.value;
        updateShares();
      });
      row.append(rowLabel, input, output);
      sliders.append(row);
    }
    updateShares();
  };

  return { field, update };
}

// idPrefix keeps ids unique when two sets of parameters are on the page
function paramField(modelName, param, idPrefix = "param") {
  const values = paramValues[modelName];
  const id = `${idPrefix}-${param.name}`;
  const field = document.createElement("div");
  field.className = "field";

  const label = document.createElement("label");
  label.htmlFor = id;
  label.textContent = param.label;

  const input = document.createElement("input");
  input.id = id;

  if (param.type === "bool") {
    input.type = "checkbox";
    input.checked = values[param.name];
    input.addEventListener("change", () => (values[param.name] = input.checked));
    field.classList.add("checkbox");
    field.append(input, label);
  } else {
    input.type = param.type === "range" ? "range" : "number";
    input.min = param.min;
    input.max = param.max;
    input.step = param.step ?? 1;
    input.value = values[param.name];
    field.append(label);

    if (param.type === "range") {
      const row = document.createElement("div");
      row.className = "range-row";
      const output = document.createElement("output");
      output.htmlFor = id;
      output.textContent = input.value;
      input.addEventListener("input", () => (output.textContent = input.value));
      row.append(input, output);
      field.append(row);
    } else {
      field.append(input);
    }

    input.addEventListener("input", () => {
      values[param.name] = param.type === "int" ? parseInt(input.value, 10) : parseFloat(input.value);
    });
  }

  const help = document.createElement("p");
  help.className = "help";
  help.textContent = param.help;
  field.append(help);
  return field;
}

// Reads and checks the form; throws an Error with a readable message
function readSettings() {
  const model = $("model").value;
  const params = { ...paramValues[model] };
  for (const p of MODELS[model].params) {
    const v = params[p.name];
    if (p.type === "bool" || p.type === "weights") continue;
    if (!Number.isFinite(v) || v < p.min || v > p.max) {
      throw new Error(`${p.label} must be between ${p.min} and ${p.max}.`);
    }
  }
  // weights depend on the order, so turn them into a list once it's checked
  for (const p of MODELS[model].params) {
    if (p.type === "weights") params[p.name] = currentWeights(model, p);
  }

  const int = (id, label, min, max) => {
    const v = Number($(id).value);
    if (!Number.isInteger(v) || v < min || v > max) {
      throw new Error(`${label} must be a whole number from ${min} to ${max}.`);
    }
    return v;
  };

  const keyValue = $("key").value;
  const settings = {
    poly: $("texture").value === "poly",
    model,
    params,
    chorales: int("chorales", "Chorales to train on", 0, 368),
    bpm: int("tempo", "Tempo", 30, 240),
    transpose: keyValue === "random" ? Math.floor(Math.random() * 12) - 6 : Number(keyValue),
    program: Number($("instrument").value),
  };

  if (settings.poly) {
    settings.polyModel = $("poly-model").value;
    if (POLY_MODELS[settings.polyModel].hierarchy) {
      ({ voices: settings.voices, follows: settings.follows } = readFollows());
      settings.followerParams = { ...paramValues[FOLLOWERS] };
      for (const p of FOLLOWER_PARAMS) {
        const v = settings.followerParams[p.name];
        if (!Number.isFinite(v) || v < p.min || v > p.max) {
          throw new Error(`${p.label} must be between ${p.min} and ${p.max}.`);
        }
      }
    } else {
      settings.voices = [...document.querySelectorAll('input[name="voice"]:checked')].map((el) => el.value);
    }
    if (!settings.voices.length) throw new Error("Choose at least one voice.");
    settings.bars = int("bars", "Length", 1, 100);
  } else {
    settings.part = $("part").value;
    settings.length = int("length", "Number of notes", 1, 1000);
  }
  return settings;
}

// ---------------------------------------------------------------------------
// Python
// ---------------------------------------------------------------------------

let bridge = null;
const loadedParts = new Set();
let busy = false;

function updateButton() {
  const button = $("generate");
  button.disabled = !bridge || busy;
  button.textContent = !bridge ? "Loading Python…" : busy ? "Generating…" : "Generate";
}

function setStatus(text, isError = false) {
  $("status").textContent = text;
  $("status").classList.toggle("error", isError);
}

async function fetchText(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Couldn't load ${url} (${response.status}).`);
  return response.text();
}

async function initPython() {
  if (location.protocol === "file:") {
    setStatus(
      "This page has to be served over HTTP. From the project folder run “python -m http.server 8000” and open http://localhost:8000/web/",
      true
    );
    $("generate").textContent = "Unavailable";
    return;
  }
  try {
    setStatus("Loading Python in the browser (first visit takes a few seconds)…");
    const [pyodide, modelsSrc, bridgeSrc] = await Promise.all([
      loadPyodide({ indexURL: PYODIDE_URL }),
      fetchText("../models.py"),
      fetchText("bridge.py"),
    ]);
    pyodide.FS.mkdirTree("/app");
    pyodide.FS.writeFile("/app/models.py", modelsSrc);
    pyodide.FS.writeFile("/app/bridge.py", bridgeSrc);
    pyodide.runPython("import sys; sys.path.insert(0, '/app')");
    bridge = pyodide.pyimport("bridge");
    setStatus("");
  } catch (err) {
    setStatus(`Couldn't start Python: ${err.message}`, true);
  }
  updateButton();
}

async function ensurePart(part) {
  if (loadedParts.has(part)) return;
  bridge.load_part(part, await fetchText(`data/${part}.json`));
  loadedParts.add(part);
}

// the aligned chorales, for models that look at several voices at once
let choralesLoaded = false;
async function ensureChorales() {
  if (choralesLoaded) return;
  bridge.load_chorales(await fetchText("data/chorales.json"));
  choralesLoaded = true;
}

// Python exceptions carry the whole traceback; show only its last line
function errorMessage(err) {
  const lines = String(err.message || err).trim().split("\n");
  return lines[lines.length - 1];
}

// ---------------------------------------------------------------------------
// Generating, rendering and playback
// ---------------------------------------------------------------------------

let synthControl = null;

async function generate() {
  let settings;
  try {
    settings = readSettings();
  } catch (err) {
    setStatus(err.message, true);
    return;
  }

  busy = true;
  updateButton();
  setStatus("Training and generating…");
  // let the status paint before Python blocks the page
  await new Promise((resolve) => setTimeout(resolve, 30));

  try {
    let voices, wanderCount;
    if (settings.poly) {
      // models that relate voices to each other need the aligned chorales
      if (settings.polyModel === "NaiveMarkov") {
        for (const part of settings.voices) await ensurePart(part);
      } else {
        await ensureChorales();
      }
      ({ voices, wander_count: wanderCount } = JSON.parse(
        bridge.generate_poly(
          JSON.stringify({
            poly_model: settings.polyModel,
            model: settings.model,
            voices: settings.voices,
            chorales: settings.chorales,
            bars: settings.bars,
            params: settings.params,
            follower: settings.followerParams || null,
            follows: settings.follows || null,
          })
        )
      ));
    } else {
      await ensurePart(settings.part);
      const result = JSON.parse(
        bridge.generate(
          JSON.stringify({
            model: settings.model,
            part: settings.part,
            chorales: settings.chorales,
            length: settings.length,
            params: settings.params,
          })
        )
      );
      voices = [{ part: settings.part, ...result }];
      wanderCount = result.wanders.length;
    }
    await showResult(settings, voices, wanderCount);
    setStatus("");
  } catch (err) {
    console.error(err);
    setStatus(`Something went wrong: ${errorMessage(err)}`, true);
  } finally {
    busy = false;
    updateButton();
  }
}

// voices: [{ part, notes, wanders, orders }], top staff first (one for monophony)
// wanderCount: how many wanders happened (in a chordal model, all voices
// wander together, so one wander shows up in every voice)
async function showResult(settings, voices, wanderCount) {
  // staves always run soprano to bass, whatever order the voices came in
  // (Follow the Leader lists them leader first)
  const staffOrder = Object.keys(VOICE_NAMES);
  voices = [...voices].sort((a, b) => staffOrder.indexOf(a.part) - staffOrder.indexOf(b.part));

  // label notes with their credited order, unless there's only order 0
  // (in Follow the Leader only the leader has orders)
  const highest = settings.params.order;
  const labelOrders = voices.some((v) => v.orders) && highest > 0;

  let abc, tokenSources, keyName;
  if (settings.poly) {
    ({ abc, tokenSources, keyName } = ChoraleAbc.choraleToAbc(
      voices.map((v) => ({
        id: VOICE_IDS[v.part],
        name: VOICE_NAMES[v.part],
        clef: CLEFS[v.part],
        notes: v.notes,
        wanders: v.wanders,
        labels: labelOrders ? v.orders : null,
      })),
      { transpose: settings.transpose, bpm: settings.bpm, program: settings.program }
    ));
  } else {
    const v = voices[0];
    let tokenSource;
    ({ abc, tokenSource, keyName } = ChoraleAbc.melodyToAbc(v.notes, {
      transpose: settings.transpose,
      bpm: settings.bpm,
      program: settings.program,
      clef: CLEFS[v.part],
      wanders: v.wanders,
      labels: labelOrders ? v.orders : null,
    }));
    tokenSources = [tokenSource];
  }

  $("result").hidden = false;

  const visual = ABCJS.renderAbc("score", abc, {
    responsive: "resize",
    add_classes: true,
    paddingleft: 0,
    paddingright: 0,
  })[0];
  markWanders(visual, tokenSources, voices.map((v) => v.wanders));
  markOrders(visual, tokenSources, labelOrders ? voices.map((v) => v.orders) : null, highest);

  const chorales = settings.chorales || 368;
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  let parts;
  if (settings.polyModel === "FollowTheLeader") {
    parts = [
      POLY_MODELS[settings.polyModel].label,
      `${MODELS[settings.model].label} leader`,
      [
        `${VOICE_NAMES[settings.voices[0]]} leads`,
        ...Object.entries(settings.follows).map(([v, t]) => `${VOICE_NAMES[v]} follows ${VOICE_NAMES[t]}`),
      ].join(", "),
      `trained on ${plural(chorales, "chorale")}`,
      plural(settings.bars, "bar"),
      keyName,
    ];
  } else if (settings.poly) {
    parts = [
      POLY_MODELS[settings.polyModel].label,
      `${MODELS[settings.model].label} ${settings.polyModel === "ChordalMarkov" ? "chords" : "voices"}`,
      voices.map((v) => VOICE_NAMES[v.part]).join(", "),
      `trained on ${plural(chorales, "chorale")}`,
      plural(settings.bars, "bar"),
      keyName,
    ];
  } else {
    parts = [
      MODELS[settings.model].label,
      `trained on ${chorales} ${settings.part} part${chorales === 1 ? "" : "s"}`,
      plural(voices[0].notes.length, "note"),
      keyName,
    ];
  }
  if (settings.model === "WanderMarkov") parts.push(plural(wanderCount, "wander"));
  $("summary").textContent = parts.join(" · ");
  $("wander-legend").hidden = !voices.some((v) => v.wanders.length);

  $("midi").innerHTML = ABCJS.synth.getMidiFile(abc, {
    midiOutputType: "link",
    fileName: "chorale-markov.mid",
    downloadLabel: "Download MIDI",
  });

  if (!ABCJS.synth.supportsAudio()) {
    $("audio").textContent = "Audio playback isn't supported in this browser.";
    return;
  }
  // A SynthController keeps the audio it built on first play and doesn't
  // rebuild it when given a new tune, so use a fresh one for every melody.
  // destroy() also stops the previous melody if it's still playing.
  if (synthControl) synthControl.destroy();
  clearHighlight();
  $("audio").replaceChildren();
  synthControl = new ABCJS.synth.SynthController();
  synthControl.load("#audio", cursorControl, {
    displayPlay: true,
    displayProgress: true,
    displayRestart: true,
    displayLoop: true,
  });
  await synthControl.setTune(visual, false);
}

// Calls fn(voice, melody index, shapes) for every note and rest drawn in the
// score, where voice is the staff's position from the top (each voice has its
// own staff) and tokenSources[voice] maps that staff's notes back to the
// melody. shapes are the note's SVG paths (head, stem, flag, ...), leaving out
// text such as labels, so coloring them never colors the labels.
function forEachNote(visual, tokenSources, fn) {
  const counts = tokenSources.map(() => 0);
  try {
    for (const line of visual.lines) {
      (line.staff || []).forEach((staff, s) => {
        for (const voice of staff.voices) {
          for (const el of voice) {
            if (el.el_type !== "note") continue;
            const shapes = [];
            for (const svg of (el.abselem && el.abselem.elemset) || []) {
              if (svg.tagName === "path") shapes.push(svg);
              else shapes.push(...svg.querySelectorAll("path"));
            }
            fn(s, tokenSources[s][counts[s]], shapes);
            counts[s]++;
          }
        }
      });
    }
  } catch (err) {
    console.warn("Couldn't color the score", err);
  }
}

// Colors the notes that were generated during a wander
// wanders: one list of [start, end] ranges per voice
function markWanders(visual, tokenSources, wanders) {
  if (!wanders.some((w) => w.length)) return;
  const inWander = (s, i) => wanders[s].some(([start, end]) => i >= start && i < end);
  forEachNote(visual, tokenSources, (s, i, shapes) => {
    if (inWander(s, i)) shapes.forEach((shape) => shape.classList.add("wander"));
  });
}

// One blue, light to dark, from order 0 up to the highest order. Only five
// steps are far enough apart to tell apart, so with more orders neighbours
// share a shade; the number above each note gives the exact order.
const ORDER_RAMP = ["#84b9f3", "#338ced", "#2370cd", "#1757ac", "#0e3d7e"];

function orderColor(order, highest) {
  return ORDER_RAMP[highest ? Math.round((order / highest) * (ORDER_RAMP.length - 1)) : 0];
}

// Tints each note by the order credited with it and shows a legend
// orders: one list per voice, or null
function markOrders(visual, tokenSources, orders, highest) {
  const legend = $("order-legend");
  legend.replaceChildren();
  legend.hidden = !orders || highest === 0;
  if (legend.hidden) return;

  forEachNote(visual, tokenSources, (s, i, shapes) => {
    if (!orders[s]) return; // a voice without orders, e.g. a follower
    shapes.forEach((shape) => shape.setAttribute("fill", orderColor(orders[s][i], highest)));
  });

  legend.append("Number above each note: the order credited with it. ");
  for (let k = highest; k >= 0; k--) {
    const item = document.createElement("span");
    item.className = "legend-item";
    const swatch = document.createElement("span");
    swatch.className = "swatch";
    swatch.style.background = orderColor(k, highest);
    item.append(swatch, `Order ${k}`);
    legend.append(item);
  }
}

// Highlights notes in the score as they play
const cursorControl = {
  onEvent(ev) {
    clearHighlight();
    for (const set of ev.elements || []) {
      for (const el of set) el.classList.add("playing");
    }
  },
  onFinished: clearHighlight,
};

function clearHighlight() {
  document.querySelectorAll("#score .playing").forEach((el) => el.classList.remove("playing"));
}

setupForm();
initPython();
