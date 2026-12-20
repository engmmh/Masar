"use strict";
  /* ---------------- القرآن: اللوح · الماضي · المحفوظ ----------------
     A plain hifz tracker — surah names and ayah numbers only (no Mushaf text, no audio,
     no hiding). Everything is measured on a "global ayah" number g (1..6236, Mushaf
     order) from the small index in quran-meta.js. Data (state.learn.hifz, unchanged shape):
       mem  [[from, to], ...] merged memorized ranges (global ayahs)
       log  {day: {h: [[a,b]...] new memorization, r: [[a,b]...] reviewed}}
       rpos position in the review cycle, rev = pages to review per day,
       lawhN = suggested ayahs for a new lawh, dir "bwd" (from An-Nas) | "fwd" (from Al-Fatiha) */
  var QG = null;
  function qInit() {
    if (QG) return QG;
    var off = [0];
    QMETA.counts.forEach(function (c, i) { off[i + 1] = off[i] + c; });
    QG = { off: off, total: off[114], ps: QMETA.pageStart.map(function (x) { return off[x[0] - 1] + x[1]; }) };
    return QG;
  }
  function gOf(s, a) { return qInit().off[s - 1] + a; }
  function saOf(g) { var o = qInit().off, s = 1; while (s < 114 && o[s] < g) s++; return { s: s, a: g - o[s - 1] }; }
  function pageOfG(g) { var ps = qInit().ps, lo = 1, hi = 604; while (lo < hi) { var m = (lo + hi + 1) >> 1; if (ps[m - 1] <= g) lo = m; else hi = m - 1; } return lo; }
  function pageRangeG(p) { var Q = qInit(); return [Q.ps[p - 1], p < 604 ? Q.ps[p] - 1 : Q.total]; }
  function sName(s) { return QMETA.names[s - 1]; }
  function rangeLabel(a, b) {
    var x = saOf(a), y = saOf(b);
    if (x.s === y.s) return sName(x.s) + ": " + (x.a === 1 && y.a === QMETA.counts[x.s - 1] ? "كاملة" : "من آية " + arNum(x.a) + (y.a !== x.a ? " لـ " + arNum(y.a) : ""));
    return sName(x.s) + " " + arNum(x.a) + " ← " + sName(y.s) + " " + arNum(y.a);
  }
  // Used by the English path for day counting (kept here after the Mushaf reader went).
  function daysBetweenKeys(a, b) {
    var p = a.split("-").map(Number), q = b.split("-").map(Number);
    return Math.round((Date.UTC(q[0], q[1] - 1, q[2]) - Date.UTC(p[0], p[1] - 1, p[2])) / 864e5);
  }

  /* -------- memorized ranges -------- */
  function hz() {
    if (!state.learn.hifz) state.learn.hifz = { mem: [], log: {}, rpos: 0, rev: 2, lawhN: 5, dir: "bwd" };
    var H = state.learn.hifz;
    if (!H.mem) H.mem = []; if (!H.log) H.log = {};
    if (!(H.rev > 0)) H.rev = 2; if (!(H.lawhN > 0)) H.lawhN = 5; if (H.dir !== "fwd") H.dir = "bwd";
    return H;
  }
  function memNormalize(list) {
    list = list.filter(function (r) { return r && r[0] <= r[1]; }).sort(function (x, y) { return x[0] - y[0]; });
    var out = [];
    list.forEach(function (r) { var l = out[out.length - 1]; if (l && r[0] <= l[1] + 1) l[1] = Math.max(l[1], r[1]); else out.push([r[0], r[1]]); });
    return out;
  }
  function memAdd(H, a, b) { H.mem = memNormalize(H.mem.concat([[a, b]])); }
  function memRemove(H, a, b) {
    var out = [];
    H.mem.forEach(function (r) { if (r[1] < a || r[0] > b) { out.push(r); return; } if (r[0] < a) out.push([r[0], a - 1]); if (r[1] > b) out.push([b + 1, r[1]]); });
    H.mem = out;
  }
  function memHas(H, g) { for (var i = 0; i < H.mem.length; i++) { if (g < H.mem[i][0]) return false; if (g <= H.mem[i][1]) return true; } return false; }
  function memCount(H, a, b) { var t = 0; H.mem.forEach(function (r) { var x = Math.max(a, r[0]), y = Math.min(b, r[1]); if (y >= x) t += y - x + 1; }); return t; }
  function memTotal(H) { return H.mem.reduce(function (t, r) { return t + r[1] - r[0] + 1; }, 0); }
  function memPages(H) {
    var out = [];
    H.mem.forEach(function (r) { for (var p = pageOfG(r[0]), e = pageOfG(r[1]); p <= e; p++) if (out[out.length - 1] !== p) out.push(p); });
    return out;
  }
  function hzLog(H, k) { return H.log[k] || (H.log[k] = { h: [], r: [] }); }

  /* -------- today's lawh suggestion: the next unmemorized ayahs in the chosen direction -------- */
  function nextLawh(H) {
    var order = [];
    if (H.dir === "fwd") for (var s = 1; s <= 114; s++) order.push(s); else for (var s2 = 114; s2 >= 1; s2--) order.push(s2);
    for (var i = 0; i < order.length; i++) {
      var su = order[i], n = QMETA.counts[su - 1];
      for (var a = 1; a <= n; a++) if (!memHas(H, gOf(su, a))) return { s: su, from: a, to: Math.min(n, a + H.lawhN - 1) };
    }
    return null;
  }
  // The review portion for today: the next `rev` pages that hold memorized ayahs.
  function reviewToday(H) {
    var pages = memPages(H); if (!pages.length) return [];
    var n = Math.min(H.rev, pages.length), start = (H.rpos || 0) % pages.length, out = [];
    for (var i = 0; i < n; i++) out.push(pages[(start + i) % pages.length]);
    return out;
  }
  // Memorized parts of a page, as ranges (for the review list).
  function memOnPage(H, p) {
    var pr = pageRangeG(p), out = [];
    H.mem.forEach(function (r) { var x = Math.max(pr[0], r[0]), y = Math.min(pr[1], r[1]); if (y >= x) out.push([x, y]); });
    return out;
  }
  // For the home plan card: lawh + review, each counts when there's something to do.
  function hifzPlanStatus(now) {
    var H = state.learn.hifz; if (!H) return null;
    var L = H.log && H.log[now.key], items = 0, done = 0;
    if ((H.lawhN || 0) > 0 && nextLawh(hz())) { items++; if (L && L.h && L.h.length) done++; }
    if (H.mem && H.mem.length) { items++; if (L && L.r && L.r.length) done++; }
    return items ? { done: done, total: items } : null;
  }

  /* =================== views =================== */
  function qUi() { if (!state.qv || ["lawh", "past", "mem"].indexOf(state.qv.mode) < 0) state.qv = { mode: "lawh" }; return state.qv; }
  function quranView(now) {
    var u = qUi(), m = u.mode;
    function b(k, t) { return '<button data-act="qx-tab" data-m="' + k + '" aria-pressed="' + (m === k) + '">' + t + "</button>"; }
    var nav = '<div class="seg2 q3" style="margin-block:6px 12px">' + b("lawh", "اللوح") + b("past", "الماضي") + b("mem", "المحفوظ") + "</div>";
    return '<div class="sec-h">القرآن</div>' + nav + (m === "past" ? qPastView(now) : m === "mem" ? qMemView(now) : qLawhView(now));
  }
  function surahSelect(id, s) {
    return '<select class="inp" id="' + id + '">' + QMETA.names.map(function (n, i) { return '<option value="' + (i + 1) + '"' + (i + 1 === s ? " selected" : "") + ">" + arNum(i + 1) + ". " + esc(n) + " (" + arNum(QMETA.counts[i]) + ")</option>"; }).join("") + "</select>";
  }
  function rangeForm(prefix, s, from, to, btns) {
    return '<div class="q-form">' + '<label class="field">السورة' + surahSelect(prefix + "S", s) + "</label>" +
      '<div class="row" style="gap:10px"><label class="field">من آية<input class="inp" id="' + prefix + 'F" type="number" inputmode="numeric" min="1" max="' + QMETA.counts[s - 1] + '" value="' + from + '"></label>' +
      '<label class="field">لآية<input class="inp" id="' + prefix + 'T" type="number" inputmode="numeric" min="1" max="' + QMETA.counts[s - 1] + '" value="' + to + '"></label></div>' +
      '<div class="row wrapr" style="gap:8px">' + btns + "</div></div>";
  }
  function readRange(prefix) {
    var s = Number(($("#" + prefix + "S") || {}).value) || 1, n = QMETA.counts[s - 1];
    var f = Math.max(1, Math.min(n, parseInt(($("#" + prefix + "F") || {}).value, 10) || 1));
    var t = Math.max(f, Math.min(n, parseInt(($("#" + prefix + "T") || {}).value, 10) || f));
    return { s: s, f: f, t: t };
  }

  function qLawhView(now) {
    var H = hz(), L = H.log[now.key], d = state.qv.draft || nextLawh(H) || { s: 114, from: 1, to: 1 };
    var today = L && L.h && L.h.length ? '<div class="card q-done"><b>' + ic("check") + " حفظت النهارده</b>" + L.h.map(function (r) { return '<p class="q-range">' + esc(rangeLabel(r[0], r[1])) + " · " + arNum(r[1] - r[0] + 1) + " آية</p>"; }).join("") + "</div>" : "";
    var next = nextLawh(H);
    var form = next || state.qv.draft
      ? '<div class="card"><h3 class="q-h">' + (today ? "لوح زيادة" : "لوح النهارده") + "</h3>" +
        rangeForm("ql", d.s, d.from, d.to, '<button class="btn" data-act="qx-lawh-done">' + ic("check") + " حفظته</button>") +
        '<p class="muted q-small">الاقتراح هو اللي بعد آخر محفوظ ' + (H.dir === "fwd" ? "من الفاتحة" : "من جزء عمّ") + " — غيّر السورة أو الآيات براحتك.</p></div>"
      : '<div class="card"><p>ما شاء الله، حفظت القرآن كله 🌟</p></div>';
    var hist = [], k = now.key;
    for (var i = 1; i <= 30 && hist.length < 5; i++) { k = addDays(now.key, -i); var l = H.log[k]; if (l && l.h && l.h.length) hist.push({ k: k, h: l.h }); }
    var past = hist.length ? '<div class="card"><h3 class="q-h">آخر الألواح</h3>' + hist.map(function (x) {
      return '<div class="q-hist"><span>' + esc(greg(x.k)) + "</span><b>" + esc(x.h.map(function (r) { return rangeLabel(r[0], r[1]); }).join("، ")) + "</b></div>";
    }).join("") + "</div>" : "";
    var set = '<details class="card q-set"><summary><b>' + ic("gear") + ' إعدادات اللوح</b></summary>' +
      '<p class="q-small">الاتجاه:</p><div class="row wrapr">' + [["bwd", "من جزء عمّ"], ["fwd", "من الفاتحة"]].map(function (o) { return '<button class="chipbtn' + (H.dir === o[0] ? " on" : "") + '" data-act="qx-dir" data-v="' + o[0] + '">' + o[1] + "</button>"; }).join("") + "</div>" +
      '<p class="q-small">الاقتراح اليومي:</p><div class="row wrapr">' + [3, 5, 7, 10, 15].map(function (n) { return '<button class="chipbtn' + (H.lawhN === n ? " on" : "") + '" data-act="qx-lawhn" data-v="' + n + '">' + arNum(n) + " آيات</button>"; }).join("") + "</div></details>";
    return today + form + past + set;
  }

  function qPastView(now) {
    var H = hz(), L = H.log[now.key], pages = reviewToday(H);
    if (!H.mem.length) return '<div class="card"><p>لسه مفيش محفوظ تراجعه.</p><p class="muted q-small">ضيف اللي حافظه من «المحفوظ»، أو سجّل لوح من «اللوح».</p><button class="btn sm" data-act="qx-tab" data-m="mem">روح للمحفوظ</button></div>';
    var done = L && L.r && L.r.length;
    var list = pages.map(function (p) {
      return '<div class="q-page"><span class="q-pnum">صفحة ' + arNum(p) + "</span>" + memOnPage(H, p).map(function (r) { return '<p class="q-range">' + esc(rangeLabel(r[0], r[1])) + "</p>"; }).join("") + "</div>";
    }).join("");
    var all = memPages(H).length, at = ((H.rpos || 0) % all) + 1;
    return '<div class="card' + (done ? " q-done" : "") + '"><div class="row between"><h3 class="q-h">' + (done ? ic("check") + " راجعت النهارده" : "مراجعة النهارده") + '</h3><span class="chip num">' + arNum(pages.length) + " صفحة</span></div>" + list +
      (done ? "" : '<button class="btn" style="width:100%;margin-block-start:10px" data-act="qx-rev-done">' + ic("check") + " راجعته</button>") +
      '<p class="muted q-small">المراجعة بتلف على محفوظك بالترتيب: إنت عند الصفحة ' + arNum(at) + " من " + arNum(all) + " صفحة محفوظة.</p></div>" +
      '<div class="card"><p class="q-small">كام صفحة تراجع كل يوم؟</p><div class="row wrapr">' + [1, 2, 3, 5, 10, 20].map(function (n) { return '<button class="chipbtn' + (H.rev === n ? " on" : "") + '" data-act="qx-rev" data-v="' + n + '">' + arNum(n) + "</button>"; }).join("") + "</div></div>";
  }

  function qMemView(now) {
    var H = hz(), tot = memTotal(H), pages = memPages(H).length, pct = Math.round(tot / 6236 * 1000) / 10;
    var head = '<div class="card q-stats"><div><b class="num">' + arNum(tot) + '</b><small>آية</small></div><div><b class="num">' + arNum(pages) + '</b><small>صفحة</small></div><div><b class="num">' + arNum(Math.round(pages / 20 * 10) / 10) + '</b><small>جزء تقريبًا</small></div><div><b class="num">' + arNum(pct) + '٪</b><small>من المصحف</small></div></div>';
    var f = state.qv.memDraft || { s: 1, from: 1, to: QMETA.counts[0] };
    var form = '<div class="card"><h3 class="q-h">ضيف أو شيل</h3>' + rangeForm("qm", f.s, f.from, f.to,
      '<button class="btn sm" data-act="qx-mem" data-v="1">' + ic("plus") + ' ضيف للمحفوظ</button><button class="btn sm alt" data-act="qx-mem" data-v="0">شيل</button><button class="linkbtn" data-act="qx-full">السورة كلها</button>') + "</div>";
    var rows = [];
    for (var s = 1; s <= 114; s++) {
      var n = QMETA.counts[s - 1], c = memCount(H, gOf(s, 1), gOf(s, n));
      if (c) rows.push('<div class="q-srow"><div class="row between"><b>' + arNum(s) + ". " + esc(sName(s)) + '</b><span class="num' + (c === n ? " q-full" : "") + '">' + (c === n ? "✓ كاملة" : arNum(c) + " / " + arNum(n)) + '</span></div><span class="bar"><i style="width:' + Math.round(c / n * 100) + '%"></i></span>' +
        '<button class="linkbtn q-del" data-act="qx-del" data-s="' + s + '">شيلها</button></div>');
    }
    return head + form + '<div class="card"><h3 class="q-h">محفوظك</h3>' + (rows.length ? rows.join("") : '<p class="muted q-small">لسه مفيش — ضيف اللي حافظه من فوق.</p>') + "</div>";
  }

  /* -------- events -------- */
  function qCap(prefix, key) { var r = readRange(prefix); state.qv[key] = { s: r.s, from: r.f, to: r.t }; return r; }
  document.addEventListener("change", function (e) {
    var t = e.target; if (!t || !/^(ql|qm)S$/.test(t.id)) return;
    var prefix = t.id.slice(0, 2), key = prefix === "ql" ? "draft" : "memDraft", s = Number(t.value), n = QMETA.counts[s - 1];
    state.qv[key] = prefix === "ql" ? { s: s, from: 1, to: Math.min(n, hz().lawhN) } : { s: s, from: 1, to: n };
    render();
  });
  document.addEventListener("click", function (e) {
    var el = e.target.closest("[data-act]"); if (!el || el.disabled) return;
    var act = el.getAttribute("data-act"); if (act.indexOf("qx-") !== 0) return;
    var H = hz(), now = nowR(), r;
    switch (act) {
      case "qx-tab": state.qv = { mode: el.getAttribute("data-m") }; $("#p-quran").scrollTop = 0; render(); break;
      case "qx-lawh-done":
        r = readRange("ql"); var a = gOf(r.s, r.f), b = gOf(r.s, r.t);
        memAdd(H, a, b); hzLog(H, now.key).h.push([a, b]); state.qv.draft = null;
        saveMeta("learn", 0); render(); toast("بارك الله فيك — " + sName(r.s) + " " + arNum(r.f) + "–" + arNum(r.t) + " اتضافت لمحفوظك"); break;
      case "qx-rev-done": {
        var pages = memPages(H), td = reviewToday(H);
        H.rpos = ((H.rpos || 0) + td.length) % Math.max(1, pages.length);
        var lg = hzLog(H, now.key); lg.r = td.map(function (p) { return pageRangeG(p); });
        saveMeta("learn", 0); render(); toast("تقبّل الله — المراجعة الجاية بتكمل من بعدها"); break;
      }
      case "qx-rev": H.rev = Number(el.getAttribute("data-v")); saveMeta("learn", 400); render(); break;
      case "qx-dir": H.dir = el.getAttribute("data-v"); state.qv.draft = null; saveMeta("learn", 400); render(); break;
      case "qx-lawhn": H.lawhN = Number(el.getAttribute("data-v")); state.qv.draft = null; saveMeta("learn", 400); render(); break;
      case "qx-full": { var s = Number(($("#qmS") || {}).value) || 1; state.qv.memDraft = { s: s, from: 1, to: QMETA.counts[s - 1] }; render(); break; }
      case "qx-mem": {
        r = qCap("qm", "memDraft"); var add = el.getAttribute("data-v") === "1";
        if (add) memAdd(H, gOf(r.s, r.f), gOf(r.s, r.t)); else memRemove(H, gOf(r.s, r.f), gOf(r.s, r.t));
        saveMeta("learn", 0); render(); toast(sName(r.s) + " " + arNum(r.f) + "–" + arNum(r.t) + (add ? " اتضافت لمحفوظك" : " اتشالت من محفوظك")); break;
      }
      case "qx-del": {
        var ds = Number(el.getAttribute("data-s"));
        if (!confirm("تشيل سورة " + sName(ds) + " من محفوظك؟")) break;
        memRemove(H, gOf(ds, 1), gOf(ds, QMETA.counts[ds - 1])); saveMeta("learn", 0); render(); break;
      }
    }
  });
