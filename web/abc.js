// Converts a generated melody into ABC notation, which abcjs renders as a
// score and plays back. A melody is a list of [midiPitch, quarterLength]
// pairs, with pitch -1 for a rest, as produced by models.py.

(function (global) {
  "use strict";

  const LETTERS = ["C", "D", "E", "F", "G", "A", "B"];
  const NATURAL_PC = [0, 2, 4, 5, 7, 9, 11];

  // how each semitone above the tonic is spelled, as [letter steps, accidental]
  // relative to a tonic of C. Chosen to match common usage in the chorales.
  const DEGREE_SPELLING = {
    major: [[0, 0], [0, 1], [1, 0], [1, 1], [2, 0], [3, 0], [3, 1], [4, 0], [4, 1], [5, 0], [6, -1], [6, 0]],
    minor: [[0, 0], [0, 1], [1, 0], [2, -1], [2, 0], [3, 0], [3, 1], [4, 0], [5, -1], [5, 0], [6, -1], [6, 0]],
  };
  const SCALE = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] };

  // tonic spellings by pitch class, picking the key with fewer accidentals
  const TONICS = {
    major: ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"],
    minor: ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "G#", "A", "Bb", "B"],
  };

  const UNITS_PER_QUARTER = 8; // L:1/32
  const UNITS_PER_BAR = 4 * UNITS_PER_QUARTER; // 4/4
  const BARS_PER_LINE = 4;
  // note lengths (in 32nds) that can be written as one note head, longest first
  const WRITABLE = [32, 24, 16, 12, 8, 6, 4, 3, 2, 1];

  const mod = (n, m) => ((n % m) + m) % m;
  const signedPc = (n) => mod(n + 6, 12) - 6; // -6..5

  function parseName(name) {
    return { letter: LETTERS.indexOf(name[0]), acc: name.length > 1 ? (name[1] === "#" ? 1 : -1) : 0 };
  }

  // Guesses major or minor from the melody: the minor third (Eb against a C
  // tonic) is far more common in minor chorales than the major third.
  function guessMode(melody) {
    let minor3 = 0, major3 = 0;
    for (const [p] of melody) {
      if (p === -1) continue;
      if (mod(p, 12) === 3) minor3++;
      if (mod(p, 12) === 4) major3++;
    }
    return minor3 > major3 ? "minor" : "major";
  }

  function keySignature(tonic, mode) {
    // accidental of each letter (index into LETTERS) in the key
    const sig = new Array(7).fill(0);
    const tonicPc = mod(NATURAL_PC[tonic.letter] + tonic.acc, 12);
    SCALE[mode].forEach((semis, i) => {
      const letter = (tonic.letter + i) % 7;
      sig[letter] = signedPc(tonicPc + semis - NATURAL_PC[letter]);
    });
    return sig;
  }

  // Spells a midi pitch in the given key: returns letter index, accidental, octave
  function spell(midi, tonic, mode) {
    const tonicPc = mod(NATURAL_PC[tonic.letter] + tonic.acc, 12);
    const [steps] = DEGREE_SPELLING[mode][mod(midi - tonicPc, 12)];
    const letter = (tonic.letter + steps) % 7;
    const acc = signedPc(midi - NATURAL_PC[letter]);
    const octave = Math.floor((midi - acc) / 12) - 1;
    return { letter, acc, octave };
  }

  function abcPitch({ letter, octave }) {
    let s = LETTERS[letter];
    if (octave >= 5) {
      s = s.toLowerCase() + "'".repeat(octave - 5);
    } else {
      s += ",".repeat(4 - octave);
    }
    return s;
  }

  const ACC_SYMBOL = { "-2": "__", "-1": "_", 0: "=", 1: "^", 2: "^^" };

  // Splits a length into writable note lengths, greedily
  function splitLength(units) {
    const parts = [];
    while (units > 0) {
      const len = WRITABLE.find((w) => w <= units);
      parts.push(len);
      units -= len;
    }
    return parts;
  }

  /**
   * melody:  [[pitch, quarterLength], ...] in C (pitch -1 = rest)
   * options: { transpose (semitones), bpm, program (General MIDI instrument),
   *            clef ("treble" | "bass"), wanders ([[start, end], ...]) }
   * returns: { abc, tokenSource, keyName }
   *   tokenSource[k] is the melody index of the k-th note/rest written, so
   *   rendered elements can be matched back to notes (long notes are split
   *   into several tied note heads)
   */
  function melodyToAbc(melody, options = {}) {
    const transpose = options.transpose || 0;
    const mode = guessMode(melody);
    const tonicName = TONICS[mode][mod(transpose, 12)];
    const tonic = parseName(tonicName);
    const sig = keySignature(tonic, mode);

    const wanderStarts = new Set((options.wanders || []).map(([s]) => s));
    const clef = options.clef || "treble";
    // abcjs plays an octave-down clef (e.g. treble-8, for tenors) an octave
    // below what's written, so write those notes an octave up
    const writtenShift = clef.endsWith("-8") ? 1 : 0;

    let body = "";
    const tokenSource = [];
    let unitsInBar = 0;
    let bars = 0;
    let barAccidentals = {}; // "letter,octave" -> accidental in effect this bar

    melody.forEach(([pitch, quarters], index) => {
      let remaining = Math.round(quarters * UNITS_PER_QUARTER);
      if (remaining <= 0) return; // grace notes have no length

      const spelled = pitch === -1 ? null : spell(pitch + transpose, tonic, mode);
      if (spelled) spelled.octave += writtenShift;
      let first = true;

      while (remaining > 0) {
        const space = UNITS_PER_BAR - unitsInBar;
        const chunk = Math.min(remaining, space);

        splitLength(chunk).forEach((len, i, lens) => {
          let token = "";
          if (first && wanderStarts.has(index)) token += '"^wander"';

          if (spelled) {
            const key = spelled.letter + "," + spelled.octave;
            const current = key in barAccidentals ? barAccidentals[key] : sig[spelled.letter];
            // the continuation of a tied note takes its pitch from the tie and,
            // as in standard notation, gets no accidental of its own; that
            // leaves this bar's accidentals unchanged, so the next note on this
            // line or space writes its accidental again if it needs one
            if (first && spelled.acc !== current) {
              token += ACC_SYMBOL[spelled.acc];
              barAccidentals[key] = spelled.acc;
            }
            token += abcPitch(spelled);
          } else {
            token += "z";
          }

          token += len === 1 ? "" : String(len);
          const last = remaining - chunk === 0 && i === lens.length - 1;
          if (spelled && !last) token += "-"; // tie into the next piece

          body += token + " ";
          tokenSource.push(index);
          first = false;
        });

        remaining -= chunk;
        unitsInBar += chunk;
        if (unitsInBar === UNITS_PER_BAR) {
          unitsInBar = 0;
          barAccidentals = {};
          bars++;
          body += bars % BARS_PER_LINE === 0 ? "|\n" : "| ";
        }
      }
    });

    body = body.replace(/\|\s*$/, "").trimEnd() + " |]";

    const header = [
      "X:1",
      "M:4/4",
      "L:1/32",
      `Q:1/4=${options.bpm || 100}`,
      `%%MIDI program ${options.program ?? 52}`,
      `K:${tonicName}${mode === "minor" ? "m" : ""} clef=${clef}`,
    ];

    return {
      abc: header.join("\n") + "\n" + body + "\n",
      tokenSource,
      keyName: `${tonicName.replace("b", "♭").replace("#", "♯")} ${mode}`,
    };
  }

  const api = { melodyToAbc, spell, keySignature, parseName };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else global.ChoraleAbc = api;
})(this);
