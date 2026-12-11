import bisect
import random


class BasicMarkov:
    nil = (None, None)

    def __init__(self, order, temperature=1.0):
        """Initializes basic Markov model of specified order.

        temperature controls how adventurous generation is:
          1    -> sample from the trained probabilities as-is
          < 1  -> favour the most common transitions (0 = always pick the most common)
          > 1  -> flatten the distribution, making rare transitions more likely
        """
        if temperature < 0:
            raise ValueError("temperature must be >= 0")
        self.order = order
        self.temperature = temperature

    def train(self, data):
        """Trains model on provided data, storing states and their
        respective transition probabilities in a nested dictionary"""
        self.states = {}

        for phrase in data:
            # pad phrase to contain nil context (starting from nothing)
            padded = [
                BasicMarkov.nil,
            ] * self.order + phrase

            # loop through notes, counting their occurrences
            for i in range(len(phrase)):
                state = tuple(padded[i : i + self.order])
                next = phrase[i]

                if state in self.states:
                    self.states[state][next] = self.states[state].get(next, 0) + 1
                else:
                    self.states[state] = {next: 1}

    @staticmethod
    def _sample(counts, temperature):
        """Samples a note from counts after applying temperature"""
        if temperature < 0:
            raise ValueError("temperature must be >= 0")
        if temperature == 0:
            return max(counts, key=counts.get)

        # weight = count ** (1 / T); dividing by the largest count first keeps
        # small temperatures from overflowing the float
        exponent = 1 / temperature
        top = max(counts.values())
        weights = {note: (count / top) ** exponent for note, count in counts.items()}

        N = random.random() * sum(weights.values())
        for note, weight in weights.items():
            N -= weight
            if N <= 0:
                return note
        # float rounding can leave N slightly above 0; take the last note
        return note

    def generate_note(self, context=None, temperature=None):
        """Generates next note based on current context"""
        if temperature is None:
            temperature = self.temperature
        if context not in self.states:
            context = (BasicMarkov.nil,) * self.order
        return self._sample(self.states[context], temperature)

    def generate_melody(self, n, context=None, temperature=None):
        """Generates melody consisting of n notes
        based on current context or none at all"""
        notes = []
        for _ in range(n):
            if context not in self.states:
                context = (BasicMarkov.nil,) * self.order
            notes.append(self.generate_note(context, temperature))
            # with order 0 the context is always empty
            context = context[1:] + (notes[-1],) if self.order else ()
        return notes


class MusicMarkov:
    nil = (None, None)
    pitch_bank = [-1] + list(range(50, 80))
    rhythm_bank = [0.25, 0.5, 0.75, 1, 1.5, 2, 2.5, 3, 3.5, 4]

    def __init__(
        self,
        order,
        k=1,
        unseen_notes=False,
        pitch_bank=None,
        rhythm_bank=None,
        temperature=1.0,
    ):
        """Initializes model of specified order with optional pitch and
        rhythm bank from which to generate random notes.
        """
        self.order = order
        self.k = k
        self.unseen_notes = unseen_notes
        self.temperature = temperature
        self.pitch_bank = list(pitch_bank if pitch_bank else MusicMarkov.pitch_bank)
        self.rhythm_bank = list(rhythm_bank if rhythm_bank else MusicMarkov.rhythm_bank)

    def generate_random_note(self):
        return (random.choice(self.pitch_bank), random.choice(self.rhythm_bank))

    def train(self, data):
        self.states = {}
        self.counts = {}

        for phrase in data:
            # pad phrase to contain nil context (starting from nothing)
            padded = [
                MusicMarkov.nil,
            ] * self.order + phrase

            # loop through notes, counting their occurrences
            for i in range(len(phrase)):
                state = tuple(padded[i : i + self.order])
                next = phrase[i]

                if state in self.states:
                    self.states[state][next] = self.states[state].get(next, 0) + 1
                else:
                    self.states[state] = {next: 1}

                self.counts[next] = self.counts.get(next, 0) + 1

        # give every note, even those that didn't appear in training data
        # an additional count of k
        for state in self.states:
            for next in self.states[state]:
                self.states[state][next] += self.k

        for state in self.counts:
            self.counts[state] += self.k

    def generate_note(self, context=None, temperature=None):
        if context is None:
            context = (MusicMarkov.nil,) * self.order
        if temperature is None:
            temperature = self.temperature
        if temperature < 0:
            raise ValueError("temperature must be >= 0")

        counts = self.states[context] if context in self.states else self.counts

        # temperature 0: deterministic, pick the most common continuation
        if temperature == 0:
            return max(counts, key=counts.get)

        # number of notes that can still be generated but weren't seen in this context
        if self.unseen_notes:
            # only count bank notes, since the fallback below draws from the banks
            n_unseen = sum(
                1
                for p in self.pitch_bank
                for r in self.rhythm_bank
                if (p, r) not in counts
            )
        else:
            # counts is always a subset of self.counts
            n_unseen = len(self.counts) - len(counts)

        # apply temperature: weight = count ** (1 / T). Counts are divided by the
        # largest count first so small temperatures can't overflow the float.
        exponent = 1 / temperature
        top = max(counts.values())
        weights = {note: (count / top) ** exponent for note, count in counts.items()}
        unseen_weight = (self.k / top) ** exponent

        N = random.random() * (sum(weights.values()) + unseen_weight * n_unseen)

        for state, weight in weights.items():
            N -= weight
            if N <= 0:
                return state

        # float rounding can leave N slightly above 0 when there are no unseen
        # notes to fall back on; take the last note rather than loop forever
        if n_unseen == 0 or unseen_weight == 0:
            return state

        # generate random note from list of notes seen in training data
        if not self.unseen_notes:
            random_note = random.choice(list(self.counts))
            while random_note in counts and counts is not self.counts:
                random_note = random.choice(list(self.counts))
            return random_note
        
        # generate random note from pitch bank
        random_note = self.generate_random_note()
        while random_note in counts:
            random_note = self.generate_random_note()
        return random_note

    def generate_melody(self, n, context=None, temperature=None):
        if context is None:
            context = (MusicMarkov.nil,) * self.order

        notes = []
        for _ in range(n):
            notes.append(self.generate_note(context, temperature))
            # with order 0 the context is always empty
            context = context[1:] + (notes[-1],) if self.order else ()
        return notes


