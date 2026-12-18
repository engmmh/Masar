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
  var swing = lamp.querySelector(".lamp-swing"), chain = document.getElementById("lampChain"), cone = lamp.querySelector(".lamp-cone");
  var BASE = 245, MAX = 70, TRIGGER = 20;
  function setPull(y, tilt) {
    cord.setAttribute("y2", BASE + y); bead.setAttribute("cy", BASE + 4 + y); hit.setAttribute("y", 110 + y * 0.5); hit.setAttribute("height", BASE - 110 + 34 + y * 0.5);
    var a = (tilt || 0).toFixed(2);
    swing.setAttribute("transform", "rotate(" + a + " 100 0)");
    // The beam hangs from the same ceiling point as the lamp, so it swings with it: the
    // pool of light slides across the screen the way a real pendant's would.
    if (cone) cone.style.transform = "translateX(-50%) rotate(" + a + "deg)";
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

  /* After a pull: the chain snaps back on a quick spring, while the lamp swings on its
     cord like a pendulum — slower, a few gentle swings that die out — and the beam swings
     with it (see setPull). Two separate motions, as a real pendant lamp moves. */
  var anim = 0, angle = 0;
  function springBack(from, kick) {
    cancelAnimationFrame(anim);
    var x = from, v = 0, th = angle, w = kick || 0, last = performance.now();
    (function step(t) {
      var dt = Math.min(0.032, (t - last) / 1000); last = t;
      v += (-210 * x - 12 * v) * dt; x += v * dt;          // chain: stiff spring
      w += (-26 * th - 1.5 * w) * dt; th += w * dt;          // lamp: ~1.2 s pendulum, light damping
      angle = th; setPull(Math.max(-14, x), th);
      if (Math.abs(x) > 0.25 || Math.abs(v) > 0.25 || Math.abs(th) > 0.03 || Math.abs(w) > 0.05) anim = requestAnimationFrame(step);
      else { angle = 0; setPull(0, 0); }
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
    angle = -pull * 0.085;                       // pulling the chain tips the shade toward it
    setPull(pull, angle);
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
  function tug() { springBack(10, -9); }
  chain.addEventListener("pointerdown", down);
  chain.addEventListener("pointermove", move);
  chain.addEventListener("pointerup", up);
  chain.addEventListener("pointercancel", cancel);
  // Belt and braces for phones that would otherwise start scrolling the page instead of
  // letting the finger drag the chain.
  chain.addEventListener("touchmove", function (e) { if (startY != null) e.preventDefault(); }, { passive: false });
  lamp.querySelectorAll(".lamp-shade, .lamp-bulb, .lamp-halo").forEach(function (el) {
    el.addEventListener("click", function () { if (lock.classList.contains("dark")) { lightOn(); springBack(0, -14); } });
  });
})();
