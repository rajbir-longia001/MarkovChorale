"use strict";

const PYODIDE_URL = "https://cdn.jsdelivr.net/pyodide/v0.29.5/full/";

// ---------------------------------------------------------------------------
// Model and parameter descriptions
// ---------------------------------------------------------------------------

const order = {
  name: "order",
  label: "Order",
  type: "int",
  min: 1,
  max: 20,
  default: 3,
  help: "How many previous notes form the context for the next one. Low orders sound aimless; high orders copy the chorales almost note for note.",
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
};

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
    paramValues[name] = Object.fromEntries(model.params.map((p) => [p.name, p.default]));
  }
  for (const [value, label] of KEYS) $("key").add(new Option(label, value));

  $("texture").addEventListener("change", updateTexture);
  $("model").addEventListener("change", renderModel);
  $("controls").addEventListener("submit", (e) => {
    e.preventDefault();
    generate();
  });

  updateTexture();
  renderModel();
}

function updateTexture() {
  const poly = $("texture").value === "poly";
  $("texture-help").textContent = poly
    ? "All four voices at once."
    : "A single voice: one note at a time.";
  $("mono-settings").hidden = poly;
  $("poly-notice").hidden = !poly;
  updateButton();
}

function renderModel() {
  const name = $("model").value;
  const model = MODELS[name];
  $("model-description").textContent = model.description;

  const container = $("params");
  container.replaceChildren();
  for (const param of model.params) container.append(paramField(name, param));
}

function paramField(modelName, param) {
  const values = paramValues[modelName];
  const id = `param-${param.name}`;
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
    if (p.type === "bool") continue;
    if (!Number.isFinite(v) || v < p.min || v > p.max) {
      throw new Error(`${p.label} must be between ${p.min} and ${p.max}.`);
    }
  }

  const int = (id, label, min, max) => {
    const v = Number($(id).value);
    if (!Number.isInteger(v) || v < min || v > max) {
      throw new Error(`${label} must be a whole number from ${min} to ${max}.`);
    }
    return v;
  };

  const keyValue = $("key").value;
  return {
    model,
    params,
    part: $("part").value,
    chorales: int("chorales", "Chorales to train on", 0, 368),
    length: int("length", "Number of notes", 1, 1000),
    bpm: int("tempo", "Tempo", 30, 240),
    transpose: keyValue === "random" ? Math.floor(Math.random() * 12) - 6 : Number(keyValue),
    program: Number($("instrument").value),
  };
}

// ---------------------------------------------------------------------------
// Python
// ---------------------------------------------------------------------------

let bridge = null;
const loadedParts = new Set();
let busy = false;

function updateButton() {
  const button = $("generate");
  const poly = $("texture").value === "poly";
  button.disabled = !bridge || busy || poly;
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
    await showResult(settings, result);
    setStatus("");
  } catch (err) {
    console.error(err);
    setStatus(`Something went wrong: ${errorMessage(err)}`, true);
  } finally {
    busy = false;
    updateButton();
  }
}

async function showResult(settings, { notes, wanders }) {
  const { abc, tokenSource, keyName } = ChoraleAbc.melodyToAbc(notes, {
    transpose: settings.transpose,
    bpm: settings.bpm,
    program: settings.program,
    clef: CLEFS[settings.part],
    wanders,
  });

  $("result").hidden = false;

  const visual = ABCJS.renderAbc("score", abc, {
    responsive: "resize",
    add_classes: true,
    paddingleft: 0,
    paddingright: 0,
  })[0];
  markWanders(visual, tokenSource, wanders);

  const chorales = settings.chorales || 368;
  const parts = [
    MODELS[settings.model].label,
    `trained on ${chorales} ${settings.part} part${chorales === 1 ? "" : "s"}`,
    `${notes.length} notes`,
    keyName,
  ];
  if (settings.model === "WanderMarkov") {
    parts.push(`${wanders.length} wander${wanders.length === 1 ? "" : "s"}`);
  }
  $("summary").textContent = parts.join(" · ");
  $("wander-legend").hidden = !wanders.length;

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

// Colors the note heads that were generated during a wander
function markWanders(visual, tokenSource, wanders) {
  if (!wanders.length) return;
  const inWander = (i) => wanders.some(([start, end]) => i >= start && i < end);
  let k = 0;
  try {
    for (const line of visual.lines) {
      for (const staff of line.staff || []) {
        for (const voice of staff.voices) {
          for (const el of voice) {
            if (el.el_type !== "note") continue;
            if (inWander(tokenSource[k]) && el.abselem) {
              for (const svg of el.abselem.elemset || []) svg.classList.add("wander");
            }
            k++;
          }
        }
      }
    }
  } catch (err) {
    console.warn("Couldn't color wanders", err);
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