class WanderMarkov(BasicMarkov):
    """BasicMarkov that occasionally "wanders": it sets its context aside and
    plays notes drawn from the overall note distribution of the training data
    until it lands back on the note it left from, hits max_wander_length, or
    the melody ends, then resumes from the saved context."""

    def __init__(
        self,
        order,
        drunkenness=0.0,
        hangover_time=0,
        temperature=1.0,
        max_wander_length=None,
    ):
        """
        drunkenness       - chance (0 to 1) of starting a wander on any step
                            that isn't already part of a wander or a hangover
        hangover_time     - number of steps after a wander during which no new
                            wander can start
        temperature       - 1 samples the trained probabilities as-is; < 1
                            favours common choices (0 = always the most
                            common); > 1 flattens them. Applies to the
                            transition probabilities normally and to the
                            overall note distribution while wandering
        max_wander_length - most notes a single wander can last before the
                            model gives up and resumes; None = no limit
        """
        super().__init__(order, temperature)
        if not 0 <= drunkenness <= 1:
            raise ValueError("drunkenness must be between 0 and 1")
        if hangover_time < 0:
            raise ValueError("hangover_time must be >= 0")
        if max_wander_length is not None and max_wander_length < 1:
            raise ValueError("max_wander_length must be >= 1 or None")
        self.drunkenness = drunkenness
        self.hangover_time = hangover_time
        self.max_wander_length = max_wander_length

        # (start, end) index ranges of the wanders in the last generated
        # melody, end exclusive: melody[start:end] is the wander
        self.wanders = []

    def train(self, data):
        """Trains like BasicMarkov, and also counts how often each note occurs
        overall, which is the distribution wanders sample from"""
        super().train(data)

        # every occurrence of a note is counted exactly once as some state's
        # next note, so summing the transitions gives the overall counts
        self.counts = {}
        for transitions in self.states.values():
            for note, count in transitions.items():
                self.counts[note] = self.counts.get(note, 0) + count

    def generate_wander_note(self, temperature=None):
        """Generates a note ignoring context, using the overall note distribution"""
        if temperature is None:
            temperature = self.temperature
        return self._sample(self.counts, temperature)

    def generate_melody(self, n, context=None, temperature=None):
        """Generates melody consisting of n notes based on current context or
        none at all, wandering off now and then. Afterwards, self.wanders
        holds the (start, end) index range of each wander in the melody."""
        if temperature is None:
            temperature = self.temperature
        if context not in self.states:
            context = (BasicMarkov.nil,) * self.order

        # the note a wander leaves from and must return to; with no notes
        # played yet there is nothing to return to, so no wander can start
        last_note = context[-1] if context and context[-1] != BasicMarkov.nil else None

        saved_context = None  # set only while wandering
        home_note = None
        wander_start = None
        hangover = 0
        self.wanders = []

        notes = []
        for i in range(n):
            wandering = saved_context is not None

            if (
                not wandering
                and hangover == 0
                and last_note is not None
                and random.random() < self.drunkenness
            ):
                saved_context = context
                home_note = last_note
                wander_start = i
                wandering = True

            if wandering:
                note = self.generate_wander_note(temperature)
                wander_length = i + 1 - wander_start
                if note == home_note or (
                    self.max_wander_length is not None
                    and wander_length >= self.max_wander_length
                ):
                    # back where we started (or out of time): resume from the
                    # saved context
                    self.wanders.append((wander_start, i + 1))
                    context = saved_context
                    saved_context = None
                    hangover = self.hangover_time
            else:
                if hangover > 0:
                    hangover -= 1
                if context not in self.states:
                    context = (BasicMarkov.nil,) * self.order
                note = self.generate_note(context, temperature)
                # with order 0 the context is always empty
                context = context[1:] + (note,) if self.order else ()

            notes.append(note)
            last_note = note

        # a wander still going when the melody ended
        if saved_context is not None:
            self.wanders.append((wander_start, n))

        return notes


