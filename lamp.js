"use strict";
// الأباجورة — the lock screen starts dark on every open; pulling the lamp's chain (or
// tapping the lamp) switches the light on with a soft click and reveals the code field.
// Runs right after the lock markup, before first paint.
(function () {
  var lock = document.getElementById("lock"), lamp = document.getElementById("lamp");
  if (!lock || !lamp) return;
  var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  lock.classList.add(reduce ? "lit" : "dark");

  var cord = document.getElementById("lampCord"), bead = document.getElementById("lampBead"), hit = document.getElementById("lampHit");
  var swing = lamp.querySelector(".lamp-swing"), chain = document.getElementById("lampChain");
  var BASE = 245, MAX = 70, TRIGGER = 20;
  function setPull(y, tilt) {
    cord.setAttribute("y2", BASE + y); bead.setAttribute("cy", BASE + 4 + y); hit.setAttribute("y", 110 + y * 0.5); hit.setAttribute("height", BASE - 110 + 34 + y * 0.5);
    swing.setAttribute("transform", "rotate(" + (tilt || 0).toFixed(2) + " 100 0)");
  }

  /* a short, soft "click" made on the spot (no audio file) */
  var actx = null;
  function soundOn() { try { return localStorage.getItem("masar:lampSound") !== "0"; } catch (e) { return true; } }
  function click() {
    if (!soundOn()) return;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      [0, 0.055].forEach(function (at, i) {
        var len = Math.floor(actx.sampleRate * 0.028), buf = actx.createBuffer(1, len, actx.sampleRate), ch = buf.getChannelData(0);
        for (var n = 0; n < len; n++) ch[n] = (Math.random() * 2 - 1) * Math.pow(1 - n / len, 5);
        var src = actx.createBufferSource(), bp = actx.createBiquadFilter(), g = actx.createGain();
        src.buffer = buf; bp.type = "bandpass"; bp.frequency.value = i ? 1700 : 2600; bp.Q.value = 1.4;
        g.gain.value = i ? 0.35 : 0.6;
        src.connect(bp); bp.connect(g); g.connect(actx.destination); src.start(actx.currentTime + at);
      });
    } catch (e) { }
  }

  function lightOn() {
    click();
    try { if (navigator.vibrate) navigator.vibrate(14); } catch (e) { }
    if (lock.classList.contains("dark")) {
      lock.classList.remove("dark"); lock.classList.add("lit", "just-lit");
      setTimeout(function () { var pin = document.getElementById("pin"); if (pin && !lock.hidden) pin.focus(); }, 520);
      setTimeout(function () { lock.classList.remove("just-lit"); }, 1400);
    }
  }

  /* spring the chain (and a little sway of the lamp) back to rest */
  var anim = 0;
  function springBack(from) {
    cancelAnimationFrame(anim);
    var x = from, v = 0, last = performance.now();
    (function step(t) {
      var dt = Math.min(0.032, (t - last) / 1000); last = t;
      v += (-210 * x - 11 * v) * dt; x += v * dt;
      setPull(Math.max(-14, x), -x * 0.09);
      if (Math.abs(x) > 0.25 || Math.abs(v) > 0.25) anim = requestAnimationFrame(step); else setPull(0, 0);
    })(last);
  }

  var startY = null, pull = 0, moved = false;
  function down(e) {
    cancelAnimationFrame(anim); startY = e.clientY; pull = 0; moved = false;
    try { chain.setPointerCapture(e.pointerId); } catch (er) { }
    e.preventDefault();
  }
  function move(e) {
    if (startY == null) return;
    var dy = e.clientY - startY; if (Math.abs(dy) > 4) moved = true;
    pull = Math.max(0, Math.min(MAX, dy * 0.8));
    setPull(pull, -pull * 0.05);
  }
  // Pulling the chain down a little switches the light on; a plain tap on the chain
  // only gives it a small tug. The bulb / shade switch it on with a tap.
  function up() {
    if (startY == null) return;
    startY = null;
    if (pull >= TRIGGER) lightOn(); else if (!moved) { tug(); return; } else if (lock.classList.contains("lit")) click();
    springBack(pull);
  }
  function cancel() { if (startY == null) return; startY = null; springBack(pull); }
  function tug() { springBack(10); }
  chain.addEventListener("pointerdown", down);
  chain.addEventListener("pointermove", move);
  chain.addEventListener("pointerup", up);
  chain.addEventListener("pointercancel", cancel);
  // Belt and braces for phones that would otherwise start scrolling the page instead of
  // letting the finger drag the chain.
  chain.addEventListener("touchmove", function (e) { if (startY != null) e.preventDefault(); }, { passive: false });
  lamp.querySelectorAll(".lamp-shade, .lamp-bulb, .lamp-halo").forEach(function (el) {
    el.addEventListener("click", function () { if (lock.classList.contains("dark")) { lightOn(); springBack(16); } });
  });
})();
