"""Glue between the web page and models.py, run in the browser by Pyodide."""

import json

import models

# part name -> list of phrases, each a list of (pitch, duration) tuples
_parts = {}


def load_part(name, text):
    """Stores a part's training data from the JSON written by export_data.py"""
    _parts[name] = [[tuple(note) for note in phrase] for phrase in json.loads(text)]
    return len(_parts[name])


def _build_model(name, params, data):
    if name == "BasicMarkov":
        return models.BasicMarkov(params["order"], temperature=params["temperature"])

    if name == "MusicMarkov":
        # draw unseen pitches from the part's own range rather than the
        # model's generic default, so e.g. the bass doesn't get soprano notes
        pitches = [p for phrase in data for p, _ in phrase if p != -1]
        pitch_bank = [-1] + list(range(min(pitches), max(pitches) + 1))
        return models.MusicMarkov(
            params["order"],
            k=params["k"],
            unseen_notes=params["unseen_notes"],
            pitch_bank=pitch_bank,
            temperature=params["temperature"],
        )

    if name == "WanderMarkov":
        return models.WanderMarkov(
            params["order"],
            drunkenness=params["drunkenness"],
            hangover_time=params["hangover_time"],
            temperature=params["temperature"],
            max_wander_length=params["max_wander_length"] or None,
        )

    raise ValueError(f"unknown model {name}")


def generate(spec_json):
    """Trains the requested model and generates a melody.

    spec_json: {"model", "part", "chorales" (0 = all), "length", "params"}
    returns:   {"notes": [[pitch, duration], ...], "wanders": [[start, end], ...]}
    """
    spec = json.loads(spec_json)
    data = _parts[spec["part"]]
    if spec["chorales"]:
        data = data[: spec["chorales"]]

    model = _build_model(spec["model"], spec["params"], data)
    model.train(data)
    notes = model.generate_melody(spec["length"])

    return json.dumps(
        {
            "notes": [list(note) for note in notes],
            "wanders": [list(w) for w in getattr(model, "wanders", [])],
        }
    )
