"""Compares the models by perplexity on chorales they never saw in training.

Perplexity is exp(-average log probability per note): roughly, how many notes
the model was choosing between, on average, each time it predicted the next
one. Lower is better.

How the comparison is kept fair:

  * Split by melody. The corpus repeats itself (43 chorales are exact copies
    of another, and 70 share a soprano tune with another), so chorales with
    the same soprano melody always go to the same side of the split.
    Otherwise the test set would partly be the training set.
  * Train / validation / test. Each model's settings are chosen on the
    validation chorales; the test chorales are used once, for the final
    numbers, with the chosen settings retrained on train + validation.
  * The models are scored exactly as they generate: the same context rules,
    resets and back-off as their generate methods, at temperature 1 (the
    probabilities as trained). For WanderMarkov, whose wanders are hidden,
    the probability of each note sums over every way the model could have
    produced it (forward algorithm).
  * A small floor. BasicMarkov gives probability 0 to any transition it never
    saw, which would make its perplexity infinite. Every model's probability
    is mixed with a tiny uniform share, (1 - FLOOR) * p + FLOOR / vocabulary,
    and the share of test notes that needed the floor (p = 0) is reported
    next to each score. A model with many zeros is mostly being scored on
    the floor, so compare those with care.
  * Polyphonic models are scored on whole chorales, per note: the log
    probability of all four voices together divided by the number of notes in
    all four. So a polyphonic score is comparable to another polyphonic score,
    and NaiveMarkov's is exactly the combination of its voices' monophonic
    scores.

Run:  python evaluate.py            (about a few minutes)
      python evaluate.py --quick    (smaller search, for a fast check)
"""

import argparse
import bisect
import math
import pickle
import random
import sys
import time
from itertools import product

import models

VOICES = ["soprano", "alto", "tenor", "bass"]
NIL = models.BasicMarkov.nil
FLOOR = 1e-3


# ---------------------------------------------------------------------------
# Data
# ---------------------------------------------------------------------------


def load():
    with open("parts/chorales.pkl", "rb") as file:
        chorales = pickle.load(file)
    # drop grace notes (no duration); ChordalMarkov and FollowerMarkov skip
    # them too, so every model sees the same notes
    return [{v: [n for n in c[v] if n[1] > 0] for v in VOICES} for c in chorales]


def split(chorales, seed, valid=0.1, test=0.2):
    """Splits into train / validation / test, keeping chorales with the same
    soprano melody together"""
    groups = {}
    for c in chorales:
        melody = tuple(p for p, _ in c["soprano"] if p != -1)
        groups.setdefault(melody, []).append(c)
    groups = list(groups.values())
    random.Random(seed).shuffle(groups)

    sets = {"test": [], "valid": [], "train": []}
    n = len(chorales)
    for group in groups:
        if len(sets["test"]) < test * n:
            sets["test"] += group
        elif len(sets["valid"]) < valid * n:
            sets["valid"] += group
        else:
            sets["train"] += group
    return sets


# ---------------------------------------------------------------------------
# Probability of each note under each model, mirroring how it generates
# ---------------------------------------------------------------------------


def normalize(counts):
    total = sum(counts.values())
    return {note: count / total for note, count in counts.items()}


def basic_probs(model, melody):
    """BasicMarkov.generate_melody: an unseen context restarts from the
    beginning-of-phrase context"""
    start = (NIL,) * model.order
    context, probs = start, []
    for note in melody:
        if context not in model.states:
            context = start
        counts = model.states[context]
        probs.append(counts.get(note, 0) / sum(counts.values()))
        context = context[1:] + (note,) if model.order else ()
    return probs


def music_probs(model, melody):
    """MusicMarkov.generate_note: smoothed counts for the context (or overall
    counts if it was never seen), plus k for each note it could invent"""
    context, probs = (NIL,) * model.order, []
    for note in melody:
        counts = model.states.get(context, model.counts)
        if model.unseen_notes:
            unseen = {(p, r) for p in model.pitch_bank for r in model.rhythm_bank} - set(counts)
        elif counts is model.counts:
            unseen = set()
        else:
            unseen = set(model.counts) - set(counts)
        total = sum(counts.values()) + model.k * len(unseen)
        if note in counts:
            probs.append(counts[note] / total)
        else:
            probs.append(model.k / total if note in unseen else 0.0)
        context = context[1:] + (note,) if model.order else ()
    return probs


def layered_probs(model, melody):
    history, probs = model._history(()), []
    for note in melody:
        probs.append(model.distribution(history).get(note, 0.0))
        if model.order:
            history = history[1:] + (note,)
    return probs


