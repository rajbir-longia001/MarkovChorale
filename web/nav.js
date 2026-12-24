"use strict";

// The navbar slides away while the reader scrolls down and comes back as soon
// as they scroll up (or reach the top, or tab into it).
(() => {
  const nav = document.querySelector(".site-nav");
  if (!nav) return;

  let lastY = window.scrollY;
  let ticking = false;

  function update() {
    ticking = false;
    const y = window.scrollY;
    if (Math.abs(y - lastY) < 6) return; // ignore tiny jitters
    const down = y > lastY;
    // never hide while still near the top, or while it holds keyboard focus
    nav.classList.toggle("away", down && y > nav.offsetHeight && !nav.contains(document.activeElement));
    lastY = y;
  }

  window.addEventListener("scroll", () => {
    if (!ticking) {
      ticking = true;
      requestAnimationFrame(update);
    }
  }, { passive: true });
  nav.addEventListener("focusin", () => nav.classList.remove("away"));
})();