class LayeredMarkov:
    """Stack of BasicMarkov models of every order from n down to 0 (the
    unigram), combined with recursive Jelinek-Mercer interpolation:

        P_k(note | last k notes) = w_k * count_k(context, note) / count_k(context)
                                   + (1 - w_k) * P_(k-1)(note | last k-1 notes)
        P_0(note) = how often the note occurs overall

    so w_k is the chance of letting order k pick the note, given that no
    higher order already did. If order k never saw the current context, it
    is skipped and its share passes down to order k-1."""

    nil = BasicMarkov.nil

    def __init__(self, order, weights=None, temperature=1.0):
        """
        order       - the highest order n; the model uses orders n, n-1, ..., 0
        weights     - one weight per order from n down to 1, each from 0 to 1:
                      the share of the probability that order keeps, with
                      the rest passed down to the orders below. The unigram
                      gets whatever is left, so the weights never have to sum
                      to anything. Defaults to 0.5 for every order. To give
                      each order a fixed share that sums to 1 instead, use
                      LayeredMarkov.from_weights.
        temperature - applied to the final interpolated probabilities: 1 uses
                      them as-is; < 1 favours likely notes (0 = always the
                      most likely); > 1 flattens them
        """
        if not isinstance(order, int) or order < 0:
            raise ValueError("order must be a whole number >= 0")
        if weights is None:
            weights = [0.5] * order
        weights = [float(w) for w in weights]
        if len(weights) != order:
            raise ValueError(
                f"expected {order} weights (one per order from {order} down to 1), "
                f"got {len(weights)}"
            )
        if any(not 0 <= w <= 1 for w in weights):
            raise ValueError("weights must be between 0 and 1")
        if temperature < 0:
            raise ValueError("temperature must be >= 0")

        self.order = order
        self.weights = weights
        self.temperature = temperature
        # models[i] has order (order - i), so models[-1] is the unigram
        self.models = [BasicMarkov(k) for k in range(order, -1, -1)]

        # the order credited with each note of the last generated melody
        self.orders = []

    @classmethod
    def from_weights(cls, order, weights, temperature=1.0):
        """Builds a model from flat weights: one per order from n down to 0,
        each from 0 to 1, summing to 1. weights[i] is the chance of using
        order n - i whenever every order has seen its context."""
        weights = [float(w) for w in weights]
        if len(weights) != order + 1:
            raise ValueError(
                f"expected {order + 1} weights (one per order from {order} down to 0), "
                f"got {len(weights)}"
            )
        if any(not 0 <= w <= 1 for w in weights):
            raise ValueError("weights must be between 0 and 1")
        if abs(sum(weights) - 1) > 1e-9:
            raise ValueError(f"weights must sum to 1, not {sum(weights)}")

        # each order keeps its share of what the orders above it left over
        recursive = []
        remaining = 1.0
        for w in weights[:-1]:
            recursive.append(min(1.0, w / remaining) if remaining > 0 else 0.0)
            remaining -= w
        return cls(order, recursive, temperature)

    def effective_weights(self):
        """The chance of using each order, from n down to 0, when every order
        has seen its context. Always sums to 1."""
        flat = []
        remaining = 1.0
        for w in self.weights:
            flat.append(remaining * w)
            remaining *= 1 - w
        flat.append(remaining)
        return flat

    def train(self, data):
        """Trains every order on the same data"""
        for model in self.models:
            model.train(data)

    def _history(self, context):
        """The last `order` notes of context, padded with nil at the start"""
        if self.order == 0:
            return ()
        context = tuple(context or ())[-self.order :]
        return (self.nil,) * (self.order - len(context)) + context

    def _layers(self, history):
        """The orders that take part given the history, as
        (order, probability given to that order, its counts), highest first"""
        # work down from order n: each order whose context was seen takes its
        # weight's share of whatever probability the orders above it left
        layers = []
        remaining = 1.0
        for model, w in zip(self.models[:-1], self.weights):
            counts = model.states.get(history[self.order - model.order :])
            if counts is None:
                continue  # unseen context: move down an order
            layers.append((model.order, remaining * w, counts))
            remaining *= 1 - w

        layers.append((0, remaining, self.models[-1].states[()]))
        return [layer for layer in layers if layer[1] > 0]

    @staticmethod
    def _mix(layers):
        """Combines the orders' probabilities, each scaled by its share"""
        dist = {}
        for _, share, counts in layers:
            total = sum(counts.values())
            for note, count in counts.items():
                dist[note] = dist.get(note, 0) + share * count / total
        return dist

    def distribution(self, context=None):
        """Interpolated probability of every note given the preceding notes"""
        return self._mix(self._layers(self._history(context)))

    @staticmethod
    def _credit(layers, note):
        """Picks which order gets the credit for a note, in proportion to the
        chance that order would have picked it: its share times the
        probability it gave the note. At temperature 1 this matches choosing
        an order by its share and letting it pick the note."""
        chances = []
        for order, share, counts in layers:
            count = counts.get(note, 0)
            if count:
                chances.append((order, share * count / sum(counts.values())))

        N = random.random() * sum(chance for _, chance in chances)
        for order, chance in chances:
            N -= chance
            if N <= 0:
                return order
        # float rounding can leave N slightly above 0; take the last order
        return order

    def _generate(self, history, temperature):
        """Generates the next note and the order credited with it"""
        layers = self._layers(history)
        note = BasicMarkov._sample(self._mix(layers), temperature)
        return note, self._credit(layers, note)

    def generate_note(self, context=None, temperature=None):
        """Generates the next note given the preceding notes (any length;
        only the last `order` are used)"""
        if temperature is None:
            temperature = self.temperature
        return self._generate(self._history(context), temperature)[0]

    def generate_melody(self, n, context=None, temperature=None):
        """Generates melody consisting of n notes based on current context or
        none at all. Afterwards, self.orders holds the order credited with
        each note."""
        if temperature is None:
            temperature = self.temperature
        history = self._history(context)
        notes = []
        self.orders = []
        for _ in range(n):
            note, order = self._generate(history, temperature)
            notes.append(note)
            self.orders.append(order)
            if self.order:
                history = history[1:] + (note,)
        return notes


