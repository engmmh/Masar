"use strict";
// الأباجورة — the code screen starts dark on every open. The pull chain is a real rope
// (verlet simulation): it hangs with a natural sag, follows the lamp as it swings, and
// can be dragged in any direction; pulling it a little past its length clicks the light
// on. The lamp itself swings on its cord like a pendulum and the light beam swings with
// it. Double-tapping the lit bulb breaks it: glass flies, the room goes dark, the chain
// only sparks; a few seconds later a new bulb screws in and the chain works again.
// Runs right after the lock markup, before first paint.
(function () {
  var lock = document.getElementById("lock"), lamp = document.getElementById("lamp");
  if (!lock || !lamp) return;
  var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  lock.classList.add(reduce ? "lit" : "dark");

  var svg = lamp.querySelector(".lamp-svg"), swing = lamp.querySelector(".lamp-swing"), cone = lamp.querySelector(".lamp-cone");
  var rope = document.getElementById("lampRope"), ropeHit = document.getElementById("lampRopeHit");
  var bead = document.getElementById("lampBead"), beadHit = document.getElementById("lampBeadHit");
  var fx = document.getElementById("lampFx"), chain = document.getElementById("lampChain");
  var bulb = lamp.querySelector(".lamp-bulb");
  var NS = "http://www.w3.org/2000/svg";

  /* ---------- geometry ---------- */
  var PIVOT = { x: 100, y: 0 }, ANCHOR = { x: 128, y: 113 }, BULB = { x: 100, y: 117 };
  var N = 14, LEN = 132, SEG = LEN / (N - 1), MAXPULL = 70, TRIGGER = 20;
  var deg = Math.PI / 180;
  function rot(p, a) {           // local lamp point → screen (svg) point at lamp angle a (deg)
    var s = Math.sin(a * deg), c = Math.cos(a * deg), dx = p.x - PIVOT.x, dy = p.y - PIVOT.y;
    return { x: PIVOT.x + dx * c - dy * s, y: PIVOT.y + dx * s + dy * c };
  }

  /* ---------- state ---------- */
  var angle = 0, omega = 0, target = 0;       // lamp pendulum (deg, deg/s)
  var pts = [];
  for (var i = 0; i < N; i++) pts.push({ x: ANCHOR.x, y: ANCHOR.y + i * SEG, px: ANCHOR.x, py: ANCHOR.y + i * SEG });
  var drag = null, armed = false, moved = false, broken = false, lastTap = 0, litAt = 0;
  var shards = [], sparks = [], stretchNow = 1;

  /* ---------- sound (made on the spot, no files) ---------- */
  var actx = null;
  function soundOn() { try { return localStorage.getItem("masar:lampSound") !== "0"; } catch (e) { return true; } }
  function ac() { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); return actx; } catch (e) { return null; } }
  function burst(at, dur, freq, q, gain) {
    var a = ac(); if (!a) return;
    var len = Math.max(1, Math.floor(a.sampleRate * dur)), buf = a.createBuffer(1, len, a.sampleRate), ch = buf.getChannelData(0);
    for (var n = 0; n < len; n++) ch[n] = (Math.random() * 2 - 1) * Math.pow(1 - n / len, 4);
    var src = a.createBufferSource(), bp = a.createBiquadFilter(), g = a.createGain();
    src.buffer = buf; bp.type = "bandpass"; bp.frequency.value = freq; bp.Q.value = q; g.gain.value = gain;
    src.connect(bp); bp.connect(g); g.connect(a.destination); src.start(a.currentTime + at);
  }
  function ping(at, freq, gain) {
    var a = ac(); if (!a) return;
    var o = a.createOscillator(), g = a.createGain();
    o.type = "sine"; o.frequency.value = freq; g.gain.setValueAtTime(gain, a.currentTime + at);
    g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + at + 0.18);
    o.connect(g); g.connect(a.destination); o.start(a.currentTime + at); o.stop(a.currentTime + at + 0.2);
  }
  function sClick() { if (!soundOn()) return; burst(0, 0.028, 2600, 1.4, 0.6); burst(0.055, 0.028, 1700, 1.4, 0.35); }
  function sBreak() {
    if (!soundOn()) return;
    burst(0, 0.05, 3200, 0.8, 0.9);
    for (var k = 0; k < 7; k++) ping(0.03 + Math.random() * 0.35, 3200 + Math.random() * 3400, 0.12 + Math.random() * 0.1);
  }
  function sSpark() { if (!soundOn()) return; for (var k = 0; k < 3; k++) burst(k * 0.035 + Math.random() * 0.02, 0.012, 5200, 2, 0.35); sClick(); }
  function buzz(p) { try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) { } }

  /* ---------- light ---------- */
  function lightOn() {
    sClick(); buzz(14);
    if (!lock.classList.contains("dark") || broken) return;
    lock.classList.remove("dark"); lock.classList.add("lit", "just-lit"); litAt = Date.now();
    omega += -38;                                   // the switch tug sets the lamp swinging
    setTimeout(function () { var pin = document.getElementById("pin"); if (pin && !lock.hidden) pin.focus(); }, 520);
    setTimeout(function () { lock.classList.remove("just-lit"); }, 1400);
    wake();
  }

  /* ---------- break & replace ---------- */
  function breakBulb() {
    if (broken) return;
    broken = true; sBreak(); buzz([20, 30, 40]);
    var c = rot(BULB, angle);
    for (var k = 0; k < 11; k++) {
      var el = document.createElementNS(NS, "polygon"), s = 2 + Math.random() * 3.5;
      el.setAttribute("points", "0,-" + s + " " + (s * 0.9) + "," + (s * 0.7) + " -" + (s * 0.8) + "," + (s * 0.5));
      el.setAttribute("fill", k % 3 ? "#FFF1D6" : "#E8C79A"); el.setAttribute("opacity", "0.95");
      fx.appendChild(el);
      var a = (-160 + Math.random() * 140) * deg, sp = 90 + Math.random() * 170;
      shards.push({ el: el, x: c.x, y: c.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 40, r: Math.random() * 360, vr: -400 + Math.random() * 800, life: 1 });
    }
    var flash = document.createElementNS(NS, "circle");
    flash.setAttribute("cx", c.x); flash.setAttribute("cy", c.y); flash.setAttribute("r", "26"); flash.setAttribute("fill", "#FFF6E2"); flash.setAttribute("class", "lamp-flash");
    fx.appendChild(flash); setTimeout(function () { flash.remove(); }, 260);
    bulb.classList.add("gone");
    lock.classList.remove("lit", "just-lit"); lock.classList.add("dark", "broken");
    var pin = document.getElementById("pin"); if (pin) pin.blur();
    omega += 42;
    setTimeout(newBulb, 3000);
    wake();
  }
  function newBulb() {
    bulb.classList.remove("gone"); bulb.classList.add("fresh");
    setTimeout(function () { bulb.classList.remove("fresh"); broken = false; lock.classList.remove("broken"); }, 900);
  }
  function spark() {
    sSpark(); buzz(8);
    var c = rot({ x: 100, y: 114 }, angle);
    for (var k = 0; k < 6; k++) {
      var ln = document.createElementNS(NS, "line"), a = (Math.random() * 360) * deg, l = 4 + Math.random() * 7;
      ln.setAttribute("x1", c.x); ln.setAttribute("y1", c.y); ln.setAttribute("x2", c.x + Math.cos(a) * l); ln.setAttribute("y2", c.y + Math.sin(a) * l);
      ln.setAttribute("stroke", k % 2 ? "#FFE08A" : "#FFFFFF"); ln.setAttribute("stroke-width", "1.2"); ln.setAttribute("stroke-linecap", "round");
      fx.appendChild(ln); sparks.push({ el: ln, life: 1 });
    }
    omega += -12; wake();
  }

  /* ---------- simulation ---------- */
  var raf = 0, last = 0, quiet = 0;
  function wake() { quiet = 0; if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); } }
  function frame(t) {
    raf = 0;
    var dt = Math.min(0.033, (t - last) / 1000) || 0.016; last = t;
    var sub = 2, h = dt / sub;
    for (var s = 0; s < sub; s++) step(h);
    draw();
    var moving = drag || Math.abs(omega) > 0.4 || Math.abs(angle - target) > 0.05 || shards.length || sparks.length || ropeMoving();
    quiet = moving ? 0 : quiet + 1;
    if (quiet < 20) raf = requestAnimationFrame(frame);
  }
  function ropeMoving() {
    for (var i = 1; i < N; i++) { if (Math.abs(pts[i].x - pts[i].px) > 0.02 || Math.abs(pts[i].y - pts[i].py) > 0.02) return true; }
    return false;
  }
  function step(h) {
    var anc = rot(ANCHOR, angle), tail = pts[N - 1];
    // lamp: pendulum around the ceiling point, pulled toward the chain while it's held
    if (drag) {
      var ext = Math.max(0, Math.hypot(tail.x - anc.x, tail.y - anc.y) - LEN);
      target = Math.max(-14, Math.min(14, -(tail.x - anc.x) * 0.05 - ext * 0.09));
    } else target = 0;
    omega += (-24 * (angle - target) - 1.4 * omega) * h;
    angle += omega * h;
    anc = rot(ANCHOR, angle);
    // rope: verlet integration with gravity, pinned to the shade (and to the finger while dragged)
    for (var i = 1; i < N; i++) {
      var p = pts[i], vx = (p.x - p.px) * 0.985, vy = (p.y - p.py) * 0.985;
      var sp = Math.hypot(vx, vy); if (sp > 9) { vx *= 9 / sp; vy *= 9 / sp; }   // no flinging the chain over the lamp
      p.px = p.x; p.py = p.y;
      p.x += vx; p.y += vy + 2400 * h * h * (i === N - 1 ? 1.5 : 1);
    }
    pts[0].x = anc.x; pts[0].y = anc.y;
    var pin = null;
    if (drag) {
      var dx = drag.x - anc.x, dy = drag.y - anc.y, d = Math.hypot(dx, dy), max = LEN + MAXPULL;
      if (d > max) { dx *= max / d; dy *= max / d; }
      pin = { x: anc.x + dx, y: anc.y + dy }; tail.x = pin.x; tail.y = pin.y;
    }
    // While pulled past its length the chain stretches a little (the switch spring);
    // after release it eases back instead of snapping up into a tangle.
    if (drag) stretchNow = Math.max(1, Math.min(1.6, Math.hypot(tail.x - anc.x, tail.y - anc.y) / LEN));
    else stretchNow = 1 + (stretchNow - 1) * Math.pow(0.0005, h);
    var stretch = stretchNow;
    for (var it = 0; it < 14; it++) {
      for (var j = 0; j < N - 1; j++) {
        var a = pts[j], b = pts[j + 1], ddx = b.x - a.x, ddy = b.y - a.y, dist = Math.hypot(ddx, ddy) || 0.0001;
        var diff = (dist - SEG * stretch) / dist;
        var wa = j === 0 ? 0 : 0.5, wb = (drag && j + 1 === N - 1) ? 0 : 0.5;
        if (wa + wb === 0) continue;
        var k = diff / (wa + wb);
        a.x += ddx * k * wa; a.y += ddy * k * wa; b.x -= ddx * k * wb; b.y -= ddy * k * wb;
      }
      pts[0].x = anc.x; pts[0].y = anc.y;
      if (pin) { tail.x = pin.x; tail.y = pin.y; }
    }
    if (pin) { tail.px = tail.x; tail.py = tail.y; }   // held by the finger: no stored momentum
    if (drag) { var e2 = Math.hypot(tail.x - anc.x, tail.y - anc.y) - LEN; if (e2 >= TRIGGER) armed = true; }
    // glass and sparks
    shards = shards.filter(function (g) {
      g.vy += 700 * h; g.x += g.vx * h; g.y += g.vy * h; g.r += g.vr * h; g.life -= h * 0.9;
      if (g.life <= 0 || g.y > 900) { g.el.remove(); return false; } return true;
    });
    sparks = sparks.filter(function (g) { g.life -= h * 6; if (g.life <= 0) { g.el.remove(); return false; } return true; });
  }
  function draw() {
    var a = angle.toFixed(2);
    swing.setAttribute("transform", "rotate(" + a + " 100 0)");
    if (cone) cone.style.transform = "translateX(-50%) rotate(" + a + "deg)";
    var str = pts.map(function (p) { return p.x.toFixed(1) + "," + p.y.toFixed(1); }).join(" ");
    rope.setAttribute("points", str); ropeHit.setAttribute("points", str);
    var tail = pts[N - 1];
    bead.setAttribute("cx", tail.x.toFixed(1)); bead.setAttribute("cy", (tail.y + 4).toFixed(1));
    beadHit.setAttribute("cx", tail.x.toFixed(1)); beadHit.setAttribute("cy", (tail.y + 4).toFixed(1));
    shards.forEach(function (g) { g.el.setAttribute("transform", "translate(" + g.x.toFixed(1) + " " + g.y.toFixed(1) + ") rotate(" + g.r.toFixed(0) + ")"); g.el.setAttribute("opacity", Math.max(0, g.life).toFixed(2)); });
    sparks.forEach(function (g) { g.el.setAttribute("opacity", Math.max(0, g.life).toFixed(2)); });
  }

  /* ---------- input ---------- */
  function toSvg(e) {
    var m = svg.getScreenCTM(); if (!m) return { x: 0, y: 0 };
    var p = svg.createSVGPoint(); p.x = e.clientX; p.y = e.clientY; p = p.matrixTransform(m.inverse());
    return { x: p.x, y: p.y };
  }
  var startPt = null;
  chain.addEventListener("pointerdown", function (e) {
    var p = toSvg(e); startPt = p; moved = false; armed = false;
    drag = { x: pts[N - 1].x, y: pts[N - 1].y, ox: pts[N - 1].x - p.x, oy: pts[N - 1].y - p.y };
    try { chain.setPointerCapture(e.pointerId); } catch (er) { }
    e.preventDefault(); wake();
  });
  chain.addEventListener("pointermove", function (e) {
    if (!drag) return;
    var p = toSvg(e);
    if (Math.hypot(p.x - startPt.x, p.y - startPt.y) > 4) moved = true;
    drag.x = p.x + drag.ox; drag.y = p.y + drag.oy; wake();
  });
  function release(cancelled) {
    if (!drag) return;
    drag = null;
    if (cancelled) { wake(); return; }
    if (armed) { if (broken) spark(); else if (lock.classList.contains("dark")) lightOn(); else { sClick(); omega += -16; } }
    else if (!moved) { var t = pts[N - 1]; t.px = t.x - 2.5; t.py = t.y - 3.5; omega += -6; }   // a plain tap: a little tug
    wake();
  }
  chain.addEventListener("pointerup", function () { release(false); });
  chain.addEventListener("pointercancel", function () { release(true); });
  chain.addEventListener("touchmove", function (e) { if (drag) e.preventDefault(); }, { passive: false });

  // Bulb / shade: a tap switches the light on in the dark; a double tap on the lit bulb breaks it.
  lamp.querySelectorAll(".lamp-shade, .lamp-bulb, .lamp-halo").forEach(function (el) {
    el.addEventListener("click", function () {
      var now = Date.now();
      if (broken) { omega += -10; wake(); return; }
      if (lock.classList.contains("dark")) { lightOn(); lastTap = 0; return; }
      if (now - lastTap < 380 && now - litAt > 600) { lastTap = 0; breakBulb(); return; }
      lastTap = now; omega += -9; wake();
    });
  });

  // settle the rope into its natural hang before the first frame is seen
  for (var w = 0; w < 120; w++) step(1 / 60);
  draw();
})();