def wander_probs(model, melody):
    """WanderMarkov.generate_melody, with its hidden state (wandering or not,
    the saved context, the hangover) summed over: the forward algorithm.
    Each hypothesis is ("normal", context, hangover) or
    ("wander", saved context, home note, notes wandered so far)."""
    start = (NIL,) * model.order
    unigram = normalize(model.counts)
    d = model.drunkenness
    limit = model.max_wander_length

    beliefs = {("normal", start, 0): 1.0}
    last_note, probs = None, []
    for note in melody:

        def step(emit):
            """The next beliefs, weighting each branch by emit(distribution)"""
            new = {}

            def add(state, p):
                if p > 0:
                    new[state] = new.get(state, 0.0) + p

            def wander_step(saved, home, wandered, weight):
                p = weight * emit(unigram)
                wandered += 1
                if note == home or (limit is not None and wandered >= limit):
                    add(("normal", saved, model.hangover_time), p)  # back home
                else:
                    add(("wander", saved, home, wandered if limit else 0), p)

            for state, weight in beliefs.items():
                if state[0] == "wander":
                    wander_step(*state[1:], weight)
                    continue
                _, context, hangover = state
                stay = 1.0
                if hangover == 0 and last_note is not None and d > 0:
                    wander_step(context, last_note, 0, weight * d)  # a wander starts here
                    stay = 1 - d
                if context not in model.states:
                    context = start
                p = weight * stay * emit(normalize(model.states[context]))
                add(("normal", context[1:] + (note,) if model.order else (), max(0, hangover - 1)), p)
            return new

        new = step(lambda dist: dist.get(note, 0.0))
        total = sum(new.values())
        probs.append(total)
        if total == 0:
            # no way to produce this note (the floor scores it): move every
            # hypothesis on as if it had been played, like BasicMarkov does
            new = step(lambda dist: 1.0)
            total = sum(new.values())
        beliefs = {s: p / total for s, p in new.items()}
        last_note = note
    return probs


def mono_probs(model, melody):
    if isinstance(model, models.WanderMarkov):
        return wander_probs(model, melody)
    if isinstance(model, models.BasicMarkov):
        return basic_probs(model, melody)
    if isinstance(model, models.MusicMarkov):
        return music_probs(model, melody)
    if isinstance(model, models.LayeredMarkov):
        return layered_probs(model, melody)
    raise TypeError(type(model))


def follower_probs(follower, leader, melody):
    """FollowerMarkov.generate, scoring the real follower line against the
    real line of the voice it follows"""
    onsets = follower._onsets(leader)
    probs = []
    for j, (note, onset) in enumerate(zip(melody, follower._onsets(melody))):
        i = max(0, bisect.bisect_right(onsets, onset) - 1)
        together = onsets[i] == onset
        dist = follower._distribution(follower._contexts(leader, i, together, melody[:j]))
        probs.append(dist.get(note, 0.0))
    return probs


# ---------------------------------------------------------------------------
# Scores
# ---------------------------------------------------------------------------


class Score:
    """Log probabilities collected per chorale, so the total and a bootstrap
    interval can be computed"""

    def __init__(self):
        self.chorales = []  # (sum of log p, number of notes, number of zeros)

    def add(self, prob_lists, vocab_sizes, n_notes):
        """prob_lists: one list of probabilities per scored sequence, each
        floored with the matching vocabulary size; n_notes: the notes they
        cover (differs from the number of probabilities for chords)"""
        logp, zeros = 0.0, 0
        for probs, size in zip(prob_lists, vocab_sizes):
            for p in probs:
                zeros += p == 0
                logp += math.log((1 - FLOOR) * p + FLOOR / size)
        self.chorales.append((logp, n_notes, zeros, sum(len(p) for p in prob_lists)))

    @staticmethod
    def _ppl(rows):
        return math.exp(-sum(r[0] for r in rows) / sum(r[1] for r in rows))

    @property
    def perplexity(self):
        return self._ppl(self.chorales)

    @property
    def zero_rate(self):
        return sum(r[2] for r in self.chorales) / sum(r[3] for r in self.chorales)

    def interval(self, seed=0, rounds=1000):
        """95% bootstrap interval, resampling test chorales"""
        rng = random.Random(seed)
        n = len(self.chorales)
        samples = sorted(
            self._ppl([self.chorales[rng.randrange(n)] for _ in range(n)]) for _ in range(rounds)
        )
        return samples[int(0.025 * rounds)], samples[int(0.975 * rounds) - 1]


