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

if __name__ == "__main__":
    store_parts("soprano")
    store_parts("alto")
    store_parts("tenor")
    store_parts("bass")