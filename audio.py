from music21 import pitch, tempo, stream, note
from models import *
from parser import load_parts
import random


def play_melody(n, model, key=None, bpm=120):
    if key is None:
        key = random.choice(range(-6, 6))

    melody = model.generate_melody(n)
    melody_stream = stream.Stream()

    for elem in melody:
        # detect rests
        if elem[0] == -1:
            melody_stream.append(note.Rest(quarterLength=elem[1]))
        else:
            new_note = note.Note()
            new_note.pitch.midi = elem[0] + key
            new_note.duration.quarterLength = elem[1]
            melody_stream.append(new_note)

    tempo_marking = tempo.MetronomeMark(number=bpm, referent="quarter")
    melody_stream.insert(0, tempo_marking)

    print(f"Key: {pitch.Pitch(key).name}\nNumber of notes: {n}")
    melody_stream.show("midi")


def play_chorale(n, models, key=None, bpm=120):
    if key is None:
        key = random.choice(range(-6, 6))

    chorale_stream = stream.Stream()
    for model in models:
        melody = model.generate_melody(n)
        melody_stream = stream.Stream()

        for elem in melody:
            # detect rests
            if elem[0] == -1:
                melody_stream.append(note.Rest(quarterLength=elem[1]))
            else:
                new_note = note.Note()
                new_note.pitch.midi = elem[0] + key
                new_note.duration.quarterLength = elem[1]
                melody_stream.append(new_note)
        chorale_stream.insert(0.0, melody_stream)

    tempo_marking = tempo.MetronomeMark(number=bpm, referent="quarter")
    chorale_stream.insert(0, tempo_marking)

    print(f"Key: {pitch.Pitch(key).name}\nNumber of notes: {n}\nNumber of voices: {len(models)}")
    chorale_stream.show("midi")


def copycat_test(n, model, melodies):
    model_melody = model.generate_melody(n)
    for i, melody in enumerate(melodies):
        if n < len(melody):
            if any([melody[i : i + n] == model_melody for i in range(len(melody) - n)]):
                return True
        elif n > len(melody):
            if any([model_melody[i : i + n] == melody for i in range(n - len(melody))]):
                return True
        elif melody == model_melody:
            return True
    return False


if __name__ == "__main__":
    # soprano_parts = load_parts("soprano", 1)
    # alto_parts = load_parts("alto", 1)
    # tenor_parts = load_parts("tenor", 1)
    # bass_parts = load_parts("bass", 1)

    # soprano_model = BasicMarkov(10)
    # soprano_model.train(soprano_parts)

    # alto_model = BasicMarkov(10)
    # alto_model.train(alto_parts)

    # tenor_model = BasicMarkov(10)
    # tenor_model.train(tenor_parts)

    # bass_model = BasicMarkov(10)
    # bass_model.train(bass_parts)

    # play_chorale(50, [soprano_model, alto_model, tenor_model, bass_model])
    # soprano_parts = load_parts("soprano")
    # ba = WanderMarkov(2, 0.2, 5, 1.0, 10)
    # ba.train(soprano_parts)
    # ma = BasicMarkov(10)
    # ma.train(soprano_parts)
    # play_melody(50, ma)
    # play_melody(50, ba)
    sp = load_parts("soprano")
    for i in range(10):
        bmm = BasicMarkov(i)
        bmm.train(sp)
        if copycat_test(30, bmm, sp):
            print(i)
            break