def vocabularies(chorales):
    """Every distinct note per voice, and every distinct SATB chord, in the
    whole corpus: the floor spreads over these"""
    notes = {v: {n for c in chorales for n in c[v]} for v in VOICES}
    chords = {ch for c in chorales for ch in models.ChordalMarkov.to_chords([c[v] for v in VOICES])}
    return {v: len(s) for v, s in notes.items()}, len(chords)


# ---------------------------------------------------------------------------
# The models and the settings searched for each
# ---------------------------------------------------------------------------


def mono_families(quick, pitch_banks):
    """name -> list of (description, factory(voice)) to try"""
    orders = [1, 2, 3] if quick else [0, 1, 2, 3, 4]
    weights = [0.5, 0.8] if quick else [0.3, 0.5, 0.7, 0.8, 0.9]
    return {
        "BasicMarkov": [(f"order {o}", lambda v, o=o: models.BasicMarkov(o)) for o in orders],
        "MusicMarkov": [
            (f"order {o}, k {k}", lambda v, o=o, k=k: models.MusicMarkov(o, k=k, pitch_bank=pitch_banks[v]))
            for o in ([1, 2] if quick else [1, 2, 3])
            for k in ([0.1, 1] if quick else [0.01, 0.1, 0.5, 1])
        ],
        "WanderMarkov": [
            (
                f"order {o}, drunkenness {d}, hangover {h}",
                lambda v, o=o, d=d, h=h: models.WanderMarkov(o, drunkenness=d, hangover_time=h),
            )
            for o in ([1, 2] if quick else [1, 2, 3])
            for d in ([0.05, 0.2] if quick else [0.02, 0.05, 0.1, 0.2])
            for h in ([0] if quick else [0, 2])
        ],
        "LayeredMarkov": [
            (f"order {o}, weight {w}", lambda v, o=o, w=w: models.LayeredMarkov(o, [w] * o))
            for o in ([1, 2, 3] if quick else [1, 2, 3, 4, 5])
            for w in weights
        ],
    }


def score_mono(factory, voice, train, test, vocab):
    model = factory(voice)
    model.train([c[voice] for c in train])
    score = Score()
    for c in test:
        score.add([mono_probs(model, c[voice])], [vocab[voice]], len(c[voice]))
    return score


def score_naive(factories, train, test, vocab):
    """factories: voice -> model factory"""
    trained = {}
    for v in VOICES:
        trained[v] = factories[v](v)
        trained[v].train([c[v] for c in train])
    score = Score()
    for c in test:
        score.add(
            [mono_probs(trained[v], c[v]) for v in VOICES],
            [vocab[v] for v in VOICES],
            sum(len(c[v]) for v in VOICES),
        )
    return score


def score_chordal(make_model, train, test, chord_vocab):
    poly = models.ChordalMarkov(make_model())
    poly.train({v: [c[v] for c in train] for v in VOICES})
    score = Score()
    for c in test:
        chords = models.ChordalMarkov.to_chords([c[v] for v in VOICES])
        score.add([mono_probs(poly.model, chords)], [chord_vocab], sum(len(c[v]) for v in VOICES))
    return score


def score_ftl(leader_factory, leader, follows, options, train, test, vocab):
    poly = models.FollowTheLeader(leader_factory(leader), leader, follows, **options)
    poly.train({v: [c[v] for c in train] for v in VOICES})
    score = Score()
    for c in test:
        probs = [mono_probs(poly.leader_model, c[leader])]
        probs += [follower_probs(poly.followers[v], c[t], c[v]) for v, t in follows.items()]
        score.add(probs, [vocab[leader]] + [vocab[v] for v in follows], sum(len(c[v]) for v in VOICES))
    return score


FOLLOW_SETUPS = {
    "chain S→A→T→B": ("soprano", {"alto": "soprano", "tenor": "alto", "bass": "tenor"}),
    "all follow soprano": ("soprano", {"alto": "soprano", "tenor": "soprano", "bass": "soprano"}),
    "all follow bass": ("bass", {"soprano": "bass", "alto": "bass", "tenor": "bass"}),
    "B leads; S←B, A←S, T←B": ("bass", {"soprano": "bass", "alto": "soprano", "tenor": "bass"}),
}


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------


def best(candidates, evaluate):
    """(description, item, validation score) of the candidate with the lowest
    validation perplexity"""
    scored = [(desc, item, evaluate(item)) for desc, item in candidates]
    return min(scored, key=lambda s: s[2].perplexity)


def fmt(score, interval=True):
    text = f"{score.perplexity:7.2f}"
    if interval:
        lo, hi = score.interval()
        text += f"  ({lo:.2f}–{hi:.2f})"
    return text + f"  {100 * score.zero_rate:5.1f}%"


