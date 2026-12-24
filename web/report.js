"use strict";

// Interactive pieces of the Report page: the weather and word Markov chains
// in the Background section, a small playground for each model, and the
// results chart. The models themselves come from common.js and models.py.

(() => {
  const SVG_NS = "http://www.w3.org/2000/svg";
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Creates an element; attrs may include text (its text content) and
  // class; children are appended
  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "text") node.textContent = v;
      else if (k === "class") node.className = v;
      else node.setAttribute(k, v);
    }
    node.append(...children);
    return node;
  }

  function svgEl(tag, attrs = {}, children = []) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "text") node.textContent = v;
      else node.setAttribute(k, v);
    }
    node.append(...children);
    return node;
  }

  // Picks a key of weights (key -> nonnegative number) in proportion to its weight
  function sample(weights) {
    const entries = [...weights.entries()];
    let r = Math.random() * entries.reduce((t, [, w]) => t + w, 0);
    for (const [key, w] of entries) {
      r -= w;
      if (r <= 0) return key;
    }
    return entries[entries.length - 1][0];
  }

  // A play/pause toggle that calls step() every interval ms while playing
  function player(button, step, interval) {
    let timer = null;
    const set = (playing) => {
      button.textContent = playing ? "Pause" : "Play";
      button.setAttribute("aria-pressed", String(playing));
    };
    const api = {
      get playing() {
        return timer !== null;
      },
      play() {
        if (timer) return;
        step();
        timer = setInterval(step, interval);
        set(true);
      },
      pause() {
        clearInterval(timer);
        timer = null;
        set(false);
      },
    };
    button.addEventListener("click", () => (api.playing ? api.pause() : api.play()));
    set(false);
    return api;
  }

  const pct = (p) => `${Math.round(p * 100)}%`;

  // Point on a quadratic Bézier curve
  const quadPoint = (p0, c, p1, t) => ({
    x: (1 - t) ** 2 * p0.x + 2 * (1 - t) * t * c.x + t ** 2 * p1.x,
    y: (1 - t) ** 2 * p0.y + 2 * (1 - t) * t * c.y + t ** 2 * p1.y,
  });

  // Sends a small dot along an SVG path, for showing a transition
  function travel(svg, path, className) {
    if (reducedMotion || !path) return;
    const length = path.getTotalLength();
    svg.querySelectorAll(`.${className}`).forEach((d) => d.remove());
    const dot = svgEl("circle", { r: 6, class: className });
    svg.append(dot);
    setTimeout(() => dot.remove(), 700);
    const start = performance.now();
    const frame = (now) => {
      const t = Math.min(1, (now - start) / 420);
      const p = path.getPointAtLength(t * length);
      dot.setAttribute("cx", p.x);
      dot.setAttribute("cy", p.y);
      if (t < 1) requestAnimationFrame(frame);
      else dot.remove();
    };
    requestAnimationFrame(frame);
  }

  function arrowMarker(id, className) {
    return svgEl("marker", {
      id,
      viewBox: "0 0 10 10",
      refX: 9,
      refY: 5,
      markerWidth: 9,
      markerHeight: 9,
      markerUnits: "userSpaceOnUse",
      orient: "auto-start-reverse",
    }, [svgEl("path", { d: "M0,0 L10,5 L0,10 z", class: className })]);
  }

  // ---------------------------------------------------------------------------
  // Weather: a three-state Markov chain
  // ---------------------------------------------------------------------------

  const WEATHER = [
    { id: "sunny", name: "Sunny", after: "After a sunny day" },
    { id: "cloudy", name: "Cloudy", after: "After a cloudy day" },
    { id: "rainy", name: "Rainy", after: "After a rainy day" },
  ];

  // little faces for the weather icons, drawn in a -40..40 box
  function weatherSymbols() {
    const face = (y, mouth) => [
      svgEl("circle", { cx: -7, cy: y, r: 2.3, fill: "#4a3423" }),
      svgEl("circle", { cx: 7, cy: y, r: 2.3, fill: "#4a3423" }),
      mouth,
      svgEl("circle", { cx: -12, cy: y + 6, r: 3.2, fill: "#ff8f8f", opacity: 0.55 }),
      svgEl("circle", { cx: 12, cy: y + 6, r: 3.2, fill: "#ff8f8f", opacity: 0.55 }),
    ];
    const smile = (y) => svgEl("path", { d: `M-5 ${y} Q0 ${y + 5} 5 ${y}`, fill: "none", stroke: "#4a3423", "stroke-width": 2, "stroke-linecap": "round" });
    const cloud = (dy, fill, outline) => {
      const shapes = (attrs) => [
        svgEl("circle", { cx: -14, cy: 6 + dy, r: 12, ...attrs }),
        svgEl("circle", { cx: 1, cy: -5 + dy, r: 16, ...attrs }),
        svgEl("circle", { cx: 16, cy: 5 + dy, r: 11, ...attrs }),
        svgEl("rect", { x: -26, y: 6 + dy, width: 53, height: 14, rx: 7, ...attrs }),
      ];
      // the outline is the same shapes drawn wider underneath
      return [...shapes({ fill: outline, stroke: outline, "stroke-width": 5 }), ...shapes({ fill })];
    };

    const rays = [];
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      rays.push(svgEl("line", {
        x1: 24 * Math.cos(a), y1: 24 * Math.sin(a), x2: 33 * Math.cos(a), y2: 33 * Math.sin(a),
        stroke: "#f2a91a", "stroke-width": 4.5, "stroke-linecap": "round",
      }));
    }
    const drop = (x, y) => svgEl("path", {
      d: `M${x} ${y - 7} C${x + 3} ${y - 2} ${x + 4.5} ${y + 1} ${x + 4.5} ${y + 3} A4.5 4.5 0 0 1 ${x - 4.5} ${y + 3} C${x - 4.5} ${y + 1} ${x - 3} ${y - 2} ${x} ${y - 7} Z`,
      fill: "#3d8ee0",
    });

    return svgEl("defs", {}, [
      svgEl("symbol", { id: "wx-sunny", viewBox: "-40 -40 80 80" }, [
        ...rays,
        svgEl("circle", { r: 19, fill: "#ffd24a", stroke: "#f2a91a", "stroke-width": 2.5 }),
        ...face(-3, smile(5)),
      ]),
      svgEl("symbol", { id: "wx-cloudy", viewBox: "-40 -40 80 80" }, [
        ...cloud(0, "#f6f8fb", "#aab6c5"),
        ...face(4, smile(11)),
      ]),
      svgEl("symbol", { id: "wx-rainy", viewBox: "-40 -40 80 80" }, [
        drop(-13, 30), drop(1, 35), drop(15, 30),
        ...cloud(-8, "#d3dbe5", "#8592a3"),
        // sleepy eyes and a little "o" mouth
        svgEl("path", { d: "M-10 -5 Q-7 -2 -4 -5 M4 -5 Q7 -2 10 -5", fill: "none", stroke: "#4a3423", "stroke-width": 2, "stroke-linecap": "round" }),
        svgEl("circle", { cx: 0, cy: 3, r: 2.2, fill: "#4a3423" }),
        svgEl("circle", { cx: -13, cy: 0, r: 3.2, fill: "#ff8f8f", opacity: 0.5 }),
        svgEl("circle", { cx: 13, cy: 0, r: 3.2, fill: "#ff8f8f", opacity: 0.5 }),
      ]),
    ]);
  }

  function weatherIcon(id, size) {
    return svgEl("svg", { width: size, height: size, viewBox: "0 0 80 80", "aria-hidden": "true", class: "wx-icon" }, [
      svgEl("use", { href: `#wx-${id}`, x: 0, y: 0, width: 80, height: 80 }),
    ]);
  }

  function weatherDemo(root) {
    // P[i][j]: chance that state j follows state i; P(rainy | cloudy) = 0.8
    // as in the text
    const P = [
      [0.6, 0.3, 0.1],
      [0.1, 0.1, 0.8],
      [0.3, 0.4, 0.3],
    ];
    let current = 0;
    let days = []; // states so far, starting with the start state

    // --- graph
    const W = 460, H = 400, R = 44;
    const at = [{ x: 230, y: 84 }, { x: 92, y: 304 }, { x: 368, y: 304 }];
    const centroid = { x: 230, y: 230 };
    // the frame reaches past the nodes so the loops and their labels fit
    const svg = svgEl("svg", { viewBox: `-40 -34 ${W + 80} ${H + 40}`, class: "wx-graph", role: "img", "aria-label": "The weather Markov chain: three states with arrows for the chance of each tomorrow" });
    svg.append(weatherSymbols());
    const defs = svgEl("defs", {}, [arrowMarker("wx-arrow", "arrow"), arrowMarker("wx-arrow-hot", "arrow hot")]);
    svg.append(defs);

    const edges = []; // { i, j, path, label }
    const edgeLayer = svgEl("g");
    const labelLayer = svgEl("g");
    const nodeLayer = svgEl("g");
    svg.append(edgeLayer, nodeLayer, labelLayer);

    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        let d, labelAt;
        if (i === j) {
          // a loop on the side facing away from the middle
          const ux = at[i].x - centroid.x, uy = at[i].y - centroid.y;
          const len = Math.hypot(ux, uy);
          const a = Math.atan2(uy / len, ux / len);
          const p = (ang, r) => ({ x: at[i].x + r * Math.cos(ang), y: at[i].y + r * Math.sin(ang) });
          const s = p(a - 0.42, R + 2), e = p(a + 0.42, R + 6);
          const c1 = p(a - 0.75, R + 56), c2 = p(a + 0.75, R + 56);
          d = `M${s.x} ${s.y} C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${e.x} ${e.y}`;
          labelAt = p(a, R + 54);
        } else {
          // curve to one side, so i→j and j→i don't overlap
          const a = at[i], b = at[j];
          const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
          const nx = dy / len, ny = -dx / len;
          const c = { x: (a.x + b.x) / 2 + nx * 34, y: (a.y + b.y) / 2 + ny * 34 };
          const trim = (from, toward, r) => {
            const vx = toward.x - from.x, vy = toward.y - from.y, l = Math.hypot(vx, vy);
            return { x: from.x + (vx / l) * r, y: from.y + (vy / l) * r };
          };
          const s = trim(a, c, R + 3), e = trim(b, c, R + 7);
          d = `M${s.x} ${s.y} Q${c.x} ${c.y} ${e.x} ${e.y}`;
          labelAt = quadPoint(s, c, e, 0.5);
          labelAt = { x: labelAt.x + nx * 11, y: labelAt.y + ny * 11 };
        }
        const path = svgEl("path", { d, class: "edge", "marker-end": "url(#wx-arrow)" });
        const label = svgEl("text", { x: labelAt.x, y: labelAt.y + 4, class: "edge-label", "text-anchor": "middle" });
        edgeLayer.append(path);
        labelLayer.append(label);
        edges.push({ i, j, path, label });
      }
    }

    const nodes = WEATHER.map((w, i) => {
      const g = svgEl("g", { class: "wx-node", transform: `translate(${at[i].x} ${at[i].y})`, tabindex: 0, role: "button", "aria-label": `Start on ${w.name}` });
      g.append(
        svgEl("circle", { r: R, class: "wx-node-bg" }),
        svgEl("use", { href: `#wx-${w.id}`, x: -34, y: -38, width: 68, height: 68, class: "wx-node-icon" }),
        svgEl("text", { y: R + 20, "text-anchor": "middle", class: "node-name", text: w.name })
      );
      const choose = () => {
        if (play.playing) return;
        startSelect.value = String(i);
        reset();
      };
      g.addEventListener("click", choose);
      g.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), choose()));
      nodeLayer.append(g);
      return g;
    });

    // --- controls
    const startSelect = el("select", { id: "wx-start" }, WEATHER.map((w, i) => new Option(w.name, i)));
    const playButton = el("button", { type: "button" });
    const resetButton = el("button", { type: "button", class: "secondary", text: "Reset" });
    const sliders = [];
    const probFields = WEATHER.map((w, i) => {
      const rows = WEATHER.map((to, j) => {
        const id = `wx-p-${i}-${j}`;
        const input = el("input", { type: "range", id, min: 0, max: 1, step: 0.01 });
        const output = el("output", { for: id });
        sliders.push({ i, j, input, output });
        input.addEventListener("input", () => setProbability(i, j, parseFloat(input.value)));
        return el("div", { class: "wx-prob" }, [
          el("label", { for: id }, [weatherIcon(to.id, 22), to.name]),
          input,
          output,
        ]);
      });
      return el("fieldset", { class: "wx-row" }, [el("legend", { text: w.after }), ...rows]);
    });

    const strip = el("div", { class: "wx-strip", "aria-live": "polite" });
    const tally = el("p", { class: "help wx-tally" });

    root.append(
      el("div", { class: "wx-layout" }, [
        svg,
        el("div", { class: "wx-controls" }, [
          el("div", { class: "demo-controls" }, [
            el("label", { for: "wx-start", class: "inline-label", text: "Start on" }),
            startSelect,
            playButton,
            resetButton,
          ]),
          el("p", { class: "help", text: "Tomorrow’s chances. Each row always adds up to 100%: moving one slider shares the rest out among the other two." }),
          ...probFields,
        ]),
      ]),
      el("div", { class: "wx-forecast" }, [el("span", { class: "label", text: "Forecast" }), strip, tally])
    );

    // keeps row i summing to 1 when P[i][j] becomes value: the other two
    // share what's left in proportion to their current values
    function setProbability(i, j, value) {
      const others = [0, 1, 2].filter((k) => k !== j);
      const rest = others.reduce((t, k) => t + P[i][k], 0);
      P[i][j] = value;
      for (const k of others) P[i][k] = rest > 0 ? (P[i][k] / rest) * (1 - value) : (1 - value) / 2;
      drawProbabilities();
    }

    function drawProbabilities() {
      for (const s of sliders) {
        s.input.value = P[s.i][s.j];
        s.output.textContent = pct(P[s.i][s.j]);
      }
      for (const e of edges) {
        const p = P[e.i][e.j];
        e.path.style.strokeWidth = 1.5 + p * 5;
        e.path.style.display = p < 0.005 ? "none" : "";
        e.label.textContent = p < 0.005 ? "" : pct(p);
      }
    }

    function drawState(taken) {
      nodes.forEach((g, i) => g.classList.toggle("current", i === current));
      for (const e of edges) {
        const hot = taken && e.i === taken[0] && e.j === taken[1];
        e.path.classList.toggle("hot", hot);
        e.path.setAttribute("marker-end", hot ? "url(#wx-arrow-hot)" : "url(#wx-arrow)");
        e.label.classList.toggle("hot", hot);
      }
      if (taken) {
        const e = edges.find((x) => x.i === taken[0] && x.j === taken[1]);
        travel(svg, e.path, "traveller");
        const node = nodes[current];
        node.classList.remove("arrive");
        void node.getBBox(); // restart the bounce
        node.classList.add("arrive");
      }

      // the forecast strip shows the latest two weeks
      const shown = days.slice(-14);
      const first = days.length - shown.length;
      strip.replaceChildren(
        ...shown.map((s, k) => el("span", { class: "wx-day" + (k === shown.length - 1 ? " today" : "") }, [
          weatherIcon(WEATHER[s].id, 34),
          el("span", { text: `Day ${first + k + 1}` }),
        ]))
      );
      const counts = WEATHER.map((_, i) => days.filter((s) => s === i).length);
      tally.textContent = `${days.length} day${days.length === 1 ? "" : "s"} so far: ` +
        WEATHER.map((w, i) => `${w.name.toLowerCase()} ${counts[i]}`).join(" · ");
    }

    function step() {
      const before = current;
      current = sample(new Map(P[current].map((p, j) => [j, p])));
      days.push(current);
      drawState([before, current]);
    }

    function reset() {
      play.pause();
      current = Number(startSelect.value);
      days = [current];
      drawState(null);
    }

    const play = player(playButton, step, 950);
    startSelect.addEventListener("change", reset);
    resetButton.addEventListener("click", reset);
    drawProbabilities();
    reset();
  }

  // ---------------------------------------------------------------------------
  // Words: a Markov chain over the words of a text, of any order
  // ---------------------------------------------------------------------------

  const CAT_TEXT = "The brown cat leapt as the white cat pounced upon the green cat, who yowled at another brown cat for help.";
  const MAX_DRAWN = 36; // above this many states the graph shows only the neighbourhood

  const tokenize = (text) => text.toLowerCase().match(/[\p{L}\p{N}']+(?:-[\p{L}\p{N}']+)*/gu) || [];

  // states are the contexts: every run of `order` consecutive words
  function buildChain(words, order) {
    const states = new Map(); // key -> { key, words, next: Map(word -> count), first }
    const key = (ctx) => ctx.join(" ");
    for (let i = 0; i + order <= words.length; i++) {
      const ctx = words.slice(i, i + order);
      const k = key(ctx);
      if (!states.has(k)) states.set(k, { key: k, words: ctx, next: new Map(), first: i });
      if (i + order < words.length) {
        const next = states.get(k).next;
        const w = words[i + order];
        next.set(w, (next.get(w) || 0) + 1);
      }
    }
    const edges = [];
    for (const s of states.values()) {
      const total = [...s.next.values()].reduce((t, c) => t + c, 0);
      for (const [w, c] of s.next) {
        edges.push({ from: s.key, to: key([...s.words.slice(1), w]), word: w, p: c / total });
      }
    }
    return { states, edges, start: key(words.slice(0, order)), key };
  }

  // Force-directed layout, deterministic: states start on an ellipse in the
  // order they first appear, then edges pull and states push each other apart
  function layout(nodes, edges, W, H) {
    const n = nodes.length;
    nodes.forEach((v, k) => {
      const a = (k / n) * 2 * Math.PI - Math.PI / 2;
      v.x = W / 2 + (W / 2 - v.w / 2 - 20) * 0.85 * Math.cos(a);
      v.y = H / 2 + (H / 2 - 30) * 0.85 * Math.sin(a);
    });
    const index = new Map(nodes.map((v, k) => [v.key, k]));
    const links = edges.filter((e) => e.from !== e.to).map((e) => [index.get(e.from), index.get(e.to)]);
    const area = (W * H) / Math.max(n, 1);
    const ideal = Math.sqrt(area) * 0.75;

    for (let it = 0; it < 350; it++) {
      const cool = 1 - it / 350;
      const fx = new Array(n).fill(0), fy = new Array(n).fill(0);
      for (let a = 0; a < n; a++) {
        for (let b = a + 1; b < n; b++) {
          let dx = nodes[a].x - nodes[b].x, dy = nodes[a].y - nodes[b].y;
          let d = Math.hypot(dx, dy) || 0.01;
          const f = (ideal * ideal) / d;
          dx /= d; dy /= d;
          fx[a] += dx * f; fy[a] += dy * f;
          fx[b] -= dx * f; fy[b] -= dy * f;
        }
      }
      for (const [a, b] of links) {
        let dx = nodes[b].x - nodes[a].x, dy = nodes[b].y - nodes[a].y;
        const d = Math.hypot(dx, dy) || 0.01;
        const f = (d * d) / ideal;
        dx /= d; dy /= d;
        fx[a] += dx * f; fy[a] += dy * f;
        fx[b] -= dx * f; fy[b] -= dy * f;
      }
      const maxStep = 40 * cool + 1;
      for (let k = 0; k < n; k++) {
        const v = nodes[k];
        fx[k] += (W / 2 - v.x) * 0.02;
        fy[k] += (H / 2 - v.y) * 0.02;
        const f = Math.hypot(fx[k], fy[k]) || 1;
        v.x += (fx[k] / f) * Math.min(f, maxStep);
        v.y += (fy[k] / f) * Math.min(f, maxStep);
        v.x = Math.max(v.w / 2 + 6, Math.min(W - v.w / 2 - 6, v.x));
        v.y = Math.max(v.h / 2 + 6, Math.min(H - v.h / 2 - 6, v.y));
      }
    }
    // push apart any labels that still overlap
    for (let it = 0; it < 80; it++) {
      let moved = false;
      for (let a = 0; a < n; a++) {
        for (let b = a + 1; b < n; b++) {
          const A = nodes[a], B = nodes[b];
          const ox = (A.w + B.w) / 2 + 10 - Math.abs(A.x - B.x);
          const oy = (A.h + B.h) / 2 + 8 - Math.abs(A.y - B.y);
          if (ox > 0 && oy > 0) {
            moved = true;
            if (ox < oy) {
              const s = (A.x < B.x ? -1 : 1) * ox / 2;
              A.x += s; B.x -= s;
            } else {
              const s = (A.y < B.y ? -1 : 1) * oy / 2;
              A.y += s; B.y -= s;
            }
          }
        }
      }
      for (const v of nodes) {
        v.x = Math.max(v.w / 2 + 6, Math.min(W - v.w / 2 - 6, v.x));
        v.y = Math.max(v.h / 2 + 6, Math.min(H - v.h / 2 - 6, v.y));
      }
      if (!moved) break;
    }
  }

  // where the line from a box's centre toward (tx, ty) leaves the box
  function boxExit(v, tx, ty, pad = 3) {
    const dx = tx - v.x, dy = ty - v.y;
    const sx = Math.abs(dx) > 1e-6 ? (v.w / 2 + pad) / Math.abs(dx) : Infinity;
    const sy = Math.abs(dy) > 1e-6 ? (v.h / 2 + pad) / Math.abs(dy) : Infinity;
    const s = Math.min(sx, sy);
    return { x: v.x + dx * s, y: v.y + dy * s };
  }

  function textWidth(text) {
    return 14 + text.length * 7.1;
  }

  function wordDemo(root, { order: initialOrder = 1, orderControl = false, id }) {
    let order = initialOrder;
    let chain = null;
    let current = null; // key of the current state
    let output = []; // words and restart markers
    let lastEdge = null;
    let drawn = null; // { nodes: Map(key -> node), edges: [{edge, path}] } for the full graph

    const textarea = el("textarea", { id: `${id}-text`, rows: 6, spellcheck: "false", placeholder: "Type or paste some text…" });
    textarea.value = CAT_TEXT;
    const out = el("div", { class: "word-output", id: `${id}-out` });
    const playButton = el("button", { type: "button" });
    const stepButton = el("button", { type: "button", class: "secondary", text: "Step" });
    const resetButton = el("button", { type: "button", class: "secondary", text: "Reset" });
    const orderSelect = el("select", { id: `${id}-order` }, [1, 2, 3, 4].map((k) => new Option(String(k), k)));
    orderSelect.value = String(order);
    const options = el("p", { class: "help word-options" });
    const svg = svgEl("svg", { class: "word-graph", role: "img" });
    const note = el("p", { class: "help" });

    root.append(
      el("div", { class: "word-io" }, [
        el("div", { class: "field" }, [el("label", { for: `${id}-text`, text: "Training text" }), textarea]),
        el("div", { class: "field" }, [el("span", { class: "label", text: "Output" }), out]),
      ]),
      el("div", { class: "demo-controls" }, [
        ...(orderControl ? [el("label", { for: `${id}-order`, class: "inline-label", text: "Order" }), orderSelect] : []),
        playButton,
        stepButton,
        resetButton,
      ]),
      options,
      svg,
      note
    );

    function train() {
      const words = tokenize(textarea.value);
      if (words.length <= order) {
        chain = null;
        return;
      }
      chain = buildChain(words, order);
    }

    function restart() {
      current = chain.start;
      output.push(...(output.length ? [null] : []), ...chain.states.get(current).words);
      lastEdge = null;
    }

    function step() {
      if (!chain) return;
      const state = chain.states.get(current);
      if (!state.next.size) {
        // the end of the text: nothing ever came next, so start over
        restart();
      } else {
        const word = sample(state.next);
        const next = chain.key([...state.words.slice(1), word]);
        lastEdge = chain.edges.find((e) => e.from === current && e.to === next && e.word === word);
        current = next;
        output.push(word);
      }
      if (output.length > 160) output = output.slice(-140);
      draw(true);
    }

    function reset() {
      play.pause();
      output = [];
      train();
      if (chain) restart();
      drawn = null;
      draw(false);
    }

    function drawOutput() {
      out.replaceChildren(
        ...output.map((w, k) =>
          w === null
            ? el("span", { class: "restart", title: "Reached the end of the text, so it starts over", text: "↺" })
            : el("span", { class: k === output.length - 1 ? "word latest" : "word", text: w })
        ).flatMap((span) => [span, " "]) // spaces, so copied output reads normally
      );
      out.scrollTop = out.scrollHeight;
    }

    function drawOptions() {
      if (!chain) {
        options.textContent = `Enter at least ${order + 1} words to train an order-${order} chain.`;
        return;
      }
      const state = chain.states.get(current);
      const ctx = `“${state.words.join(" ")}”`;
      if (!state.next.size) {
        options.textContent = `After ${ctx} the text ends, so the next step starts over from the beginning.`;
        return;
      }
      const total = [...state.next.values()].reduce((t, c) => t + c, 0);
      const opts = [...state.next.entries()].sort((a, b) => b[1] - a[1]).map(([w, c]) => `“${w}” ${pct(c / total)}`);
      options.textContent = `After ${ctx}, the next word can be ${opts.length === 1 ? "only " : ""}${opts.join(", ")}.`;
    }

    function draw(animate) {
      drawOutput();
      drawOptions();
      playButton.disabled = stepButton.disabled = !chain;
      if (!chain) {
        svg.replaceChildren();
        note.textContent = "";
        return;
      }
      if (chain.states.size <= MAX_DRAWN) drawFull(animate);
      else drawLocal();
    }

    // every state and transition, laid out once per text and order
    function drawFull(animate) {
      const W = 760, H = Math.min(560, 300 + chain.states.size * 7);
      if (!drawn) {
        svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
        svg.setAttribute("aria-label", `A graph of the ${chain.states.size} states of the order-${order} chain and the transitions between them`);
        const nodes = [...chain.states.values()].map((s) => ({ key: s.key, label: s.key, w: textWidth(s.key), h: 26 }));
        layout(nodes, chain.edges, W, H);
        const byKey = new Map(nodes.map((v) => [v.key, v]));

        const edgeLayer = svgEl("g"), labelLayer = svgEl("g"), nodeLayer = svgEl("g");
        const pairs = new Set(chain.edges.map((e) => `${e.from}\u0000${e.to}`));
        const edges = chain.edges.map((e) => {
          const a = byKey.get(e.from), b = byKey.get(e.to);
          let d, mid;
          if (a === b) {
            // a loop above the box
            const x = a.x, y = a.y - a.h / 2;
            d = `M${x - 10} ${y - 1} C${x - 26} ${y - 40} ${x + 26} ${y - 40} ${x + 10} ${y - 3}`;
            mid = { x, y: y - 34 };
          } else {
            // curve when the reverse transition also exists
            const both = pairs.has(`${e.to}\u0000${e.from}`);
            const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
            const bend = both ? 26 : 0;
            const c = { x: (a.x + b.x) / 2 + (dy / len) * bend, y: (a.y + b.y) / 2 - (dx / len) * bend };
            const s = boxExit(a, c.x, c.y), t = boxExit(b, c.x, c.y, 6);
            d = `M${s.x} ${s.y} Q${c.x} ${c.y} ${t.x} ${t.y}`;
            mid = quadPoint(s, c, t, 0.5);
          }
          const path = svgEl("path", { d, class: "edge", "marker-end": `url(#${id}-arrow)` });
          const label = svgEl("text", { x: mid.x, y: mid.y - 5, class: "edge-label", "text-anchor": "middle" });
          edgeLayer.append(path);
          labelLayer.append(label);
          return { edge: e, path, label };
        });
        const nodeEls = new Map();
        for (const v of nodes) {
          const g = svgEl("g", { class: "word-node", transform: `translate(${v.x} ${v.y})` }, [
            svgEl("rect", { x: -v.w / 2, y: -v.h / 2, width: v.w, height: v.h, rx: 13 }),
            svgEl("text", { y: 5, "text-anchor": "middle", text: v.label }),
          ]);
          nodeLayer.append(g);
          nodeEls.set(v.key, g);
        }
        svg.replaceChildren(
          svgEl("defs", {}, [arrowMarker(`${id}-arrow`, "arrow"), arrowMarker(`${id}-arrow-hot`, "arrow hot")]),
          edgeLayer, nodeLayer, labelLayer
        );
        drawn = { nodes: nodeEls, edges };
        note.textContent = order === 1
          ? "Each box is a word (a state). The highlighted box is the current word; its arrows show the chances of each next word."
          : `Each box is a state: the last ${order} words. The highlighted box is the current state; its arrows show the chances of each next word.`;
      }

      for (const [key, g] of drawn.nodes) g.classList.toggle("current", key === current);
      for (const { edge, path, label } of drawn.edges) {
        const out = edge.from === current;
        const hot = lastEdge === edge;
        path.classList.toggle("out", out);
        path.classList.toggle("hot", hot);
        path.setAttribute("marker-end", `url(#${id}-arrow${out || hot ? "-hot" : ""})`);
        label.textContent = out ? pct(edge.p) : "";
        label.classList.toggle("hot", out);
        if (hot && animate) travel(svg, path, "traveller");
      }
    }

    // too many states to draw: the current state and where it can go next
    function drawLocal() {
      drawn = null;
      const state = chain.states.get(current);
      const nexts = chain.edges.filter((e) => e.from === current).sort((a, b) => b.p - a.p);
      const shown = nexts.slice(0, 9);
      const W = 760, rowH = 40, H = Math.max(180, shown.length * rowH + 60);
      svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
      svg.setAttribute("aria-label", `The current state and the ${nexts.length} states that can follow it`);
      const cur = { x: 170, y: H / 2, w: Math.min(300, textWidth(state.key)), h: 30 };
      const kids = shown.map((e, k) => ({ e, x: 560, y: 30 + rowH / 2 + k * rowH, w: Math.min(320, textWidth(e.to)), h: 26 }));
      const children = [svgEl("defs", {}, [arrowMarker(`${id}-arrow-hot`, "arrow hot")])];
      for (const kid of kids) {
        const s = boxExit(cur, kid.x, kid.y), t = boxExit(kid, cur.x, cur.y, 6);
        const c = { x: (s.x + t.x) / 2, y: (s.y + t.y) / 2 };
        children.push(
          svgEl("path", { d: `M${s.x} ${s.y} Q${c.x + 40} ${t.y} ${t.x} ${t.y}`, class: "edge out", "marker-end": `url(#${id}-arrow-hot)`, style: `stroke-width:${1.5 + kid.e.p * 4}` }),
          svgEl("text", { x: t.x - 14, y: t.y - 7, class: "edge-label hot", "text-anchor": "end", text: pct(kid.e.p) })
        );
      }
      const box = (v, cls, text) => svgEl("g", { class: `word-node ${cls}`, transform: `translate(${v.x} ${v.y})` }, [
        svgEl("rect", { x: -v.w / 2, y: -v.h / 2, width: v.w, height: v.h, rx: 13 }),
        svgEl("text", { y: 5, "text-anchor": "middle", text: text.length > 40 ? text.slice(0, 39) + "…" : text }),
      ]);
      children.push(box(cur, "current", state.key));
      for (const kid of kids) children.push(box(kid, "", kid.e.to));
      if (!nexts.length) {
        children.push(svgEl("text", { x: 560, y: H / 2 + 5, class: "edge-label", "text-anchor": "middle", text: "the text ends here" }));
      }
      if (nexts.length > shown.length) {
        children.push(svgEl("text", { x: 560, y: H - 10, class: "edge-label", "text-anchor": "middle", text: `…and ${nexts.length - shown.length} more` }));
      }
      svg.replaceChildren(...children);
      note.textContent = `This text makes ${chain.states.size} states, too many to draw at once, so the graph shows only the current state and the states that can follow it.`;
    }

    let typing = null;
    textarea.addEventListener("input", () => {
      clearTimeout(typing);
      typing = setTimeout(reset, 400);
    });
    orderSelect.addEventListener("change", () => {
      order = Number(orderSelect.value);
      reset();
    });
    stepButton.addEventListener("click", () => {
      play.pause();
      step();
    });
    resetButton.addEventListener("click", reset);
    const play = player(playButton, step, 850);
    reset();
  }

  // ---------------------------------------------------------------------------
  // A small playground for one model
  // ---------------------------------------------------------------------------

  // data-model="BasicMarkov" (monophonic) or data-poly="NaiveMarkov"; optional
  // data-order sets the starting order
  function modelDemo(root) {
    const id = `demo-${root.dataset.model || root.dataset.poly}`;
    const polyName = root.dataset.poly || null;
    const poly = polyName ? POLY_MODELS[polyName] : null;
    const modelNames = poly ? poly.models : [root.dataset.model];
    const startOrder = root.dataset.order ? Number(root.dataset.order) : null;

    // each demo keeps its own values, so the demos don't affect each other
    const values = {};
    for (const name of modelNames) {
      values[name] = defaultValues(MODELS[name].params);
      if (startOrder !== null) values[name].order = startOrder;
    }
    const followerValues = defaultValues(FOLLOWER_PARAMS);

    const params = el("div", { class: "grid" });
    const fields = [];
    let modelSelect = null;
    if (poly) {
      modelSelect = el("select", { id: `${id}-model` }, modelNames.map((n) => new Option(MODELS[n].label, n)));
      fields.push(el("div", { class: "field" }, [el("label", { for: `${id}-model`, text: poly.modelLabel }), modelSelect]));
    }

    // what to generate: the part and length, or the voices (or who follows
    // whom) and the number of bars
    const output = el("div", { class: "grid" });
    const lengthGrid = el("div", { class: "grid" });
    let partSelect, lengthInput, barsInput, leaderSelect;
    const follows = {}, voiceBoxes = {};
    if (!poly) {
      partSelect = el("select", { id: `${id}-part` }, Object.entries(VOICE_NAMES).map(([v, n]) => new Option(n, v)));
      lengthInput = el("input", { id: `${id}-length`, type: "number", min: 1, max: 200, value: 32 });
      output.append(
        el("div", { class: "field" }, [el("label", { for: `${id}-part`, text: "Trained on" }), partSelect]),
        el("div", { class: "field" }, [el("label", { for: `${id}-length`, text: "Notes" }), lengthInput])
      );
    } else {
      barsInput = el("input", { id: `${id}-bars`, type: "number", min: 1, max: 24, value: 4 });
      if (poly.hierarchy) {
        leaderSelect = el("select", { id: `${id}-leader` }, Object.entries(VOICE_NAMES).map(([v, n]) => new Option(n, v)));
        leaderSelect.value = "bass";
        output.append(el("div", { class: "field" }, [el("label", { for: `${id}-leader`, text: "Leader" }), leaderSelect]));
        for (const [voice, name] of Object.entries(VOICE_NAMES)) {
          const select = el("select", { id: `${id}-follows-${voice}` }, [
            new Option("Not included", ""),
            ...Object.entries(VOICE_NAMES).filter(([v]) => v !== voice).map(([v, n]) => new Option(n, v)),
          ]);
          select.value = voice === "bass" ? "soprano" : "bass";
          follows[voice] = { select, field: el("div", { class: "field" }, [el("label", { for: select.id, text: `${name} follows` }), select]) };
          output.append(follows[voice].field);
        }
        let previous = leaderSelect.value;
        const updateLeader = () => {
          for (const [voice, f] of Object.entries(follows)) f.field.hidden = voice === leaderSelect.value;
        };
        leaderSelect.addEventListener("change", () => {
          follows[previous].select.value = leaderSelect.value; // the old leader follows the new one
          previous = leaderSelect.value;
          updateLeader();
        });
        updateLeader();
      } else {
        const boxes = Object.entries(VOICE_NAMES).map(([v, n]) => {
          const box = el("input", { type: "checkbox", id: `${id}-voice-${v}`, checked: "" });
          voiceBoxes[v] = box;
          return el("label", { class: "voice-check", for: box.id }, [box, n]);
        });
        output.append(el("div", { class: "field wide" }, [el("span", { class: "label", text: "Voices" }), el("div", { class: "checks" }, boxes)]));
      }
      lengthGrid.append(el("div", { class: "field" }, [el("label", { for: barsInput.id, text: "Bars" }), barsInput]));
    }

    const followerGrid = poly && poly.hierarchy ? el("div", { class: "grid" }) : null;
    if (followerGrid) {
      for (const p of FOLLOWER_PARAMS) {
        const f = paramField(followerValues, p, `${id}-follower`);
        f.title = p.help;
        followerGrid.append(f);
      }
    }

    const button = el("button", { type: "button", text: "Generate" });
    const status = el("span", { class: "demo-status", role: "status" });
    const result = el("div", { class: "demo-result", hidden: "" });
    const els = {
      summary: el("p", { class: "help demo-summary" }),
      audio: el("div", { class: "demo-audio" }),
      score: el("div", { class: "score" }),
      wanderLegend: el("p", { class: "help", hidden: "" }, [el("span", { class: "swatch wander-swatch" }), " Notes played during a wander"]),
      orderLegend: el("p", { class: "help", hidden: "" }),
    };
    result.append(els.summary, els.audio, els.score, els.wanderLegend, els.orderLegend);

    // the report's own names for the models
    const REPORT_NAMES = {
      BasicMarkov: "Basic Markov model (BMM)",
      MusicMarkov: "Additive Markov model (AMM)",
      WanderMarkov: "Wandering Markov model (WMM)",
      LayeredMarkov: "Layered Markov model (LMM)",
      NaiveMarkov: "Naive Markov model (NMM)",
      ChordalMarkov: "Chordal Markov model (CMM)",
      FollowTheLeader: "Follow the Leader model (FTL)",
    };
    const heading = `Try the ${REPORT_NAMES[polyName || root.dataset.model]}`;
    root.append(
      el("p", { class: "demo-title", text: heading }),
      ...(fields.length ? [el("div", { class: "grid" }, fields)] : []),
      params,
      ...(followerGrid
        ? [el("p", { class: "demo-subtitle", text: "Who follows whom" }), output, el("p", { class: "demo-subtitle", text: "Followers" }), followerGrid]
        : [output]),
      lengthGrid,
      el("div", { class: "demo-controls" }, [button, status]),
      result
    );

    const current = () => (modelSelect ? modelSelect.value : modelNames[0]);
    const drawParams = () => {
      renderParams(params, MODELS[current()].params, values[current()], `${id}-${current()}`);
      // the report explains the parameters, so their help shows on hover
      for (const field of params.querySelectorAll(".field")) {
        const help = field.querySelector(".help");
        if (help && !field.classList.contains("wide")) field.title = help.textContent;
      }
    };
    if (modelSelect) modelSelect.addEventListener("change", drawParams);
    drawParams();

    const int = (input, label, min, max) => {
      const v = Number(input.value);
      if (!Number.isInteger(v) || v < min || v > max) throw new Error(`${label} must be a whole number from ${min} to ${max}.`);
      return v;
    };

    function readSettings() {
      const model = current();
      const settings = {
        poly: Boolean(poly),
        model,
        params: checkParams(MODELS[model].params, values[model]),
        chorales: 0,
        bpm: 90,
        transpose: randomTranspose(),
        program: 52, // choir
      };
      if (!poly) {
        settings.part = partSelect.value;
        settings.length = int(lengthInput, "Notes", 1, 200);
        return settings;
      }
      settings.polyModel = polyName;
      settings.bars = int(barsInput, "Bars", 1, 24);
      if (poly.hierarchy) {
        const leader = leaderSelect.value;
        const map = {};
        for (const [voice, f] of Object.entries(follows)) {
          if (voice !== leader && f.select.value) map[voice] = f.select.value;
        }
        settings.voices = checkFollows(leader, map);
        settings.follows = map;
        settings.followerParams = checkParams(FOLLOWER_PARAMS, followerValues);
      } else {
        settings.voices = Object.keys(voiceBoxes).filter((v) => voiceBoxes[v].checked);
        if (!settings.voices.length) throw new Error("Choose at least one voice.");
      }
      return settings;
    }

    button.addEventListener("click", async () => {
      let settings;
      try {
        settings = readSettings();
      } catch (err) {
        status.textContent = err.message;
        status.classList.add("error");
        return;
      }
      status.classList.remove("error");
      button.disabled = true;
      status.textContent = "Loading Python in the browser (the first time takes a few seconds)…";
      try {
        await ChoralePython.load();
        status.textContent = "Training and generating…";
        const { voices, wanderCount } = await runModel(settings);
        result.hidden = false;
        await showResult(els, settings, voices, wanderCount);
        status.textContent = "";
      } catch (err) {
        console.error(err);
        status.textContent = `Something went wrong: ${errorMessage(err)}`;
        status.classList.add("error");
      } finally {
        button.disabled = false;
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Results chart
  // ---------------------------------------------------------------------------

  // Test perplexity per note across all four voices (evaluate.py, seed 0),
  // with 95% bootstrap intervals. A monophonic model is scored across all four
  // voices with one copy per voice, which is what the NMM does, so the NMM's
  // best score is the LMM's.
  const RESULTS = [
    { group: "Monophonic", name: "BMM", full: "Basic", value: 30.6, lo: 23.9, hi: 40.5, setup: "order 1" },
    { group: "Monophonic", name: "AMM", full: "Additive", value: 21.3, lo: 18.5, hi: 25.0, setup: "order 1, k = 0.1" },
    { group: "Monophonic", name: "WMM", full: "Wandering", value: 29.7, lo: 24.3, hi: 36.8, setup: "order 1, drunkenness 0.05" },
    { group: "Monophonic", name: "LMM", full: "Layered", value: 18.7, lo: 15.4, hi: 23.1, setup: "orders 2–5 by voice" },
    { group: "Polyphonic", name: "NMM", full: "Naive", value: 18.7, lo: 15.4, hi: 23.1, setup: "with the LMM" },
    { group: "Polyphonic", name: "CMM", full: "Chordal", value: 25.3, lo: 20.4, hi: 31.5, setup: "with the LMM; a third of test chords never seen in training", caveat: true },
    { group: "Polyphonic", name: "FTL", full: "Follow the Leader", value: 11.8, lo: 9.8, hi: 14.6, setup: "soprano leads, all follow soprano" },
  ];

  function resultsChart(root) {
    const tooltip = el("div", { class: "chart-tooltip", hidden: "" });
    const holder = el("div", { class: "chart-holder" });
    root.append(
      el("p", { class: "chart-title", text: "Test perplexity per note, all four voices" }),
      holder,
      tooltip,
      el("p", { class: "help", text: "Lower is better. Bars show 95% intervals from resampling the test chorales. Monophonic models are scored with one copy per voice, as the NMM uses them, so the NMM’s point is the LMM’s. The CMM’s point (hollow) mostly reflects the small floor probability, since a third of the test chords never appear in training." })
    );

    function draw() {
      const W = Math.max(320, holder.clientWidth);
      const H = 320;
      const m = { top: 16, right: 16, bottom: 58, left: 44 };
      const iw = W - m.left - m.right, ih = H - m.top - m.bottom;
      const yMax = 45;
      const y = (v) => m.top + ih - (v / yMax) * ih;
      // a gap between the two groups
      const slots = RESULTS.length + 1;
      const x = (k) => m.left + ((k + (k >= 4 ? 1 : 0) + 0.5) / slots) * iw;

      const svg = svgEl("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Dot plot of each model's test perplexity; the table above gives the values" });
      for (let v = 0; v <= yMax; v += 10) {
        svg.append(
          svgEl("line", { x1: m.left, x2: W - m.right, y1: y(v), y2: y(v), class: "grid-line" }),
          svgEl("text", { x: m.left - 8, y: y(v) + 4, class: "tick", "text-anchor": "end", text: v })
        );
      }
      svg.append(svgEl("text", { x: 12, y: m.top + ih / 2, class: "axis-title", "text-anchor": "middle", transform: `rotate(-90 12 ${m.top + ih / 2})`, text: "Perplexity" }));

      // group labels and the divider between them
      const groupX = (g) => {
        const ks = RESULTS.map((r, k) => [r, k]).filter(([r]) => r.group === g).map(([, k]) => x(k));
        return (Math.min(...ks) + Math.max(...ks)) / 2;
      };
      const divider = (x(3) + x(4)) / 2;
      svg.append(
        svgEl("line", { x1: divider, x2: divider, y1: m.top, y2: m.top + ih + 44, class: "divider" }),
        svgEl("text", { x: groupX("Monophonic"), y: H - 8, class: "group-label", "text-anchor": "middle", text: "Monophonic" }),
        svgEl("text", { x: groupX("Polyphonic"), y: H - 8, class: "group-label", "text-anchor": "middle", text: "Polyphonic" })
      );

      RESULTS.forEach((r, k) => {
        const cx = x(k);
        const g = svgEl("g", { class: "point", tabindex: 0, "aria-label": `${r.full}: ${r.value}` });
        g.append(
          svgEl("line", { x1: cx, x2: cx, y1: y(r.lo), y2: y(r.hi), class: "whisker" }),
          svgEl("line", { x1: cx - 5, x2: cx + 5, y1: y(r.lo), y2: y(r.lo), class: "whisker" }),
          svgEl("line", { x1: cx - 5, x2: cx + 5, y1: y(r.hi), y2: y(r.hi), class: "whisker" }),
          svgEl("circle", { cx, cy: y(r.value), r: 6, class: r.caveat ? "dot hollow" : "dot" }),
          svgEl("text", { x: cx + 10, y: y(r.value) + 4, class: "value-label", text: r.value.toFixed(1) }),
          // narrow screens get smaller names so neighbours don't touch
          svgEl("text", { x: cx, y: m.top + ih + 20, class: "tick name", "text-anchor": "middle", text: r.name, style: iw / slots < 46 ? "font-size: 10px" : "" }),
          // a bigger, invisible target for hovering
          svgEl("rect", { x: cx - iw / slots / 2, y: m.top, width: iw / slots, height: ih + 28, class: "hit" })
        );
        const show = () => {
          tooltip.replaceChildren(
            el("strong", { text: `${r.full} (${r.name})` }),
            el("span", { text: `Perplexity ${r.value.toFixed(1)}, 95% interval ${r.lo}–${r.hi}` }),
            el("span", { class: "muted", text: r.setup })
          );
          tooltip.hidden = false;
          const tw = tooltip.offsetWidth;
          tooltip.style.left = `${holder.offsetLeft + Math.min(Math.max(0, cx - tw / 2), W - tw)}px`;
          tooltip.style.top = `${holder.offsetTop + y(r.hi) - tooltip.offsetHeight - 10}px`;
        };
        const hide = () => (tooltip.hidden = true);
        g.addEventListener("mouseenter", show);
        g.addEventListener("mouseleave", hide);
        g.addEventListener("focus", show);
        g.addEventListener("blur", hide);
        svg.append(g);
      });
      holder.replaceChildren(svg);
    }

    new ResizeObserver(draw).observe(holder);
    draw();
  }

  // ---------------------------------------------------------------------------

  document.querySelectorAll('[data-demo="weather"]').forEach(weatherDemo);
  document.querySelectorAll('[data-demo="words"]').forEach((root, k) =>
    wordDemo(root, { order: Number(root.dataset.order || 1), orderControl: "orderControl" in root.dataset, id: `words-${k}` })
  );
  document.querySelectorAll(".model-demo").forEach(modelDemo);
  document.querySelectorAll('[data-demo="results"]').forEach(resultsChart);

  // start loading Python as the first model demo comes into view, so it's
  // ready (or nearly) by the time someone presses Generate
  const firstDemo = document.querySelector(".model-demo");
  if (firstDemo && "IntersectionObserver" in window) {
    const watcher = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        watcher.disconnect();
        ChoralePython.load().catch(() => {}); // a failure is reported on Generate
      }
    }, { rootMargin: "800px 0px" });
    watcher.observe(firstDemo);
  }
})();
