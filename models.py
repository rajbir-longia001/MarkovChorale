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
            context = context[1:] + (notes[-1],)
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
            context = context[1:] + (notes[-1],)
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
                context = context[1:] + (note,)

            notes.append(note)
            last_note = note

        # a wander still going when the melody ended
        if saved_context is not None:
            self.wanders.append((wander_start, n))

        return notes