class NaiveMarkov:
    """Polyphonic model made of independent monophonic models, one per voice,
    that know nothing about each other. The only coordination is that every
    voice lasts exactly the same number of beats (and, when played, shares a
    key, since all the training data is in C)."""

    def __init__(self, voices):
        """
        voices - dict mapping each voice's name (e.g. "soprano") to the
                 monophonic model that generates it: any object with
                 train(data) and generate_melody(n), such as BasicMarkov
        """
        if not voices:
            raise ValueError("NaiveMarkov needs at least one voice")
        self.voices = dict(voices)

    def train(self, data):
        """data - dict mapping each voice's name to its training phrases"""
        missing = [name for name in self.voices if name not in data]
        if missing:
            raise ValueError(f"no training data for {', '.join(missing)}")
        for name, model in self.voices.items():
            model.train(data[name])

    @staticmethod
    def _fill(model, beats):
        """Generates a melody lasting exactly `beats` quarter notes,
        shortening its last note if it runs over"""
        n = max(8, int(beats))  # first guess: about one note per beat
        while True:
            melody = model.generate_melody(n)
            elapsed = 0
            for i, (pitch, duration) in enumerate(melody):
                if elapsed + duration >= beats:
                    return melody[:i] + [(pitch, beats - elapsed)]
                elapsed += duration
            # too short: try again with twice as many notes
            n *= 2

    def generate_chorale(self, beats):
        """Generates every voice independently, each lasting exactly `beats`
        quarter notes. Returns a dict mapping each voice's name to its
        melody. Each voice's model still holds any details of its last
        melody (e.g. WanderMarkov.wanders), indexed the same way."""
        if beats <= 0:
            raise ValueError("beats must be > 0")
        return {name: self._fill(model, beats) for name, model in self.voices.items()}


