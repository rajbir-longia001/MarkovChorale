"""Glue between the web page and models.py, run in the browser by Pyodide."""

import json

import models

# part name -> list of phrases, each a list of (pitch, duration) tuples
_parts = {}


# whole chorales with their parts in step: voice -> list of phrases, where
# phrase i of every voice is the same chorale
_chorales = {}


def load_part(name, text):
    """Stores a part's training data from the JSON written by export_data.py"""
    _parts[name] = [[tuple(note) for note in phrase] for phrase in json.loads(text)]
    return len(_parts[name])


def load_chorales(text):
    """Stores the aligned chorales from chorales.json (export_data.py)"""
    chorales = json.loads(text)
    for voice in chorales[0]:
        _chorales[voice] = [[tuple(note) for note in c[voice]] for c in chorales]
    return len(chorales)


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

    if name == "LayeredMarkov":
        return models.LayeredMarkov(
            params["order"],
            weights=params["weights"],
            temperature=params["temperature"],
        )

    raise ValueError(f"unknown model {name}")


def generate(spec_json):
    """Trains the requested model and generates a melody.

    spec_json: {"model", "part", "chorales" (0 = all), "length", "params"}
    returns:   {"notes": [[pitch, duration], ...], "wanders": [[start, end], ...],
                "orders": [order credited with each note, ...] or None}
    """
    spec = json.loads(spec_json)
    data = _parts[spec["part"]]
    if spec["chorales"]:
        data = data[: spec["chorales"]]

    model = _build_model(spec["model"], spec["params"], data)
    model.train(data)
    notes = model.generate_melody(spec["length"])

    return json.dumps(_voice_result(model, notes))


def _voice_result(model, notes):
    """A melody plus the details some models keep about it, trimmed to the
    melody (NaiveMarkov can cut a voice's melody short)"""
    orders = getattr(model, "orders", None)
    return {
        "notes": [list(note) for note in notes],
        "wanders": [
            [start, min(end, len(notes))]
            for start, end in getattr(model, "wanders", [])
            if start < len(notes)
        ],
        "orders": orders[: len(notes)] if orders is not None else None,
    }


def _chord_result(poly, voice, notes):
    """A voice of a ChordalMarkov chorale, with the underlying model's
    per-chord details turned into per-note ones: a note is credited to the
    order of the chord it starts in, and is part of a wander if it starts
    during one"""
    starts = poly.note_chords[voice]
    orders = getattr(poly.model, "orders", None)
    wanders = getattr(poly.model, "wanders", [])

    in_wander = [any(s <= c < e for s, e in wanders) for c in starts]
    note_wanders = []
    for j, inside in enumerate(in_wander):
        if inside and (j == 0 or not in_wander[j - 1]):
            note_wanders.append([j, j + 1])
        elif inside:
            note_wanders[-1][1] = j + 1

    return {
        "notes": [list(note) for note in notes],
        "wanders": note_wanders,
        "orders": [orders[c] for c in starts] if orders is not None else None,
    }


def generate_poly(spec_json):
    """Trains a polyphonic model and generates a chorale.

    spec_json: {"poly_model", "model", "voices" (part names, top first),
                "chorales" (0 = all), "bars", "params"}
    returns:   {"voices": [{"part", "notes", "wanders", "orders"}, ...]}
    """
    spec = json.loads(spec_json)
    beats = spec["bars"] * 4  # 4/4 bars

    if spec["poly_model"] == "NaiveMarkov":
        data = {}
        for part in spec["voices"]:
            data[part] = _parts[part][: spec["chorales"]] if spec["chorales"] else _parts[part]

        # each voice gets its own copy of the chosen monophonic model
        voices = {part: _build_model(spec["model"], spec["params"], data[part]) for part in spec["voices"]}
        poly = models.NaiveMarkov(voices)
        poly.train(data)
        chorale = poly.generate_chorale(beats)
        results = [_voice_result(voices[part], chorale[part]) for part in spec["voices"]]
        # every voice wanders on its own
        wander_count = sum(len(r["wanders"]) for r in results)

    elif spec["poly_model"] == "ChordalMarkov":
        # the voices come from the aligned chorales, so chords line up
        data = {}
        for part in spec["voices"]:
            data[part] = _chorales[part][: spec["chorales"]] if spec["chorales"] else _chorales[part]

        poly = models.ChordalMarkov(_build_model(spec["model"], spec["params"], None))
        poly.train(data)
        chorale = poly.generate_chorale(beats)
        results = [_chord_result(poly, part, chorale[part]) for part in spec["voices"]]
        # all the voices wander together, a chord at a time
        n_chords = len(poly.chords)
        wander_count = sum(1 for s, _ in getattr(poly.model, "wanders", []) if s < n_chords)

    elif spec["poly_model"] == "FollowTheLeader":
        # spec["voices"] lists the leader first, then the followers;
        # spec["follows"] maps each follower to the voice it follows. Followers
        # are paired note for note with that voice, so use the aligned chorales
        data = {}
        for part in spec["voices"]:
            data[part] = _chorales[part][: spec["chorales"]] if spec["chorales"] else _chorales[part]

        leader = spec["voices"][0]
        leader_model = _build_model(spec["model"], spec["params"], data[leader])
        poly = models.FollowTheLeader(leader_model, leader, spec["follows"], **spec["follower"])
        poly.train(data)
        chorale = poly.generate_chorale(beats)
        results = [_voice_result(leader_model, chorale[leader])]
        # followers keep no wanders or orders of their own
        results += [
            {"notes": [list(note) for note in chorale[part]], "wanders": [], "orders": None}
            for part in spec["voices"][1:]
        ]
        wander_count = len(results[0]["wanders"])

    else:
        raise ValueError(f"unknown polyphonic model {spec['poly_model']}")

    return json.dumps(
        {
            "voices": [{"part": part, **result} for part, result in zip(spec["voices"], results)],
            "wander_count": wander_count,
        }
    )
