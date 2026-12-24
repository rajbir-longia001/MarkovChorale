"use strict";

// The Playground page. The models, parameter fields, Python and score
// drawing live in common.js, shared with the Report page's demos.

const FOLLOWERS = "__followers"; // key for the followers' values in paramValues

const $ = (id) => document.getElementById(id);
const paramValues = {}; // model name -> { param name -> value }, kept across model switches

// ---------------------------------------------------------------------------
// Form
// ---------------------------------------------------------------------------

function setupForm() {
  for (const [name, model] of Object.entries(MODELS)) {
    $("model").add(new Option(model.label, name));
    paramValues[name] = defaultValues(model.params);
  }
  for (const [value, label] of KEYS) $("key").add(new Option(label, value));
  for (const [name, model] of Object.entries(POLY_MODELS)) {
    $("poly-model").add(new Option(model.label, name));
  }

  paramValues[FOLLOWERS] = defaultValues(FOLLOWER_PARAMS);
  for (const param of FOLLOWER_PARAMS) {
    $("follower-params").append(paramField(paramValues[FOLLOWERS], param, "follower"));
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
  return { voices: checkFollows(leader, follows), follows };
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
  $("model-description").textContent = MODELS[name].description;
  renderParams($("params"), MODELS[name].params, paramValues[name]);
}

// Reads and checks the form; throws an Error with a readable message
function readSettings() {
  const model = $("model").value;
  const params = checkParams(MODELS[model].params, paramValues[model]);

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
    transpose: keyValue === "random" ? randomTranspose() : Number(keyValue),
    program: Number($("instrument").value),
  };

  if (settings.poly) {
    settings.polyModel = $("poly-model").value;
    if (POLY_MODELS[settings.polyModel].hierarchy) {
      ({ voices: settings.voices, follows: settings.follows } = readFollows());
      settings.followerParams = checkParams(FOLLOWER_PARAMS, paramValues[FOLLOWERS]);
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
// Generating
// ---------------------------------------------------------------------------

let ready = false;
let busy = false;

function updateButton() {
  const button = $("generate");
  button.disabled = !ready || busy;
  button.textContent = !ready ? "Loading Python…" : busy ? "Generating…" : "Generate";
}

function setStatus(text, isError = false) {
  $("status").textContent = text;
  $("status").classList.toggle("error", isError);
}

async function initPython() {
  try {
    setStatus("Loading Python in the browser (first visit takes a few seconds)…");
    await ChoralePython.load();
    ready = true;
    setStatus("");
  } catch (err) {
    setStatus(err.message.startsWith("This page") ? err.message : `Couldn't start Python: ${err.message}`, true);
    if (location.protocol === "file:") {
      $("generate").textContent = "Unavailable";
      return;
    }
  }
  updateButton();
}

const resultEls = {
  score: $("score"),
  audio: $("audio"),
  summary: $("summary"),
  wanderLegend: $("wander-legend"),
  orderLegend: $("order-legend"),
  midi: $("midi"),
};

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

  try {
    const { voices, wanderCount } = await runModel(settings);
    $("result").hidden = false;
    await showResult(resultEls, settings, voices, wanderCount);
    setStatus("");
  } catch (err) {
    console.error(err);
    setStatus(`Something went wrong: ${errorMessage(err)}`, true);
  } finally {
    busy = false;
    updateButton();
  }
}

setupForm();
initPython();