def main():
    global FLOOR
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--seed", type=int, default=0, help="seed for the train/test split")
    parser.add_argument("--quick", action="store_true", help="search fewer settings")
    parser.add_argument("--floor", type=float, default=FLOOR, help=f"probability floor (default {FLOOR})")
    args = parser.parse_args()
    FLOOR = args.floor
    sys.stdout.reconfigure(encoding="utf-8")  # the Windows console can't print arrows otherwise
    started = time.time()

    chorales = load()
    sets = split(chorales, args.seed)
    vocab, chord_vocab = vocabularies(chorales)
    train, valid, test = sets["train"], sets["valid"], sets["test"]
    full_train = train + valid
    print(
        f"{len(train)} training, {len(valid)} validation and {len(test)} test chorales "
        f"(split by melody, seed {args.seed}); floor {FLOOR}\n"
    )

    # the smoothed model's pitch bank: each part's range, as on the website
    pitch_banks = {}
    for v in VOICES:
        pitches = [p for c in full_train for p, _ in c[v] if p != -1]
        pitch_banks[v] = [-1] + list(range(min(pitches), max(pitches) + 1))

    # ---- monophonic: choose each family's settings per voice on validation
    families = mono_families(args.quick, pitch_banks)
    print("MONOPHONIC — test perplexity per note (95% interval) and share of notes given p = 0")
    print("settings chosen on the validation chorales\n")
    chosen = {}  # family -> voice -> (description, factory)
    for family, candidates in families.items():
        print(family)
        chosen[family] = {}
        for v in VOICES:
            desc, factory, _ = best(candidates, lambda f: score_mono(f, v, train, valid, vocab))
            chosen[family][v] = (desc, factory)
            test_score = score_mono(factory, v, full_train, test, vocab)
            print(f"  {v:8} {fmt(test_score)}   [{desc}]")
        print()

    # ---- polyphonic, all four voices
    print("POLYPHONIC (SATB) — test perplexity per note across all four voices\n")

    print("NaiveMarkov (each voice uses the settings chosen above)")
    naive = {}
    for family in families:
        factories = {v: chosen[family][v][1] for v in VOICES}
        naive[family] = score_naive(factories, full_train, test, vocab)
        print(f"  {family:14} {fmt(naive[family])}")
    print()

    print("ChordalMarkov")
    chord_candidates = {
        "BasicMarkov": [(f"order {o}", lambda o=o: models.BasicMarkov(o)) for o in [0, 1, 2]],
        "LayeredMarkov": [
            (f"order {o}, weight {w}", lambda o=o, w=w: models.LayeredMarkov(o, [w] * o))
            for o in [1, 2, 3]
            for w in ([0.5, 0.8] if args.quick else [0.3, 0.5, 0.7, 0.9])
        ],
        "WanderMarkov": [
            (f"order {o}, drunkenness {d}", lambda o=o, d=d: models.WanderMarkov(o, drunkenness=d))
            for o in [1, 2]
            for d in ([0.05, 0.2] if args.quick else [0.02, 0.05, 0.1, 0.2])
        ],
    }
    for family, candidates in chord_candidates.items():
        desc, make, _ = best(candidates, lambda m: score_chordal(m, train, valid, chord_vocab))
        print(f"  {family:14} {fmt(score_chordal(make, full_train, test, chord_vocab))}   [{desc}]")
    print()

    # Follow the Leader: the leader uses the best monophonic family for its
    # voice; follower settings are chosen per setup on validation
    print("FollowTheLeader (leader: best monophonic model for its voice)")
    follower_grid = [
        dict(leader_order=lo, own_order=oo, weight=w)
        for lo in ([1, 2] if args.quick else [1, 2, 3])
        for oo in ([0, 1] if args.quick else [0, 1, 2])
        for w in ([0.7] if args.quick else [0.5, 0.7, 0.9])
    ]
    for name, (leader, follows) in FOLLOW_SETUPS.items():
        # best leader: the family whose chosen settings did best on validation
        leaders = [
            (f"{family} {chosen[family][leader][0]}", chosen[family][leader][1]) for family in families
        ]
        leader_desc, leader_factory, _ = best(
            leaders, lambda f: score_mono(f, leader, train, valid, vocab)
        )
        options_desc, options, _ = best(
            [(", ".join(f"{k} {v}" for k, v in o.items()), o) for o in follower_grid],
            lambda o: score_ftl(leader_factory, leader, follows, o, train, valid, vocab),
        )
        test_score = score_ftl(leader_factory, leader, follows, options, full_train, test, vocab)
        print(f"  {name:24} {fmt(test_score)}   [leader {leader_desc}; followers {options_desc}]")

    print(f"\ndone in {time.time() - started:.0f}s")


if __name__ == "__main__":
    main()