class ChordalMarkov:
    """Polyphonic model whose states are chords: a monophonic model (e.g.
    BasicMarkov, LayeredMarkov or WanderMarkov) trained on sequences of chords
    instead of notes.

    Training chorales are cut into chords wherever any voice starts a new note
    or rest, so a chord lasts until the next note starts in any voice. Each
    chord is a state

        (((pitch, tied), (pitch, tied), ...), duration)

    with one (pitch, tied) pair per voice, in voice order. tied is True when
    the voice is holding its note from the previous chord rather than
    starting a new one, so held notes and repeated notes stay distinct."""

    def __init__(self, model):
        """
        model - an untrained monophonic model to learn the chord sequences:
                anything with train(data) and generate_melody(n) that treats
                states as opaque, such as BasicMarkov, LayeredMarkov or
                WanderMarkov (not MusicMarkov, whose smoothing assumes notes)
        """
        self.model = model
        self.voices = []
        # details of the last generated chorale
        self.chords = []
        self.note_chords = {}  # voice -> index of the chord each note starts in

    @staticmethod
    def to_chords(parts):
        """Cuts one chorale into chords. parts is a list of melodies, one per
        voice, all from the same chorale; stops when the shortest one ends."""
        parts = [[(p, d) for p, d in part if d > 0] for part in parts]  # drop grace notes
        if not parts or any(not part for part in parts):
            return []

        index = [0] * len(parts)  # each voice's current note
        remaining = [part[0][1] for part in parts]  # how much of it is left
        starting = [True] * len(parts)  # whether it starts in this chord
        chords = []

        while True:
            step = min(remaining)
            chords.append(
                (
                    tuple((part[i][0], not s) for part, i, s in zip(parts, index, starting)),
                    step,
                )
            )
            for k, part in enumerate(parts):
                remaining[k] -= step
                starting[k] = False
                if remaining[k] <= 1e-9:
                    index[k] += 1
                    if index[k] == len(part):
                        return chords
                    remaining[k] = part[index[k]][1]
                    starting[k] = True

    @staticmethod
    def from_chords(chords, n_voices):
        """Turns chords back into one melody per voice. A tied voice extends
        its previous note; a tie that doesn't fit (the first chord, or a
        pitch different from the voice's previous note) starts a new note.

        Returns (melodies, note_chords): note_chords[k][j] is the index of the
        chord in which note j of voice k starts."""
        melodies, note_chords = [], []
        for k in range(n_voices):
            notes, starts = [], []
            for c, (voices, duration) in enumerate(chords):
                pitch, tied = voices[k]
                if tied and notes and notes[-1][0] == pitch:
                    notes[-1] = (pitch, notes[-1][1] + duration)
                else:
                    notes.append((pitch, duration))
                    starts.append(c)
            melodies.append(notes)
            note_chords.append(starts)
        return melodies, note_chords

    def train(self, data):
        """data - dict mapping each voice's name to its training phrases,
                  aligned so that phrase i of every voice is the same chorale
                  (e.g. from parser.load_chorales)"""
        if not data:
            raise ValueError("ChordalMarkov needs at least one voice")
        lengths = {len(phrases) for phrases in data.values()}
        if len(lengths) > 1:
            raise ValueError("every voice needs the same number of chorales, in the same order")

        self.voices = list(data)
        n = lengths.pop()
        sequences = [self.to_chords([data[v][i] for v in self.voices]) for i in range(n)]
        self.model.train([chords for chords in sequences if chords])

    def generate_chorale(self, beats):
        """Generates chords lasting exactly `beats` quarter notes (shortening
        the last chord if it runs over) and returns a dict mapping each
        voice's name to its melody. Afterwards self.chords holds the chords,
        self.note_chords maps each voice to the chord index each of its notes
        starts in, and the underlying model holds any details it keeps about
        the chords (e.g. WanderMarkov.wanders, LayeredMarkov.orders)."""
        if beats <= 0:
            raise ValueError("beats must be > 0")
        # chords are (voices, duration) pairs, so they fill like notes
        self.chords = NaiveMarkov._fill(self.model, beats)
        melodies, starts = self.from_chords(self.chords, len(self.voices))
        self.note_chords = dict(zip(self.voices, starts))
        return dict(zip(self.voices, melodies))


