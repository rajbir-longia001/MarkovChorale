from music21 import corpus, note, expressions, stream
import pickle
import os

FERMATA_DURATION = 1

def store_parts(part_name, n=None):
    file_path = os.path.join("parts", f"{part_name}.pkl")
    selected_parts = []

    for chorale in corpus.chorales.Iterator():
        if n and len(selected_parts) >= n:
            break

        for part in chorale.parts:
            if part.partName and part.partName.strip().lower().startswith(part_name):
                selected_part = []
                # transpose to C
                tonic = chorale.analyze("key").tonic.pitchClass
                offset = 12 - tonic if 12 - tonic < 6 else -tonic

                for elem in part.flatten().stripTies().notesAndRests:
                    # check if it's a note or a rest
                    if isinstance(elem, note.Note):
                        pitch = elem.pitch.midi + offset
                    else:
                        pitch = -1

                    # check for fermatas
                    duration = elem.duration.quarterLength
                    if any(
                        [
                            isinstance(exp, expressions.Fermata)
                            for exp in elem.expressions
                        ]
                    ):
                        duration += FERMATA_DURATION
                    selected_part.append((pitch, duration))
                selected_parts.append(selected_part)
                break
    with open(file_path, "wb") as file:
        pickle.dump(selected_parts, file)

def load_parts(part_name, n=None):
    file_path = os.path.join("parts", f"{part_name}.pkl")
    with open(file_path, "rb") as file:
        parts = pickle.load(file)

    if n:
        return parts[:n]
    return parts

VOICES = ["soprano", "alto", "tenor", "bass"]


def _has_fermata(elem):
    return any(isinstance(exp, expressions.Fermata) for exp in elem.expressions)


def store_chorales(n=None):
    """Stores whole chorales with their parts kept in step, for models that
    look at several voices at once.

    Unlike store_parts, only chorales with all four parts are kept, so every
    voice lists the same chorales in the same order. Fermatas are also handled
    across the whole chorale: wherever any part has a fermata, a beat is added
    at that moment to every part (to whichever note is sounding then), rather
    than only to the parts whose fermata happens to be marked. That keeps the
    parts lined up even where the corpus marks fermatas in some parts only.

    Saves a list of chorales, each a dict mapping voice name to a list of
    (pitch, duration) notes, with pitch -1 for a rest."""
    chorales = []

    for chorale in corpus.chorales.Iterator():
        if n and len(chorales) >= n:
            break

        parts = {}
        for voice in VOICES:
            for part in chorale.parts:
                if part.partName and part.partName.strip().lower().startswith(voice):
                    parts[voice] = part
                    break
        if len(parts) < len(VOICES):
            continue

        # transpose to C
        tonic = chorale.analyze("key").tonic.pitchClass
        offset = 12 - tonic if 12 - tonic < 6 else -tonic

        raw = {}  # voice -> [(pitch, duration, has fermata)]
        for voice, part in parts.items():
            raw[voice] = []
            for elem in part.flatten().stripTies().notesAndRests:
                pitch = elem.pitch.midi + offset if isinstance(elem, note.Note) else -1
                raw[voice].append(
                    (pitch, float(elem.duration.quarterLength), _has_fermata(elem))
                )

        # the moments a fermata ends in any part
        fermata_ends = set()
        for notes in raw.values():
            time = 0.0
            for _, duration, fermata in notes:
                time += duration
                if fermata:
                    fermata_ends.add(time)

        # stretch every part by a beat at each of those moments: the note
        # sounding then (ending at it, or held across it) gets the extra beat
        stored = {}
        for voice, notes in raw.items():
            stored[voice] = []
            time = 0.0
            for pitch, duration, _ in notes:
                start, end = time, time + duration
                extra = sum(1 for t in fermata_ends if start < t <= end)
                stored[voice].append((pitch, duration + extra * FERMATA_DURATION))
                time = end

        chorales.append(stored)

    with open(os.path.join("parts", "chorales.pkl"), "wb") as file:
        pickle.dump(chorales, file)


def load_chorales(n=None):
    """Loads the chorales saved by store_chorales: a list of dicts mapping
    voice name to that voice's notes"""
    with open(os.path.join("parts", "chorales.pkl"), "rb") as file:
        chorales = pickle.load(file)
    return chorales[:n] if n else chorales


if __name__ == "__main__":
    store_parts("soprano")
    store_parts("alto")
    store_parts("tenor")
    store_parts("bass")
    store_chorales()