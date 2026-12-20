"use strict";
  /* ---------------- أصل الحكاية — letters, the 44 sounds, spelling patterns, rules,
     famous exceptions; each section ends with a short quiz. Progress lives in
     state.learn.phon = { seen: {itemId: 1}, best: {section: score} }. ---------------- */
  var PH_SECS = [
    { k: "letters", t: "الحروف الـ ٢٦", d: "اسم كل حرف وصوته الأساسي" },
    { k: "sounds", t: "الأصوات الـ ٤٤", d: "الأصوات الحقيقية — وإيه اللي مش موجود في العربي" },
    { k: "combos", t: "لما الحروف تتجمع", d: "sh و th و ee و oo … حرفين بصوت واحد" },
    { k: "rules", t: "قواعد بتغيّر الصوت", d: "e الصامتة، c و g، نهايات ed و s، والـ T الأمريكية" },
    { k: "except", t: "الشواذ المشهورة", d: "كلمات مش ماشية على القاعدة" }
  ];
  var PH_Q = 8;
  function phD() { var L = state.learn; if (!L.phon) L.phon = { seen: {}, best: {} }; if (!L.phon.seen) L.phon.seen = {}; if (!L.phon.best) L.phon.best = {}; return L.phon; }
  function phUi() { if (!state.phx) state.phx = { sec: null, quiz: null }; return state.phx; }
  function phAllSounds() { var o = []; PH_SOUND_GROUPS.forEach(function (g) { g.s.forEach(function (s) { o.push(s); }); }); return o; }
  function phAllCombos() { var o = []; PH_COMBOS.forEach(function (g) { g.l.forEach(function (c) { o.push(c); }); }); return o; }
  function phItems(k) {
    if (k === "letters") return PH_LETTERS.map(function (l) { return "L-" + l[0]; });
    if (k === "sounds") return phAllSounds().map(function (s) { return "S-" + s.ipa; });
    if (k === "combos") return phAllCombos().map(function (c) { return "C-" + c.p + "-" + c.ipa; });
    if (k === "rules") return PH_RULES.map(function (r, i) { return "R-" + i; });
    return PH_EXCEPTIONS.map(function (x) { return "X-" + x[0]; });
  }
  function phProgress(k) { var D = phD(), it = phItems(k); return { done: it.filter(function (id) { return D.seen[id]; }).length, total: it.length, best: D.best[k] }; }
  function phTotalPct() { var a = 0, b = 0; PH_SECS.forEach(function (s) { var p = phProgress(s.k); a += p.done; b += p.total; }); return b ? Math.round(a / b * 100) : 0; }
  function phShuffle(a) { a = a.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
  function phSay(w) { return '<button class="ph-w" data-act="speak" data-txt="' + esc(w) + '">' + esc(w) + ' <span class="ph-vol">' + ico("vol") + "</span></button>"; }
  function phSeenBtn(id) {
    var on = !!phD().seen[id];
    return '<button class="ph-seen' + (on ? " on" : "") + '" data-act="ph-seen" data-id="' + esc(id) + '" aria-label="' + (on ? "فهمته" : "علّم إنك فهمته") + '">' + (on ? "✓ فهمته" : "فهمته؟") + "</button>";
  }
  function phGo(sec) { var u = phUi(); u.sec = sec; u.quiz = null; state.lv = { mode: "phon", c: "en" }; goTab("learn"); var p = $("#p-learn"); if (p) p.scrollTop = 0; render(); }

  /* -------- views -------- */
  function phonHTML(now) {
    var u = phUi();
    if (u.quiz) return phQuizHTML();
    if (u.sec) return phSecHTML(u.sec);
    var pct = phTotalPct();
    return '<button class="linkbtn" data-act="ph-back-course">← كورس الإنجليزي</button>' +
      '<div class="ph-hero"><span class="ph-hero-ic">Aa</span><div class="grow"><h2>أصل الحكاية</h2><p>الإنجليزي فيه ٢٦ حرف بس حوالي ٤٤ صوت. هنا هتعرف كل حرف بيتنطق إزاي، وإمتى صوته بيتغير.</p>' +
      '<div class="bar"><i style="width:' + pct + '%"></i></div><small class="num">' + pct + "٪ من المحتوى</small></div></div>" +
      '<p class="muted ph-note">' + ico("vol") + " النطق أمريكي. الموبايل بينطق الكلمات مش الأصوات لوحدها، فكل صوت بتسمعه من كلماته.</p>" +
      PH_SECS.map(function (s, i) {
        var p = phProgress(s.k);
        return '<button class="card ph-sec" data-act="ph-sec" data-v="' + s.k + '"><span class="ph-num num">' + (i + 1) + '</span><span class="grow"><b>' + s.t + "</b><small>" + s.d + '</small><span class="bar"><i style="width:' + Math.round(p.done / p.total * 100) + '%"></i></span></span>' +
          '<span class="ph-side"><small class="num">' + p.done + "/" + p.total + "</small>" + (p.best != null ? '<small class="ph-best">تمرين ' + p.best + "/" + PH_Q + "</small>" : "") + "</span></button>";
      }).join("");
  }
  function phSecHTML(k) {
    var s = PH_SECS.filter(function (x) { return x.k === k; })[0], body = "";
    if (k === "letters") {
      body = '<div class="ph-grid">' + PH_LETTERS.map(function (l) {
        return '<div class="card ph-letter"><div class="ph-big" dir="ltr">' + l[0] + '<small>' + l[0].toLowerCase() + '</small></div><button class="ph-name" data-act="speak" data-txt="' + l[0] + '">' + esc(l[1]) + " " + ico("vol") + "</button>" +
          '<p class="ph-snd">' + esc(l[2]) + "</p>" + phSay(l[3]) + '<small class="muted">' + esc(l[4]) + "</small>" + phSeenBtn("L-" + l[0]) + "</div>";
      }).join("") + "</div>";
    } else if (k === "sounds") {
      body = PH_SOUND_GROUPS.map(function (g) {
        return '<h3 class="ph-gh">' + esc(g.t) + "</h3>" + g.s.map(function (x) {
          return '<div class="card ph-sound' + (x.na ? " na" : "") + '"><div class="row between"><span class="ph-ipa" dir="ltr">/' + x.ipa + '/</span>' + (x.na ? '<span class="ph-na">مش في العربي</span>' : "") + "</div>" +
            '<p class="ph-ar"><b>زي:</b> ' + esc(x.ar) + '</p><p class="ph-how">' + esc(x.how) + "</p>" +
            '<div class="ph-words">' + x.w.map(phSay).join("") + "</div>" +
            '<p class="ph-sp"><b>بيتكتب:</b> <span dir="ltr">' + esc(x.sp) + "</span></p>" + (x.tip ? '<p class="ph-tip">' + ico("bulb") + " " + esc(x.tip) + "</p>" : "") + phSeenBtn("S-" + x.ipa) + "</div>";
        }).join("");
      }).join("");
    } else if (k === "combos") {
      body = PH_COMBOS.map(function (g) {
        return '<h3 class="ph-gh">' + esc(g.g) + "</h3>" + g.l.map(function (c) {
          return '<div class="card ph-combo"><div class="row between"><span class="ph-pat" dir="ltr">' + esc(c.p) + '</span><span class="ph-ipa sm" dir="ltr">/' + c.ipa + "/</span></div>" +
            '<p class="ph-ar">' + esc(c.note) + '</p><div class="ph-words">' + c.w.map(function (w) { return phSay(w); }).join("") + "</div>" + phSeenBtn("C-" + c.p + "-" + c.ipa) + "</div>";
        }).join("");
      }).join("");
    } else if (k === "rules") {
      body = PH_RULES.map(function (r, i) {
        var ex = r.pairs ? '<div class="ph-pairs">' + r.pairs.map(function (p) { return '<span class="ph-pair">' + phSay(p[0]) + "<i>←</i>" + phSay(p[1]) + "</span>"; }).join("") + "</div>"
          : '<div class="ph-words">' + r.w.map(phSay).join("") + "</div>";
        return '<div class="card ph-rule"><h3>' + esc(r.t) + '</h3><p class="ph-how">' + esc(r.ex) + "</p>" + ex + phSeenBtn("R-" + i) + "</div>";
      }).join("");
    } else {
      body = '<p class="muted ph-note">الكلمات دي لازم تتحفظ زي ما هي — بس عددها قليل.</p>' + PH_EXCEPTIONS.map(function (x) {
        return '<div class="card ph-exc"><div class="row between">' + phSay(x[0]) + '<small class="muted">' + esc(x[3]) + '</small></div><div class="ph-cmp"><span class="ph-bad">✗ مش ' + esc(x[1]) + '</span><span class="ph-good">✓ ' + esc(x[2]) + "</span></div>" + phSeenBtn("X-" + x[0]) + "</div>";
      }).join("");
    }
    var p = phProgress(k);
    return '<button class="linkbtn" data-act="ph-hub">← أصل الحكاية</button><div class="sec-h">' + s.t + '</div><p class="muted ph-note">' + s.d + " · فهمت " + p.done + " من " + p.total + "</p>" + body +
      '<button class="btn ph-qbtn" data-act="ph-quiz" data-v="' + k + '">' + ic("target") + " تمرين القسم ده (" + PH_Q + " أسئلة)" + (p.best != null ? " · أحسن نتيجة " + p.best + "/" + PH_Q : "") + "</button>";
  }

  /* -------- quizzes -------- */
  function phMakeQuiz(k) {
    var qs = [];
    if (k === "letters") {
      phShuffle(PH_LETTERS).slice(0, PH_Q).forEach(function (l) {
        var opts = phShuffle([l[0]].concat(phShuffle(PH_LETTERS.filter(function (x) { return x[0] !== l[0]; })).slice(0, 3).map(function (x) { return x[0]; })));
        qs.push({ say: l[3], show: "", q: "اسمع الكلمة — بتبدأ بأنهي حرف؟", opts: opts, right: l[0], after: l[3] + " = " + l[4] });
      });
    } else if (k === "sounds") {
      var all = phAllSounds();
      phShuffle(all).slice(0, PH_Q).forEach(function (s) {
        var w = s.w[Math.floor(Math.random() * s.w.length)], lab = function (x) { return "/" + x.ipa + "/ " + x.ar.split(" (")[0]; };
        var same = PH_SOUND_GROUPS.filter(function (g) { return g.s.indexOf(s) >= 0; })[0].s.filter(function (x) { return x !== s; });
        var pool = phShuffle(same).concat(phShuffle(all.filter(function (x) { return x !== s && same.indexOf(x) < 0; })));
        qs.push({ say: w, show: w, q: "فيها أنهي صوت؟ (الصوت الأساسي في الكلمة)", opts: phShuffle([lab(s)].concat(pool.slice(0, 3).map(lab))), right: lab(s), after: s.tip || s.how });
      });
    } else if (k === "combos") {
      var allC = phAllCombos();
      phShuffle(allC).slice(0, PH_Q).forEach(function (c) {
        var w = c.w[0], lab = function (x) { return "/" + x.ipa + "/ " + x.note.split(" — ")[0]; };
        var others = phShuffle(allC.filter(function (x) { return x.ipa !== c.ipa; })).slice(0, 3);
        qs.push({ say: w, show: w, mark: c.p.split(" / ")[0].replace(/ /g, ""), q: "الحروف «" + c.p + "» في الكلمة دي بتتنطق إزاي؟", opts: phShuffle([lab(c)].concat(others.map(lab))), right: lab(c), after: c.note });
      });
    } else if (k === "rules") {
      var items = []; PH_RULES.forEach(function (r) { r.q.forEach(function (x) { items.push({ r: r, x: x }); }); });
      phShuffle(items).slice(0, PH_Q).forEach(function (it) {
        qs.push({ say: it.x[0], show: it.x[0], q: it.r.t + ": إيه الصح؟", opts: phShuffle(it.x.slice(1)), right: it.x[1], after: it.r.ex });
      });
    } else {
      phShuffle(PH_EXCEPTIONS).slice(0, PH_Q).forEach(function (x) {
        var others = phShuffle(PH_EXCEPTIONS.filter(function (y) { return y !== x; })).slice(0, 2).map(function (y) { return y[2].split(" — ")[0]; });
        var right = x[2].split(" — ")[0];
        qs.push({ say: x[0], show: x[0], q: "الكلمة دي بتتنطق إزاي؟", opts: phShuffle([right, x[1]].concat(others)), right: right, after: x[0] + " = " + x[3] + (x[2].indexOf(" — ") > 0 ? " · " + x[2].split(" — ")[1] : "") });
      });
    }
    return { k: k, qs: qs, i: 0, score: 0, pick: null };
  }
  function phWord(w, mark) {
    if (!mark) return esc(w);
    var i = w.toLowerCase().indexOf(mark.toLowerCase());
    return i < 0 ? esc(w) : esc(w.slice(0, i)) + "<mark>" + esc(w.slice(i, i + mark.length)) + "</mark>" + esc(w.slice(i + mark.length));
  }
  function phQuizHTML() {
    var Q = phUi().quiz, s = PH_SECS.filter(function (x) { return x.k === Q.k; })[0];
    if (Q.i >= Q.qs.length) {
      var ok = Q.score >= 6;
      return '<button class="linkbtn" data-act="ph-sec" data-v="' + Q.k + '">← ' + s.t + '</button><div class="card ph-end"><div class="ph-score num">' + Q.score + "/" + Q.qs.length + "</div><h3>" + (Q.score === Q.qs.length ? "ممتاز! 🎉" : ok ? "شغل حلو 👏" : "محتاج مراجعة شوية") + "</h3>" +
        '<p class="muted">' + (ok ? "كمّل للقسم اللي بعده." : "ارجع للقسم واسمع الكلمات تاني، وبعدين جرّب.") + '</p><div class="row wrapr" style="justify-content:center;gap:8px"><button class="btn" data-act="ph-quiz" data-v="' + Q.k + '">تمرين تاني</button><button class="btn alt" data-act="ph-hub">أصل الحكاية</button></div></div>';
    }
    var q = Q.qs[Q.i], ans = Q.pick != null;
    return '<div class="gtop"><button class="linkbtn" data-act="ph-sec" data-v="' + Q.k + '">✕</button><b>' + s.t + '</b><span class="num">' + (Q.i + 1) + "/" + Q.qs.length + "</span></div>" +
      '<div class="bar" style="margin-block-end:12px"><i style="width:' + Math.round(Q.i / Q.qs.length * 100) + '%"></i></div>' +
      '<div class="card ph-q"><button class="en-say" data-act="speak" data-txt="' + esc(q.say) + '" aria-label="اسمع">' + ic("vol") + "</button>" +
      (q.show && (ans || Q.k !== "letters") ? '<div class="ph-qword" dir="ltr">' + phWord(q.show, q.mark) + "</div>" : '<div class="ph-qword muted">اسمع 🔊</div>') +
      "<p>" + esc(q.q) + '</p><div class="ph-opts">' + q.opts.map(function (o, i) {
        var cls = !ans ? "" : o === q.right ? " right" : i === Q.pick ? " wrong" : "";
        return '<button class="ph-opt' + cls + '" data-act="ph-ans" data-i="' + i + '"' + (ans ? " disabled" : "") + ' dir="auto">' + esc(o) + "</button>";
      }).join("") + "</div>" +
      (ans ? '<p class="ph-after">' + ico("bulb") + " " + esc(q.after) + '</p><button class="btn" style="width:100%" data-act="ph-next">' + (Q.i + 1 < Q.qs.length ? "اللي بعده" : "النتيجة") + "</button>" : "") + "</div>";
  }

  /* -------- events -------- */
  document.addEventListener("click", function (e) {
    var el = e.target.closest("[data-act]"); if (!el || el.disabled) return;
    var act = el.getAttribute("data-act"); if (act.indexOf("ph-") !== 0) return;
    var u = phUi(), Q = u.quiz;
    switch (act) {
      case "ph-open": u.sec = null; u.quiz = null; phGo(null); break;
      case "ph-hub": phGo(null); break;
      case "ph-back-course": state.lv = { mode: "home", c: "en" }; $("#p-learn").scrollTop = 0; render(); break;
      case "ph-sec": phGo(el.getAttribute("data-v")); break;
      case "ph-seen": { var D = phD(), id = el.getAttribute("data-id"); if (D.seen[id]) delete D.seen[id]; else D.seen[id] = 1; saveMeta("learn", 600); render(); break; }
      case "ph-quiz": u.quiz = phMakeQuiz(el.getAttribute("data-v")); $("#p-learn").scrollTop = 0; render(); var fq = u.quiz.qs[0]; setTimeout(function () { speak(fq.say); }, 250); break;
      case "ph-ans": {
        if (!Q || Q.pick != null) break;
        var i = Number(el.getAttribute("data-i")), q = Q.qs[Q.i]; Q.pick = i;
        if (q.opts[i] === q.right) { Q.score++; try { if (navigator.vibrate) navigator.vibrate(12); } catch (er) { } }
        render(); break;
      }
      case "ph-next": {
        if (!Q) break;
        Q.i++; Q.pick = null;
        if (Q.i >= Q.qs.length) { var Dd = phD(); if (Dd.best[Q.k] == null || Q.score > Dd.best[Q.k]) Dd.best[Q.k] = Q.score; addXp(Q.score, nowR()); saveMeta("learn", 0); }
        render(); var nq = Q.qs[Q.i]; if (nq) setTimeout(function () { speak(nq.say); }, 200);
        break;
      }
    }
  });