class FollowerMarkov:
    """Generates a voice that follows another one: each note is chosen given
    what the voice it follows (its leader) is playing, rather than only the
    voice's own past.

    The context for a follower note is
      - the leader's note sounding when the follower note starts, plus the
        leader's notes just before it (leader_order notes in all),
      - whether the follower note starts together with that leader note or
        partway through it, and
      - the follower's own previous notes (own_order of them; 0 to ignore
        them)

    A generated leader line is new music, so its exact recent notes were often
    never seen in training. The model therefore backs off, like LayeredMarkov:
    it combines the most specific context with fewer leader notes, then the
    current leader note alone (without the follower's own notes), then how
    often each note occurs in the follower's part overall. Each level that has
    seen its context keeps `weight` of the remaining probability and passes
    the rest down."""

    nil = BasicMarkov.nil

    def __init__(self, leader_order=2, own_order=1, weight=0.7, temperature=1.0):
        """
        leader_order - how many of the leader's notes (the current one and
                       those before it) form the context; at least 1
        own_order    - how many of the follower's own previous notes form
                       the context; 0 makes the follower depend on its
                       leader alone
        weight       - from 0 to 1: the share each context level keeps,
                       from the most specific down
        temperature  - applied to the combined probabilities, as in the
                       other models
        """
        if not isinstance(leader_order, int) or leader_order < 1:
            raise ValueError("leader_order must be a whole number >= 1")
        if not isinstance(own_order, int) or own_order < 0:
            raise ValueError("own_order must be a whole number >= 0")
        if not 0 <= weight <= 1:
            raise ValueError("weight must be between 0 and 1")
        if temperature < 0:
            raise ValueError("temperature must be >= 0")
        self.leader_order = leader_order
        self.own_order = own_order
        self.weight = weight
        self.temperature = temperature

    def _contexts(self, leader, i, together, own):
        """The contexts for a follower note, most specific first. leader is
        the leader's notes, i the index of the one sounding when the follower
        note starts, own the follower's notes so far."""
        own_part = ()
        if self.own_order:
            own_part = tuple(own[-self.own_order :])
            own_part = (self.nil,) * (self.own_order - len(own_part)) + own_part

        contexts = []
        for m in range(self.leader_order, 0, -1):
            lead = tuple(leader[max(0, i - m + 1) : i + 1])
            lead = (self.nil,) * (m - len(lead)) + lead
            contexts.append((own_part, lead, together))
        if self.own_order:
            # the current leader note alone, without the follower's own notes
            contexts.append(((), (leader[i],), together))
        return contexts

    @staticmethod
    def _onsets(notes):
        onsets, time = [], 0
        for _, duration in notes:
            onsets.append(time)
            time += duration
        return onsets

    def train(self, leaders, followers):
        """leaders, followers - the leader's and the follower's phrases,
        aligned so that phrase i of each is the same chorale"""
        if len(leaders) != len(followers):
            raise ValueError("the leader and follower need the same chorales, in the same order")

        n_levels = len(self._contexts([self.nil], 0, True, []))
        self.tables = [{} for _ in range(n_levels)]  # context -> {note: count}
        self.counts = {}  # how often each note occurs in the follower's part

        for leader, follower in zip(leaders, followers):
            leader = [note for note in leader if note[1] > 0]  # drop grace notes
            follower = [note for note in follower if note[1] > 0]
            if not leader:
                continue
            leader_onsets = self._onsets(leader)

            for j, (note, onset) in enumerate(zip(follower, self._onsets(follower))):
                i = max(0, bisect.bisect_right(leader_onsets, onset) - 1)
                together = leader_onsets[i] == onset
                for table, context in zip(self.tables, self._contexts(leader, i, together, follower[:j])):
                    counts = table.setdefault(context, {})
                    counts[note] = counts.get(note, 0) + 1
                self.counts[note] = self.counts.get(note, 0) + 1

    def _distribution(self, contexts):
        layers = []
        remaining = 1.0
        for level, (table, context) in enumerate(zip(self.tables, contexts)):
            counts = table.get(context)
            if counts is None:
                continue  # unseen context: back off
            layers.append((level, remaining * self.weight, counts))
            remaining *= 1 - self.weight
        layers.append((len(self.tables), remaining, self.counts))
        return LayeredMarkov._mix([layer for layer in layers if layer[1] > 0])

    def generate(self, leader, beats=None, temperature=None):
        """Generates a follower line for a leader line (a list of notes),
        lasting `beats` quarter notes (default: as long as the leader),
        shortening its last note if it runs over"""
        if temperature is None:
            temperature = self.temperature
        leader = [note for note in leader if note[1] > 0]
        if not leader:
            return []
        leader_onsets = self._onsets(leader)
        if beats is None:
            beats = leader_onsets[-1] + leader[-1][1]

        notes = []
        time = 0
        while time < beats:
            i = max(0, bisect.bisect_right(leader_onsets, time) - 1)
            together = leader_onsets[i] == time
            dist = self._distribution(self._contexts(leader, i, together, notes))
            pitch, duration = BasicMarkov._sample(dist, temperature)
            if time + duration >= beats:
                notes.append((pitch, beats - time))
                break
            notes.append((pitch, duration))
            time += duration
        return notes


