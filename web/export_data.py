"""Exports the pickled chorale parts in parts/ to JSON for the web page.

Run from anywhere with the project's Python environment:
    python web/export_data.py
"""

import json
import os
import pickle

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PARTS = ["soprano", "alto", "tenor", "bass"]


def main():
    out_dir = os.path.join(ROOT, "web", "data")
    os.makedirs(out_dir, exist_ok=True)

    for part in PARTS:
        with open(os.path.join(ROOT, "parts", f"{part}.pkl"), "rb") as file:
            phrases = pickle.load(file)

        # each note is a (midi pitch or -1 for a rest, duration in quarters) pair
        data = [[[int(p), float(d)] for p, d in phrase] for phrase in phrases]

        with open(os.path.join(out_dir, f"{part}.json"), "w") as file:
            json.dump(data, file, separators=(",", ":"))
        print(f"{part}: {len(data)} chorales")

    # whole chorales with their parts kept in step (parser.store_chorales),
    # for models that look at several voices at once
    with open(os.path.join(ROOT, "parts", "chorales.pkl"), "rb") as file:
        chorales = pickle.load(file)
    data = [
        {voice: [[int(p), float(d)] for p, d in notes] for voice, notes in chorale.items()}
        for chorale in chorales
    ]
    with open(os.path.join(out_dir, "chorales.json"), "w") as file:
        json.dump(data, file, separators=(",", ":"))
    print(f"chorales (all parts aligned): {len(data)} chorales")


if __name__ == "__main__":
    main()
