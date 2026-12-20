"use strict";
  /* ---------------- سلّم الإنجليزي — one path through everything English ----------------
     Levels A1 → A2 → B1, each an ordered list of steps that point at the existing parts
     (أصل الحكاية, the grammar course, «اتكلم», the weekly voice check) plus a level exam.
     The placement test in مساري decides where you start; a level opens when the one
     before it is finished, its exam is passed, or the placement put you there.
     Phase 1 builds the path; A2/B1 grammar units are added in the next phases. */
  var EN_LEVELS = ["A1", "A2", "B1"];
  function enRank(lv) { var i = ["A1", "A2", "B1", "B2"].indexOf(lv); return i < 0 ? 0 : i; }
  function enTalkDone(setK) {
    var s = (typeof TALK_SETS !== "undefined" ? TALK_SETS : []).filter(function (x) { return x.k === setK; })[0];
    if (!s) return { done: 0, total: 0 };
    var sc = ((state.learn.talk || {}).sc) || {};
    return { done: s.scenes.filter(function (x) { return ((sc[x.k] || {}).best || 0) >= 2; }).length, total: s.scenes.length };
  }
  function enPhon(keys) {
    var d = 0, t = 0; keys.forEach(function (k) { var p = phProgress(k); d += p.done; t += p.total; });
    return { done: d, total: t };
  }
  // Each step: {t: title, d: detail, done, total, act: data-act, attrs: extra attributes, soon}
  function enSteps(lv) {
    var c = COURSES.en, steps = [];
    if (lv === "A1") {
      var ph = enPhon(["letters", "sounds"]);
      steps.push({ t: "أصل الحكاية: الحروف والأصوات", d: "اعرف كل حرف وصوته، والأصوات اللي مش في العربي", done: ph.done, total: ph.total, act: "ph-open" });
      if (c) courseStages("en").forEach(function (st, i) {
        var d = 0; c.units.slice(st.from, st.to).forEach(function (u) { if (unitIsDone("en", u)) d++; });
        steps.push({ t: "القواعد — المرحلة " + (i + 1), d: plainTitle(c.units[st.from].title) + " … " + plainTitle(c.units[st.to - 1].title), done: d, total: st.to - st.from, act: "course-open", attrs: ' data-c="en"' });
      });
      var tk = enTalkDone("daily");
      steps.push({ t: "اتكلم: مواقف يومية", d: "اتكلم بصوتك في مواقف الحياة اليومية", done: tk.done, total: tk.total, act: "en-talk", attrs: ' data-k="daily"' });
      var ex = (state.learn.exam || {}).en;
      steps.push({ t: "امتحان مستوى A1", d: "30 سؤال من كل الوحدات · النجاح 80٪ — بيفتح A2", done: ex && ex.passed ? 1 : 0, total: 1, act: "final-exam", attrs: ' data-c="en"', exam: 1 });
    } else if (lv === "A2") {
      var ph2 = enPhon(["combos", "rules"]);
      steps.push({ t: "أصل الحكاية: التجميعات والقواعد", d: "sh و th و ee … و e الصامتة ونهايات ed", done: ph2.done, total: ph2.total, act: "ph-open" });
      var tk2 = enTalkDone("qc");
      steps.push({ t: "اتكلم: شغلي في الجودة", d: "اجتماعات، خط إنتاج، موردين، مدققين", done: tk2.done, total: tk2.total, act: "en-talk", attrs: ' data-k="qc"' });
      steps.push({ t: "قواعد A2", d: "الماضي، المستمر، المقارنة، can/could … — جاية في المرحلة الجاية", done: 0, total: 1, soon: 1 });
    } else {
      var ph3 = enPhon(["except"]);
      steps.push({ t: "أصل الحكاية: الشواذ المشهورة", d: "كلمات مش ماشية على القاعدة", done: ph3.done, total: ph3.total, act: "ph-open" });
      var wk = ((coD().wk) || []).length;
      steps.push({ t: "دقيقة كلام كل أسبوع", d: "سجّل دقيقة بصوتك ٤ أسابيع وتابع تقدّمك", done: Math.min(4, wk), total: 4, act: "co-go", attrs: ' data-v="wk"' });
      steps.push({ t: "قواعد B1", d: "جاية في مرحلة لاحقة", done: 0, total: 1, soon: 1 });
    }
    return steps;
  }
  function enLevelDone(lv) {
    if (lv === "A1") return !!(((state.learn.exam || {}).en || {}).passed) || (COURSES.en && courseDone("en") === COURSES.en.units.length);
    var s = enSteps(lv).filter(function (x) { return !x.soon; });
    return s.length > 0 && s.every(function (x) { return x.done >= x.total; });
  }
  function enLevelOpen(lv) {
    var i = EN_LEVELS.indexOf(lv); if (i <= 0) return true;
    var pl = plLevel(); if (pl && enRank(pl) >= i) return true;
    return enLevelDone(EN_LEVELS[i - 1]);
  }
  function enCurrentLevel() {
    for (var i = 0; i < EN_LEVELS.length; i++) { var lv = EN_LEVELS[i]; if (enLevelOpen(lv) && !enLevelDone(lv)) return lv; }
    return EN_LEVELS[EN_LEVELS.length - 1];
  }
  function enNextStep() {
    var lv = enCurrentLevel(), s = enSteps(lv).filter(function (x) { return !x.soon && x.done < x.total; })[0];
    return s ? { lv: lv, s: s } : null;
  }
  function enStepBtn(s, label) {
    return '<button class="btn" data-act="' + s.act + '"' + (s.attrs || "") + ">" + (label || "كمّل") + "</button>";
  }

  /* -------- the page -------- */
  function enPathHTML(now) {
    var pl = plLevel(), cur = enCurrentLevel(), nx = enNextStep();
    var d = coD().days[now.key] || {}, dn = DOSE_STEPS.filter(function (s) { return d[s[0]]; }).length, dnext = DOSE_STEPS.filter(function (s) { return !d[s[0]]; })[0];
    var head = '<button class="linkbtn" data-act="lcourses">← الكورسات</button>' +
      '<div class="en-hero"><div class="row between"><div><small>سلّم الإنجليزي</small><h2>' + (pl ? "مستواك " + pl : "ابدأ من هنا") + "</h2></div><span class=\"en-badge\">" + cur + "</span></div>" +
      (nx ? '<div class="en-next"><small>خطوتك الجاية</small><b>' + esc(nx.s.t) + "</b><span>" + esc(nx.s.d) + "</span>" + enStepBtn(nx.s, "يلا") + "</div>" : '<div class="en-next"><b>خلّصت كل الخطوات المتاحة 🎉</b><span>محتوى A2 وB1 الجديد جاي قريب.</span></div>') +
      (!pl ? '<button class="btn alt en-place" data-act="co-place">' + ic("target") + " اختبار تحديد المستوى (٥ دقايق)</button>" : "") + "</div>";
    var dose = '<div class="card en-dose"><div class="grow"><b>' + ic("zap") + ' جرعة اليوم (١٠ دقايق)</b><small class="muted">عبارات، مراجعة، استماع، وموقف كلام</small><span class="bar"><i style="width:' + dn * 25 + '%"></i></span></div>' +
      (dnext ? '<button class="btn sm" data-act="co-step" data-s="' + dnext[0] + '">' + (dn ? "كمّل" : "ابدأ") + " " + dn + "/4</button>" : '<span class="chip on">' + ic("check") + " خلصت</span>") + "</div>";
    var levels = EN_LEVELS.map(function (lv) {
      var open = enLevelOpen(lv), done = enLevelDone(lv), steps = enSteps(lv);
      var body = open ? '<ol class="en-steps">' + steps.map(function (s) {
        var full = s.done >= s.total, pct = s.total ? Math.round(s.done / s.total * 100) : 0;
        return '<li class="' + (full ? "done" : "") + (s.soon ? " soon" : "") + '"><span class="en-dot">' + (full ? "✓" : s.soon ? "…" : "") + '</span><div class="grow"><b>' + esc(s.t) + "</b><small>" + esc(s.d) + "</small>" +
          (s.soon || s.exam ? "" : '<span class="bar"><i style="width:' + pct + '%"></i></span>') + "</div>" +
          (s.soon ? '<span class="chip">قريبًا</span>' : '<button class="chipbtn" data-act="' + s.act + '"' + (s.attrs || "") + ">" + (full ? "راجع" : s.exam ? "ادخل" : "افتح") + "</button>") + "</li>";
      }).join("") + "</ol>"
        : '<p class="muted en-lockmsg">' + ico("lock") + " بيفتح لما تخلّص " + EN_LEVELS[EN_LEVELS.indexOf(lv) - 1] + " أو تنجح في امتحانه، أو لو اختبار تحديد المستوى حطّك فيه.</p>";
      return '<div class="card en-level' + (open ? "" : " locked") + (lv === cur ? " cur" : "") + '"><div class="row between"><h3>المستوى ' + lv + "</h3>" + (done ? '<span class="chip on">' + ic("check") + " خلص</span>" : lv === cur ? '<span class="chip">إنت هنا</span>' : "") + "</div>" + body + "</div>";
    }).join("");
    return head + dose + levels;
  }

  document.addEventListener("click", function (e) {
    var el = e.target.closest("[data-act]"); if (!el || el.disabled) return;
    var act = el.getAttribute("data-act");
    if (act === "en-path") { state.lv = { mode: "enpath", c: "en" }; goTab("learn"); $("#p-learn").scrollTop = 0; render(); }
    else if (act === "en-talk") { var u = tkUi(); u.view = "set"; u.set = el.getAttribute("data-k"); u.st = null; state.lv = { mode: "talk", c: "en" }; goTab("learn"); $("#p-learn").scrollTop = 0; render(); }
  });