class FollowTheLeader:
    """Polyphonic model where one voice leads and every other voice follows
    some voice: the leader, or another follower. The leader is generated by an
    ordinary monophonic model; each follower is a FollowerMarkov trained on how
    its voice moved against the voice it follows.

    Several voices can follow the same voice (e.g. everyone follows the bass),
    or they can form a chain (alto follows soprano, tenor follows alto). Every
    follower must lead back to the leader, so there are no loops; voices are
    generated in an order where each one's leader comes first."""

    def __init__(self, leader_model, leader, follows=None, **follower_options):
        """
        leader_model     - an untrained monophonic model for the leader,
                           e.g. BasicMarkov(3)
        leader           - the leading voice's name, e.g. "bass"
        follows          - dict mapping each follower's name to the name of
                           the voice it follows, e.g. {"soprano": "bass",
                           "alto": "soprano", "tenor": "bass"}; leave it out
                           to generate the leader alone
        follower_options - passed to every FollowerMarkov (leader_order,
                           own_order, weight, temperature)
        """
        follows = dict(follows or {})
        if leader in follows:
            raise ValueError(f"the leader ({leader}) can't also follow a voice")
        for voice, target in follows.items():
            if voice == target:
                raise ValueError(f"{voice} can't follow itself")
            if target != leader and target not in follows:
                raise ValueError(f"{voice} follows {target}, which isn't one of the voices")

        # generation order: the leader, then each follower once the voice it
        # follows has been generated; anything left over is in a loop
        order = [leader]
        remaining = dict(follows)
        while remaining:
            ready = [voice for voice, target in remaining.items() if target in order]
            if not ready:
                raise ValueError(
                    f"{', '.join(sorted(remaining))} don't lead back to the leader "
                    "(they follow each other in a loop)"
                )
            for voice in ready:
                order.append(voice)
                del remaining[voice]

        self.leader = leader
        self.follows = follows
        self.order = order
        self.leader_model = leader_model
        self.followers = {voice: FollowerMarkov(**follower_options) for voice in follows}

    def train(self, data):
        """data - dict mapping each voice's name to its training phrases,
                  aligned so that phrase i of every voice is the same chorale
                  (e.g. from parser.load_chorales)"""
        missing = [voice for voice in self.order if voice not in data]
        if missing:
            raise ValueError(f"no training data for {', '.join(missing)}")
        self.leader_model.train(data[self.leader])
        for voice, target in self.follows.items():
            self.followers[voice].train(data[target], data[voice])

    def generate_chorale(self, beats):
        """Generates the leader, then each follower against the voice it
        follows, every voice lasting exactly `beats` quarter notes. Returns a
        dict mapping each voice's name to its melody; the leader's model keeps
        any details of its melody (e.g. WanderMarkov.wanders)."""
        if beats <= 0:
            raise ValueError("beats must be > 0")
        chorale = {self.leader: NaiveMarkov._fill(self.leader_model, beats)}
        for voice in self.order[1:]:
            chorale[voice] = self.followers[voice].generate(chorale[self.follows[voice]], beats)
        return chorale
