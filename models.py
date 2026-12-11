import random


class BasicMarkov:
    nil = (None, None)

    def __init__(self, order):
        """Initializes basic Markov model of specified order"""
        self.order = order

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

    def generate_note(self, context=None):
        """Generates next note based on current context"""
        if context not in self.states:
            context = (BasicMarkov.nil,) * self.order

        counts = self.states[context]
        N = random.random() * sum(counts.values())

        for state, count in counts.items():
            N -= count
            if N <= 0:
                return state

    def generate_melody(self, n, context=None):
        """Generates melody consisting of n notes
        based on current context or none at all"""
        notes = []
        for _ in range(n):
            if context not in self.states:
                context = (BasicMarkov.nil,) * self.order
            notes.append(self.generate_note(context))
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


# class WanderMarkov:
#     def __init__(self, )
