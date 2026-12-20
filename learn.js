"use strict";
  /* ---------------- learning content ---------------- */
  var COURSES = {};
  var COURSE_ORDER = ["en", "iso", "iso14001", "iso45001", "iso17025", "iso22000", "iso22002100", "iso22002", "micro", "nutrition"];
  // Which course must come first: ISO 9001 is the base every other management-system
  // course builds on; ISO 22002-x follow ISO 22000. A course opens when its prerequisite
  // is finished (all units) or its final exam was passed — that exam is the «skip» test.
  var COURSE_PREREQ = { iso14001: "iso", iso45001: "iso", iso17025: "iso", iso22000: "iso", iso22002100: "iso22000", iso22002: "iso22000" };
  // Courses that complement a main one: an account allowed the main course also gets these.
  var COURSE_COMPLEMENTS = { iso22000: ["iso22002100", "iso22002"] };
  function withComplements(list) {
    var set = list.slice();
    list.forEach(function (c) { (COURSE_COMPLEMENTS[c] || []).forEach(function (x) { if (set.indexOf(x) < 0) set.push(x); }); });
    return COURSE_ORDER.filter(function (c) { return set.indexOf(c) >= 0; });
  }
  // The two ISO 22002 parts used to live inside the ISO 22000 course as "p100-*" /
  // "p1-*" units (+ sc2/sc3); they are now their own courses. One-time move of any
  // progress, mistakes and weak points recorded under the old keys.
  var SPLIT_22002 = [["p100-", "iso22002100", "sc2"], ["p1-", "iso22002", "sc3"]];
  function migrateSplit22002() {
    var L = state.learn; if (!L || L.split22002) return false;
    function mapUnit(uid) {
      for (var i = 0; i < SPLIT_22002.length; i++) {
        var m = SPLIT_22002[i];
        if (uid.indexOf(m[0]) === 0) return [m[1], uid.slice(m[0].length)];
        if (uid === m[2]) return [m[1], "sc1"];
      }
      return null;
    }
    Object.keys(L.units || {}).forEach(function (k) {
      if (k.indexOf("iso22000:") !== 0) return;
      var t = mapUnit(k.slice(9)); if (!t) return;
      if (!L.units[t[0] + ":" + t[1]]) L.units[t[0] + ":" + t[1]] = L.units[k];
      delete L.units[k];
    });
    function mapQ(id) {
      var m = /^iso22000-(p100-c\d+b?|p1-c\d+b?|sc2|sc3)-(q\d+)$/.exec(id); if (!m) return null;
      var t = mapUnit(m[1]); return t ? t[0] + "-" + t[1] + "-" + m[2] : null;
    }
    ["mistakes", "weak"].forEach(function (f) {
      var o = L[f] || {};
      Object.keys(o).forEach(function (id) {
        var n = mapQ(id); if (!n) return;
        if (!o[n]) { o[n] = o[id]; if (f === "weak" && o[n] && typeof o[n] === "object") o[n].cid = n.split("-")[0]; }
        delete o[id];
      });
    });
    if (L.resume && L.resume.c === "iso22000") { var r = mapUnit(L.resume.u || ""); if (r) { L.resume.c = r[0]; L.resume.u = r[1]; } }
    L.split22002 = 1;
    return true;
  }
  // ALLOWED_COURSES is what the logged-in account is permitted to see — a derived,
  // per-session subset of COURSE_ORDER (never COURSE_ORDER itself, which must stay
  // the full master list: it's still used to load/index every course's data so admin
  // stats and lookups work regardless of which account is currently signed in).
  // Reset to "everything" on every login attempt, then narrowed by applyPermissions()
  // once an account's own courses/sections columns are known.
  var ALLOWED_COURSES = COURSE_ORDER.slice();
  var QINDEX = {}, UNIT_BY_KEY = {}, VOCAB_INDEX = {};
  // One course's json 404ing or timing out must not take every other course down
  // with it — allSettled + per-course catch means a single bad fetch just leaves
  // that one course missing from COURSES (buildIndexes/learnView already guard for
  // that), instead of Promise.all rejecting and leaving COURSES empty entirely.
  // ids: which course files to fetch — defaults to ALLOWED_COURSES so a restricted
  // account never downloads JSON for courses it isn't permitted to see (previously
  // this always fetched all 9, ~900KB, regardless of permissions). Admin sessions
  // still get everything because ALLOWED_COURSES is the full list for admins
  // (resetPermissions) — see ensureCoursesLoaded() in app.js, which is the only
  // caller and always passes ALLOWED_COURSES explicitly once it's known.
  function loadCourses(ids) {
    var list = ids || ALLOWED_COURSES;
    return Promise.allSettled(list.map(function (cid) {
      return fetch("courses/" + cid + ".json").then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status + " loading course " + cid);
        return r.json();
      }).then(function (data) { COURSES[cid] = data; }).catch(function (err) {
        console.error("Masar: failed to load course " + cid, err);
      });
    }));
  }
  function buildIndexes() {
    COURSE_ORDER.forEach(function (cid) {
      if (!COURSES[cid]) return;
      COURSES[cid].units.forEach(function (u) {
        UNIT_BY_KEY[cid + ":" + u.id] = u;
        u.qs.forEach(function (q, i) { q.id = cid + "-" + u.id + "-q" + i; q.u = u.id; q.c = cid; QINDEX[q.id] = q; });
      });
      (COURSES[cid].vocab || []).forEach(function (v) { v.c = cid; VOCAB_INDEX[v.id] = v; });
      (COURSES[cid].examBank || []).forEach(function (q, i) { q.id = cid + "-bank-" + i; q.c = cid; QINDEX[q.id] = q; });
    });
  }
  // Phase 7 — 8-stage spaced repetition (was a 4-box system, INTERVALS = [0,1,3,7]).
  // Stages 0-3 use the EXACT same day-counts as the old boxes on purpose: every
  // existing card's due date and meaning carry over unchanged (see migrateSrsV2) —
  // stages 4-7 are new ground, reachable only by continuing to review a card that
  // already reached old mastery (stage 3).
  var SRS_STAGE_DAYS = [0, 1, 3, 7, 14, 30, 60, 120];
  var SRS_MAX_STAGE = SRS_STAGE_DAYS.length - 1;
  function cardStage(c) { return c ? Math.max(0, Math.min(SRS_MAX_STAGE, c.stage != null ? c.stage : (c.box || 0))) : 0; }
  // Daily caps — an admin-set per-account ceiling (state.dailyNewWordLimit, Phase 6)
  // is the default; the signed-in account can further override both from "الإعدادات".
  function srsNewLimit() { return (state.settings.dailyNewWordLimit > 0 ? state.settings.dailyNewWordLimit : (state.dailyNewWordLimit > 0 ? state.dailyNewWordLimit : 10)); }
  function srsReviewLimit() { return state.settings.dailyReviewLimit > 0 ? state.settings.dailyReviewLimit : 30; }
  function srsDayCounters(now) {
    if (!state.learn.srsDaily || state.learn.srsDaily.date !== now.key) state.learn.srsDaily = { date: now.key, newDone: 0, reviewDone: 0 };
    return state.learn.srsDaily;
  }
  // No more than 3 cards in a row from the same course in a mixed/global session —
  // preserves the priority order the caller already sorted (weak/overdue/new), just
  // avoids one big course dominating a session a smaller course also has cards in.
  function interleaveCourses(list) {
    var buckets = {}, order = [];
    list.forEach(function (v) {
      var k = v.c || "_";
      if (!buckets[k]) { buckets[k] = []; order.push(k); }
      buckets[k].push(v);
    });
    var out = [], lastKey = null, streak = 0, guard = 0, total = list.length;
    while (out.length < total && guard++ < total * 4 + 4) {
      var picked = false;
      for (var i = 0; i < order.length; i++) {
        var k = order[i];
        if (!buckets[k].length) continue;
        var othersHaveCards = order.some(function (ok) { return ok !== k && buckets[ok].length; });
        if (k === lastKey && streak >= 3 && othersHaveCards) continue;
        out.push(buckets[k].shift());
        streak = (k === lastKey) ? streak + 1 : 1;
        lastKey = k; picked = true;
        break;
      }
      if (!picked) { for (var j = 0; j < order.length; j++) { if (buckets[order[j]].length) { out.push(buckets[order[j]].shift()); break; } } }
    }
    return out;
  }
  // Builds one review session's queue: weak (previously forgotten & due again) first,
  // then oldest-overdue, then due-today, then brand-new words — capped by the daily
  // new/review limits above, with new-word intake paused entirely once the backlog
  // (everything overdue) is heavier than 60, so catching up always wins over novelty.
  function buildReviewQueue(now, cid, lvl, max) {
    var pool = cid ? (COURSES[cid] ? COURSES[cid].vocab : []) : ALLOWED_COURSES.reduce(function (a, c) { return COURSES[c] ? a.concat(COURSES[c].vocab) : a; }, []);
    if (lvl) pool = pool.filter(function (v) { return (v.lvl || 1) === lvl; });
    var weak = [], overdue = [], dueToday = [], brandNew = [];
    pool.forEach(function (v) {
      var c = state.learn.cards[v.id];
      if (!c) { brandNew.push(v); return; }
      if (c.due > now.key) return; // not due yet
      if ((c.lapses || 0) > 0) { weak.push(v); return; }
      if (c.due < now.key) overdue.push(v); else dueToday.push(v);
    });
    overdue.sort(function (a, b) { var da = state.learn.cards[a.id].due, db = state.learn.cards[b.id].due; return da < db ? -1 : (da > db ? 1 : 0); });
    var backlog = weak.length + overdue.length + dueToday.length;
    var counters = srsDayCounters(now);
    var reviewRoom = Math.max(0, srsReviewLimit() - counters.reviewDone);
    var newRoom = backlog > 60 ? 0 : Math.max(0, srsNewLimit() - counters.newDone);
    var reviewPart = weak.concat(overdue).concat(dueToday).slice(0, reviewRoom);
    var newPart = shuffle(brandNew).slice(0, newRoom);
    var cap = max || (reviewRoom + newRoom) || 1;
    return interleaveCourses(reviewPart.concat(newPart).slice(0, cap));
  }
  // One-time migration to the 8-stage system — guarded by srsVersion so it only ever
  // runs once per account. A deterministic (not Math.random) hash-based jitter is
  // applied ONLY to cards that were already at old box 3: those are exactly the ones
  // that could keep climbing further now, and since many words mastered in the same
  // study session would otherwise share the exact same due date, that's also exactly
  // the population most likely to "pile up" on one day — spreading them 0-6 days
  // apart (never earlier) is the one real behavior change this migration makes;
  // every other card's due date is left completely untouched.
  function srsStableJitter(id, max) {
    var h = 0;
    for (var i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
    return h % (max + 1);
  }
  async function migrateSrsV2(now) {
    if ((state.learn.srsVersion || 1) >= 2) return;
    var cards = state.learn.cards || {};
    // Backup first, before any field is touched — local always, and to the cloud too
    // when signed in, so the pre-migration snapshot survives even a lost device.
    try { localStorage.setItem(LSKEY + ":srs2backup", JSON.stringify({ at: now.ms, cards: cards })); } catch (e) { }
    if (state.mode === "supa" && store.uid) {
      try {
        await store.sb.from("masar_meta").upsert({ user_id: store.uid, name: "learnBackupSrs2", data: { at: now.ms, cards: cards }, updated_at: new Date().toISOString() }, { onConflict: "user_id,name" });
      } catch (e) { }
    }
    Object.keys(cards).forEach(function (id) {
      var c = cards[id], wasBox3 = (c.box || 0) >= 3 && c.stage == null;
      if (c.stage == null) c.stage = Math.max(0, Math.min(SRS_MAX_STAGE, c.box || 0));
      if (c.lapses == null) c.lapses = 0;
      if (wasBox3 && c.due) c.due = addDays(c.due, srsStableJitter(id, 6));
    });
    state.learn.srsVersion = 2;
    saveMeta("learn", 0);
  }

  // ---------------- Phase 8 — قسم نقاط ضعفي (weak points) ----------------
  // A "weak item" wraps either a vocab word (kind:"word", id = vocab id, SRS card
  // in state.learn.cards keeps progressing normally in parallel) or a quiz question
  // (kind:"q", id = QINDEX id). Four ways in: a wrong answer inside a class-session
  // unit (id starting "cls") -> source "class"; a card forgotten twice within 14
  // days -> source "forget"; any other wrong quiz/exam-bank/final-exam answer ->
  // source "exam"; the 🎯 button -> source "manual". A 3-step ladder (تعرّف/استرجاع/
  // استخدام), gated one calendar day apart, graduates the item back out of this list
  // (for a word, its normal SRS card was never touched, so it just resumes Phase 7
  // review as usual; for a question, it's simply cleared).
  var WEAK_SRC_LBL = { all: "الكل", class: "من الكلاس", forget: "بتتنسى", exam: "أخطاء الاختبارات" };
  var WEAK_STEP_LBL = ["تعرّف", "استرجاع", "استخدام"];
  function addWeak(id, kind, source, cid, now, extra) {
    if (!id || state.learn.weak[id]) return;
    now = now || nowR();
    state.learn.weak[id] = Object.assign({ kind: kind, source: source, cid: cid || null, addedAt: now.ms, step: 0, stepDue: null }, extra || {});
    saveMeta("learn", 800);
  }
  function weakCount() { return Object.keys(state.learn.weak).length; }
  function weakItemInfo(w) {
    if (!w) return null;
    if (w.kind === "word") {
      var v = VOCAB_INDEX[w.id]; if (!v) return null;
      return { kind: "word", en: v.en, ar: v.ar, ex: v.ex, exAr: v.exAr, c: v.c };
    }
    if (w.kind === "point") return { kind: "point", q: w.text || "", c: w.cid };
    var q = QINDEX[w.id]; if (!q) return null;
    return { kind: "q", q: q.q, t: q.t, o: q.o, a: q.a, c: q.c, u: q.u };
  }
  function weakList(tab) {
    var out = Object.keys(state.learn.weak).map(function (id) { return Object.assign({ id: id }, state.learn.weak[id]); })
      .filter(function (w) { return weakItemInfo(w); });
    out.sort(function (a, b) { return a.addedAt - b.addedAt; });
    if (!tab || tab === "all") return out;
    return out.filter(function (w) { return w.source === tab; });
  }
  function weakMcqOptions(w, info) {
    if (w.kind === "word") {
      var pool = ALLOWED_COURSES.reduce(function (a, c) { return COURSES[c] ? a.concat(COURSES[c].vocab) : a; }, []);
      var correct = info.ar;
      var distractors = shuffle(pool.filter(function (v) { return v.ar !== correct; })).slice(0, 3).map(function (v) { return v.ar; });
      if (distractors.length < 3) return null;
      return shuffle([correct].concat(distractors));
    }
    if (info.t === "mcq" && info.o && info.o.length) return optOrder(info, state.wd).map(function (i) { return info.o[i]; });
    return null;
  }
  function weakStart(id) {
    var w = state.learn.weak[id]; if (!w) return;
    var info = weakItemInfo(w); if (!info) { delete state.learn.weak[id]; saveMeta("learn", 0); render(); return; }
    state.wd = { id: id, done: null, correctTxt: "" };
    state.lv = { mode: "weakdrill" };
    render();
  }
  function weakFinishAttempt(ok, correctTxt) {
    var d = state.wd; if (!d) return;
    var w = state.learn.weak[d.id], now = nowR();
    d.done = ok; d.correctTxt = correctTxt;
    if (ok && w) {
      w.step = (w.step || 0) + 1;
      if (w.step >= 3) { delete state.learn.weak[d.id]; state.learn.weakGraduated = (state.learn.weakGraduated || 0) + 1; checkAchievements(now); }
      else w.stepDue = addDays(now.key, 1);
      saveMeta("learn", 400);
    }
    render();
  }
  function weakPick(val) {
    var d = state.wd; if (!d || d.done != null) return;
    var w = state.learn.weak[d.id]; if (!w) return;
    var info = weakItemInfo(w);
    var correct = w.kind === "word" ? info.ar : (Array.isArray(info.a) ? info.a[0] : info.a);
    weakFinishAttempt(val === correct, correct);
  }
  function weakSubmitTyped() {
    var d = state.wd; if (!d || d.done != null) return;
    var inp = $("#weakAns"); if (!inp) return;
    var w = state.learn.weak[d.id]; if (!w) return;
    var info = weakItemInfo(w);
    var correctRaw = w.kind === "word" ? info.en : info.a;
    var correctList = Array.isArray(correctRaw) ? correctRaw : [correctRaw];
    var ok = !!norm(inp.value) && correctList.map(norm).indexOf(norm(inp.value)) !== -1;
    weakFinishAttempt(ok, correctList[0]);
  }

  function level() {
    var xp = state.learn.xp || 0, lv = Math.floor(Math.sqrt(xp / 40)) + 1, base = 40 * (lv - 1) * (lv - 1), next = 40 * lv * lv;
    return { lv: lv, xp: xp, pct: Math.round((xp - base) / (next - base) * 100), need: next - xp };
  }
  function addXp(n, now) {
    state.learn.xp = (state.learn.xp || 0) + n;
    now = now || nowR();
    var k = now.key;
    state.learn.study[k] = (state.learn.study[k] || 0) + n;
    maybeAwardFreeze(now);
  }
  // "يومًا مُجمَّد" — a day the streak treats as studied because a freeze covered it.
  function studiedOrFrozen(k) { return !!state.learn.study[k] || !!(state.learn.freezeDays && state.learn.freezeDays[k]); }
  function studyStreak(now) {
    var k = now.key, n = 0;
    if (!studiedOrFrozen(k)) k = addDays(k, -1);
    while (studiedOrFrozen(k) && n < 5000) { n++; k = addDays(k, -1); }
    return n;
  }
  // Phase 11 — سلسلة تعلّم + تجميد 🧊: every 7 days of streak banks one freeze
  // (max 2); maybeUseStreakFreeze() spends one automatically to bridge a single
  // missed day so the streak doesn't reset to zero over it.
  function maybeAwardFreeze(now) {
    var streak = studyStreak(now), milestone = Math.floor(streak / 7) * 7;
    if (milestone > 0 && (state.learn.freezeAt || 0) < milestone) {
      state.learn.freezeAt = milestone;
      state.learn.freezes = Math.min(2, (state.learn.freezes || 0) + 1);
      toast("🧊 كسبت تجميدة جديدة لسلسلة التعلّم!");
    }
  }
  function maybeUseStreakFreeze(now) {
    var y = addDays(now.key, -1), dayBefore = addDays(y, -1);
    if (studiedOrFrozen(y) || y >= now.key) return;
    if (!studiedOrFrozen(dayBefore)) return; // nothing to bridge — streak was already broken
    if ((state.learn.freezes || 0) <= 0) return;
    if (!state.learn.freezeDays) state.learn.freezeDays = {};
    state.learn.freezeDays[y] = true;
    state.learn.freezes--;
    state.learn.freezesUsed = (state.learn.freezesUsed || 0) + 1;
    saveMeta("learn", 0);
    toast("🧊 استخدمنا تجميدة عشان نحافظ على سلسلتك");
  }
  function dueCards(now, cid, lvl) {
    var list = cid ? (COURSES[cid] ? COURSES[cid].vocab : []) : ALLOWED_COURSES.reduce(function (a, c) { return COURSES[c] ? a.concat(COURSES[c].vocab) : a; }, []);
    if (lvl) list = list.filter(function (v) { return (v.lvl || 1) === lvl; });
    return list.filter(function (v) { var c = state.learn.cards[v.id]; return !c || c.due <= now.key; });
  }
  function mistakeIds(cid) {
    return Object.keys(state.learn.mistakes).filter(function (id) { return state.learn.mistakes[id] > 0 && QINDEX[id] && (!cid || QINDEX[id].c === cid); });
  }
  function norm(s) { return String(s).toLowerCase().replace(/[‘’ʼ`]/g, "'").replace(/[.!?]+$/g, "").replace(/\s+/g, " ").trim(); }
  // Course options are stored with the right answer usually first, so every MCQ is
  // shown shuffled: the order is stable while the question is on screen (seeded by the
  // question and the current lesson/quiz session) and different in the next session.
  function optOrder(q, holder) {
    var n = (q.o || []).length, seed = holder ? (holder.os || (holder.os = Math.floor(Math.random() * 1e9) + 1)) : 1;
    var key = String(q.id || q.q || "") + "|" + seed, h = 2166136261;
    for (var i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    var idx = []; for (var j = 0; j < n; j++) idx.push(j);
    for (var k = n - 1; k > 0; k--) { h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0; var r = h % (k + 1), t = idx[k]; idx[k] = idx[r]; idx[r] = t; }
    return idx;
  }
  function shuffle(a) { a = a.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; } return a; }


  /* ---------------- achievements (badges) ---------------- */
  var ACHIEVEMENTS = [
    { id: "dlg100", icon: "chat", title: "محادثة بلا خطأ", desc: "أنهيت محادثة كاملة بدرجة 100%.",
      check: function (s) { return Object.keys(s.learn.units).some(function (k) { var u = UNIT_BY_KEY[k]; return u && u.kind === "dialogue" && (s.learn.units[k].best || 0) >= 100; }); } },
    { id: "fifty", icon: "cap", title: "٥٠ كلمة محفوظة", desc: "وصلت لخمسين كلمة في أعلى مستوى حفظ بالكروت.",
      check: function (s) { return Object.keys(s.learn.cards).filter(function (id) { return s.learn.cards[id].box >= 3; }).length >= 50; } },
    { id: "week7", icon: "flame", title: "أسبوع مذاكرة متواصل", desc: "ذاكرت 7 أيام متتالية من غير ما تفوّت يوم.",
      check: function (s, now) { return studyStreak(now) >= 7; } },
    { id: "course1", icon: "cert", title: "شهادة إتمام كورس", desc: "أنهيت كل وحدات كورس كامل.",
      check: function (s) { return ALLOWED_COURSES.some(function (cid) { var c = COURSES[cid]; if (!c) return false; var done = c.units.filter(function (u) { var p = s.learn.units[cid + ":" + u.id]; return p && p.done; }).length; return done >= c.units.length; }); } },
    // Phase 11 — 10 شارات جديدة
    { id: "weakhunter", icon: "shield", title: "صياد الضعف", desc: "ثبّتت 10 نقاط ضعف بالكامل.",
      check: function (s) { return (s.learn.weakGraduated || 0) >= 10; } },
    { id: "month30", icon: "flame", title: "شهر متواصل", desc: "ذاكرت 30 يوم متتالي من غير ما تفوّت يوم.",
      check: function (s, now) { return studyStreak(now) >= 30; } },
    { id: "steadytongue", icon: "vol", title: "لسان ثابت", desc: "نطقت 20 كلمة صح في تمارين النطق.",
      check: function (s) { return (s.learn.speakCardOk || 0) >= 20; } },
    { id: "milestone1", icon: "flame", title: "عدّاء المراحل", desc: "نجحت في أول اختبار مرحلة.",
      check: function (s) { return Object.keys(s.learn.milestones || {}).some(function (k) { return s.learn.milestones[k].passed; }); } },
    { id: "allmilestones", icon: "cert", title: "كل المراحل", desc: "نجحت في كل اختبارات المراحل في كورس كامل.",
      check: function (s) { return ALLOWED_COURSES.some(function (cid) { return allMilestonesPassed(cid) && milestoneBoundaries(cid).length; }); } },
    { id: "sentencewriter", icon: "pin", title: "كاتب الجمل", desc: "كتبت 10 جمل في جملي.",
      check: function (s) { return (s.learn.mySentences || []).length >= 10; } },
    { id: "combo3", icon: "flame", title: "كومبو × 3", desc: "وصلت لكومبو ×3 في اختبار.",
      check: function (s) { return (s.learn.bestCombo || 0) >= 6; } },
    { id: "freezeused", icon: "lock", title: "محافظ", desc: "استخدمت تجميدة لحماية سلسلة التعلّم.",
      check: function (s) { return (s.learn.freezesUsed || 0) >= 1; } },
    { id: "weeklychallenge1", icon: "cap", title: "تحدي الأسبوع", desc: "خلّصت تحدي الأسبوع لأول مرة.",
      check: function (s) { return !!(s.learn.weeklyChallenge && s.learn.weeklyChallenge.done); } },
    { id: "perfectquiz", icon: "cert", title: "قاتل الاختبار", desc: "حصلت على 100% في اختبار من 5 أسئلة فأكثر.",
      check: function (s) { return !!s.learn.perfectQuiz; } }
  ];
  function checkAchievements(now) {
    var got = [];
    ACHIEVEMENTS.forEach(function (b) {
      if (!state.learn.badges[b.id] && b.check(state, now)) { state.learn.badges[b.id] = now.key; got.push(b); }
    });
    if (got.length) { saveMeta("learn", 0); got.forEach(function (b) { toast("🏆 إنجاز جديد: " + b.title); }); }
    return got;
  }


  /* ---------------- daily challenge ---------------- */
  function dailyPool() {
    var pool = [];
    ALLOWED_COURSES.forEach(function (cid) {
      COURSES[cid].units.forEach(function (u) {
        var p = state.learn.units[cid + ":" + u.id];
        if (p && p.done && u.qs) pool = pool.concat(u.qs.map(function (q) { return q.id; }));
      });
    });
    if (pool.length < 5) pool = Object.keys(QINDEX);
    return pool;
  }

  // Phase 11 — تحدي الأسبوع: a bigger (10-question), once-per-week bonus challenge
  // that becomes available every Saturday and stays open all week until attempted.
  function satKeyOf(key) { var back = (dowOf(key) - 6 + 7) % 7; return addDays(key, -back); }
  function weeklyChallengeKey(now) { return satKeyOf(now.key); }
  function currentWeeklyChallenge(now) {
    var w = state.learn.weeklyChallenge;
    return (w && w.key === weeklyChallengeKey(now)) ? w : null;
  }
  function startWeeklyChallenge(now) {
    var w = currentWeeklyChallenge(now);
    if (!w) {
      var pool = shuffle(dailyPool()).slice(0, Math.min(10, dailyPool().length));
      w = { key: weeklyChallengeKey(now), ids: pool, done: false, score: null };
      state.learn.weeklyChallenge = w; saveMeta("learn", 0);
    }
    var qs = w.ids.map(function (id) { return QINDEX[id]; }).filter(Boolean);
    if (!qs.length) { toast("كمّل شوية وحدات الأول عشان يتجهز لك تحدي الأسبوع"); return; }
    state.quiz = { qs: shuffle(qs), i: 0, ok: 0, ans: null, title: "تحدي الأسبوع", unit: null, weekly: true, wrong: [], right: [], pick: [] };
    state.lv = { mode: "quiz", c: state.lv.c || COURSE_ORDER[0] };
    goTab("learn"); render();
  }



  /* ---------------- speaking challenge ---------------- */
  function speechOK() { return !!(window.SpeechRecognition || window.webkitSpeechRecognition); }




  /* learn */
  var COURSE_ICO = { en: "cap", iso: "cert", iso14001: "leaf", iso45001: "shield", iso22000: "food", iso22002100: "food", iso22002: "food", iso17025: "flask", micro: "flask", nutrition: "flame" };
  function courseDone(cid) { var c = COURSES[cid]; return c.units.filter(function (u) { return (state.learn.units[cid + ":" + u.id] || {}).done; }).length; }
  function finalExamPool(cid) {
    var c = COURSES[cid]; if (!c) return [];
    var qs = [];
    (c.units || []).forEach(function (u) { (u.qs || []).forEach(function (q) { qs.push(q); }); });
    (c.examBank || []).forEach(function (q) { qs.push(q); });
    return qs;
  }
  // Phase 11 — اختبار مرحلي 🏁 كل 5 وحدات. milestoneBoundaries(cid) returns the
  // 1-based unit indexes after which a milestone sits (5, 10, 15, ...), stopping
  // one short of the very last unit so the milestone never collides with the
  // final exam's own "all units done" gate.
  // Phase 12 — a course can override the uniform "every 5" rule with its own
  // named-phase boundaries (ISO 22000's "النظام · PRPs وHACCP"), each
  // boundary labeled with the phase that just finished.
  var COURSE_PHASE_BOUNDS = {
    iso22000: { bounds: [4, 8], labels: { 4: "النظام", 8: "PRPs وHACCP" } }
  };
  function milestoneBoundaries(cid) {
    var c = COURSES[cid]; if (!c || !c.units) return [];
    var ov = COURSE_PHASE_BOUNDS[cid];
    if (ov) return ov.bounds.filter(function (n) { return n < c.units.length; });
    if (c.units.length < 5) return [];
    var out = [];
    for (var n = 5; n < c.units.length; n += 5) out.push(n);
    return out;
  }
  function milestonePhaseLabel(cid, n) {
    var ov = COURSE_PHASE_BOUNDS[cid];
    return (ov && ov.labels && ov.labels[n]) || null;
  }
  function milestonePool(cid, n) {
    var c = COURSES[cid]; if (!c) return [];
    var bounds = milestoneBoundaries(cid), idx = bounds.indexOf(n);
    var from = idx > 0 ? bounds[idx - 1] : Math.max(0, n - 5);
    var qs = [];
    c.units.slice(from, n).forEach(function (u) { (u.qs || []).forEach(function (q) { qs.push(q); }); });
    if (qs.length < 15) c.units.forEach(function (u) { (u.qs || []).forEach(function (q) { if (qs.indexOf(q) === -1) qs.push(q); }); });
    return qs;
  }
  function milestoneRec(cid, n) { return (state.learn.milestones || {})[cid + ":" + n] || null; }
  function allMilestonesPassed(cid) {
    return milestoneBoundaries(cid).every(function (n) { var r = milestoneRec(cid, n); return r && r.passed; });
  }
  function startMilestoneExam(cid, n) {
    var pool = shuffle(milestonePool(cid, n).slice()); var take = Math.min(15, pool.length); if (!take) return;
    state.lv.c = cid;
    state.quiz = { qs: shuffle(pool.slice(0, take)), i: 0, ok: 0, ans: null, title: "اختبار المرحلة", unit: null, wrong: [], right: [], pick: [], milestone: { cid: cid, n: n } };
    state.lv = { mode: "quiz", c: cid }; render();
  }
  function fmtArDate(key) {
    var p = String(key).split("-").map(Number);
    if (p.length < 3) return key;
    return p[2] + " " + AR_MONTHS[p[1] - 1] + " " + p[0];
  }
  function unitOf(cid, id) { return COURSES[cid].units.filter(function (x) { return x.id === id; })[0]; }
  // Shown instead of a bare "جارٍ تحميل الكورسات…" line while loadCourses() is still
  // in flight: four placeholder rows shaped like the real course list (icon circle,
  // title line, progress bar), so the screen looks like it's about to fill in rather
  // than looking stuck or broken for the second it takes the course json to arrive.
  function coursesSkeletonHTML() {
    var row = '<div class="unit skel-row"><span class="no skel-pill" style="width:38px;height:38px;border-radius:50%"></span>' +
      '<span class="grow"><span class="skel-pill" style="display:block;width:60%;height:15px;margin-block-end:8px"></span>' +
      '<span class="skel-pill" style="display:block;width:85%;height:11px"></span>' +
      '<div class="bar" style="height:6px;margin-block-start:6px"><i class="skel-pill" style="width:35%"></i></div></span></div>';
    return '<div class="sec-h" aria-hidden="true">اختر الكورس</div><div class="units" aria-label="جارٍ تحميل الكورسات">' + row + row + row + row + "</div>";
  }
  function learnView(now) {
    var v = state.lv;
    var top = head(now);
    if (!Object.keys(COURSES).length) {
      return top + coursesSkeletonHTML();
    }
    if (v.mode === "quiz") return top + quizHTML();
    if (v.mode === "cards") return top + cardsHTML();
    if (v.mode === "notes") return top + notesHTML(v.c);
    if (v.mode === "mysent") return top + mySentencesHTML(v.c);
    if (v.mode === "bank") return top + bankHTML(v.c);
    if (v.mode === "unit") return top + unitFlatHTML(v.c, v.u);
    if (v.mode === "lesson") return top + lessonHTML(v.c, v.u, v.step || 0);
    if (v.mode === "dialogue") return top + dialogueHTML(v.c, v.u);
    if (v.mode === "reading") return top + readingHTML(v.c, v.u);
    if (v.mode === "home") return top + courseHomeHTML(v.c, now);
    if (v.mode === "cert") return top + certHTML(v.c);
    if (v.mode === "weak") return top + weakHTML(now);
    if (v.mode === "weakdrill") return top + weakDrillHTML();
    if (v.mode === "games") return top + gamesHubHTML(v.c);
    if (v.mode === "intro") return top + introHTML();
    if (v.mode === "talk") return top + talkHTML();
    if (v.mode === "coach") return top + coachHTML(now);
    if (v.mode === "phon") return top + phonHTML(now);
    if (v.mode === "enpath") return top + enPathHTML(now);
    if (v.mode === "game") return top + gameHTML();
    return top + catalogHTML(now);
  }
  // Course catalog — the learn tab's landing page: a compact progress strip, a
  // "continue where you left off" card, the recommended English course featured on
  // its own, then every other allowed course as a cover card, and badges last.
  var COURSE_THEME = {
    en: ["#3B6FED", "#1E3FA8"], iso: ["#9A5B26", "#6B3A14"], iso14001: ["#4F7A8C", "#2F5363"], iso45001: ["#F59E0B", "#B86E00"],
    iso22000: ["#E8664A", "#B23E25"], iso22002100: ["#D9822B", "#9C5414"], iso22002: ["#C2593F", "#86321E"], iso17025: ["#7B5CE0", "#4E32A8"], micro: ["#14A3B8", "#0B6E7D"], nutrition: ["#E2477A", "#A6234F"]
  };
  function courseStyle(cid) { var t = COURSE_THEME[cid] || COURSE_THEME.iso; return ' style="--c1:' + t[0] + ";--c2:" + t[1] + '"'; }
  function courseStats(cid) {
    var c = COURSES[cid], done = courseDone(cid), total = c.units.length, vocab = c.vocab || [];
    var started = vocab.filter(function (w) { return state.learn.cards[w.id]; }).length;
    return { done: done, total: total, pct: total ? Math.round(done / total * 100) : 0, words: vocab.length, started: started, hours: Math.max(1, Math.round(total * 20 / 60)) };
  }
  function nextUnit(cid) {
    var c = COURSES[cid];
    return c.units.filter(function (u) { return !(state.learn.units[cid + ":" + u.id] || {}).done; })[0] || null;
  }
  /* -------- order inside a course and between courses -------- */
  function unitIsDone(cid, u) { return !!(state.learn.units[cid + ":" + u.id] || {}).done; }
  // A unit opens only after the one before it is done (or skipped by a stage test).
  function unitLocked(cid, idx) { var c = COURSES[cid]; return idx > 0 && !unitIsDone(cid, c.units[idx - 1]); }
  function courseStages(cid) {
    var n = COURSES[cid].units.length, out = [], from = 0;
    milestoneBoundaries(cid).concat([n]).forEach(function (e) { if (e > from) { out.push({ from: from, to: e }); from = e; } });
    return out;
  }
  function currentStage(cid) {
    var c = COURSES[cid], first = -1;
    for (var i = 0; i < c.units.length; i++) if (!unitIsDone(cid, c.units[i])) { first = i; break; }
    if (first < 0) return null;
    var st = courseStages(cid); for (var j = 0; j < st.length; j++) if (first >= st[j].from && first < st[j].to) return { n: j + 1, from: st[j].from, to: st[j].to, first: first, total: st.length };
    return null;
  }
  function courseComplete(cid) { var c = COURSES[cid]; return !!c && (courseDone(cid) === c.units.length || !!((state.learn.exam || {})[cid] || {}).passed); }
  function courseLockedBy(cid) {
    var pre = COURSE_PREREQ[cid];
    if (!pre || !COURSES[pre] || ALLOWED_COURSES.indexOf(pre) < 0) return null;
    return courseComplete(pre) ? null : pre;
  }
  // Skip test for the current stage: 12 questions from that stage's units, pass 80%.
  function startSkipExam(cid, from, to) {
    var c = COURSES[cid], pool = [];
    c.units.slice(from, to).forEach(function (u) { (u.qs || []).forEach(function (q) { pool.push(q); }); });
    pool = shuffle(pool); var take = Math.min(12, pool.length); if (!take) { toast("مفيش أسئلة كفاية للاختبار ده"); return; }
    state.quiz = { qs: shuffle(pool.slice(0, take)), i: 0, ok: 0, ans: null, title: "اختبار تخطّي", unit: null, wrong: [], right: [], pick: [], skip: { cid: cid, from: from, to: to } };
    state.lv = { mode: "quiz", c: cid }; $("#p-learn").scrollTop = 0; render();
  }
  function courseCardHTML(cid) {
    var c = COURSES[cid], st = courseStats(cid), lockBy = courseLockedBy(cid);
    return '<button class="ccard' + (lockBy ? " clocked" : "") + '" data-act="course-open" data-c="' + cid + '"' + courseStyle(cid) + '>' +
      '<span class="ccover">' + ico(COURSE_ICO[cid]) + (st.pct === 100 ? '<span class="ctag">✓ مكتمل</span>' : lockBy ? '<span class="ctag">' + ico("lock") + " بعد " + esc(plainTitle(COURSES[lockBy].title).split(" —")[0]) + "</span>" : "") + "</span>" +
      '<span class="cbody">' + (c.complement && COURSES[c.complement] ? '<span class="c-comp">' + ic("link") + " مكمّل لـ " + esc(plainTitle(COURSES[c.complement].title).split(" —")[0]) + "</span>" : "") + '<b>' + esc(c.title) + '</b><small class="muted">' + esc(c.desc) + "</small>" +
      '<span class="cmeta"><span class="num">' + st.total + '</span> وحدة · <span class="num">' + st.words + '</span> كلمة · ~<span class="num">' + st.hours + "</span> س</span>" +
      '<span class="cprog"><span class="bar"><i style="width:' + st.pct + '%"></i></span><span class="num">' + st.pct + "%</span></span></span></button>";
  }
  // The English card has exactly two doors: today's 10-minute dose, and «مساري» (every
  // tool — speaking, listening, work English, phrases, games, the grammar course — lives there).
  function featuredCourseHTML() {
    if (ALLOWED_COURSES.indexOf("en") < 0 || !COURSES.en) return "";
    var now = nowR(), d = coD().days[now.key] || {}, done = DOSE_STEPS.filter(function (s) { return d[s[0]]; }).length;
    var next = DOSE_STEPS.filter(function (s) { return !d[s[0]]; })[0], lv = plLevel();
    return '<div class="feat"' + courseStyle("en") + '><div class="row" style="gap:12px;align-items:center"><span class="feat-ic">' + ico("cap") + '</span><div class="grow"><h2>الإنجليزي</h2>' +
      "<p>" + (lv ? "مستواك " + lv + " · " : "") + ic("flame") + " " + doseStreak(now) + " يوم متواصل · الأسبوع ده " + weekDone(now) + "/" + coD().goal + "</p></div></div>" +
      '<div class="feat-prog"><span class="bar"><i style="width:' + done * 25 + '%"></i></span><span>جرعة اليوم <span class="num">' + done + "/4</span></span></div>" +
      '<div class="row wrapr" style="margin-block-start:10px"><button class="btn" data-act="en-path">' + ic("compass") + " سلّم الإنجليزي</button>" + (next
        ? '<button class="btn alt" data-act="co-step" data-s="' + next[0] + '">' + ic("zap") + " " + (done ? "كمّل الجرعة" : "جرعة اليوم") + "</button>"
        : '<span class="chip on">' + ic("check") + " خلصت جرعة النهارده</span>") + "</div></div>";
  }
  function continueCardHTML() {
    var r = state.learn.resume;
    if (!r || !r.c || !COURSES[r.c] || ALLOWED_COURSES.indexOf(r.c) < 0) return "";
    var u = unitOf(r.c, r.u); if (!u) return "";
    var p = state.learn.units[r.c + ":" + r.u] || {};
    var target = p.done ? nextUnit(r.c) : u; if (!target) return "";
    return '<div class="card cont"' + courseStyle(r.c) + '><span class="cont-ic">' + ico(COURSE_ICO[r.c]) + '</span><div class="grow"><small class="muted">كمّل من حيث وقفت · ' + esc(COURSES[r.c].title) + "</small><b>" + esc(plainTitle(target.title)) + "</b></div>" +
      '<button class="btn sm" data-act="unit-open" data-c="' + r.c + '" data-u="' + target.id + '">' + ic("play") + '</button></div>';
  }
  function catalogHTML(now) {
    var L = level(), wc = weakCount(), streak = studyStreak(now);
    var others = ALLOWED_COURSES.filter(function (cid) { return COURSES[cid] && !(cid === "en" && featuredCourseHTML()); });
    return '<div class="lstrip"><span>المستوى <b class="num">' + L.lv + '</b></span><span><b class="num">' + L.xp + '</b> نقطة</span><span>' + ic("flame") + ' <b class="num">' + streak + "</b> يوم</span>" +
      (wc ? '<button class="linkbtn" data-act="weak-open">' + ic("target") + ' <b class="num">' + wc + "</b> نقطة ضعف</button>" : "") + "</div>" +
      continueCardHTML() + featuredCourseHTML() +
      (others.length ? '<div class="sec-h">' + (featuredCourseHTML() ? "كورسات تانية" : "اختر الكورس") + '</div><div class="cgrid">' + others.map(courseCardHTML).join("") + "</div>" : "") +
      badgesHTML();
  }
  function badgesHTML() {
    var earned = ACHIEVEMENTS.filter(function (b) { return state.learn.badges[b.id]; }).length;
    var row = ACHIEVEMENTS.map(function (b) {
      var on = !!state.learn.badges[b.id];
      return '<button class="badge' + (on ? " on" : "") + '" data-act="badge-info" data-b="' + b.id + '" aria-label="' + esc(b.title) + '"><span class="ic">' + ico(on ? b.icon : "lock") + "</span><small>" + esc(b.title) + "</small></button>";
    }).join("");
    return '<details class="c-badges"><summary class="sec-h">الإنجازات · <span class="num">' + earned + "/" + ACHIEVEMENTS.length + '</span></summary><div class="badgerow">' + row + "</div></details>";
  }
  // Phase 10 — "جملي" (my sentences): a plain, append-only place to keep every
  // self-produced English sentence, fed from the lesson's production step, the
  // dialogue "اكتب عن نفسك" prompt, and this screen's own box.
  function saveMySentence(cid, text, now) {
    text = String(text || "").trim(); if (!text) return;
    now = now || nowR();
    if (!state.learn.mySentences) state.learn.mySentences = [];
    state.learn.mySentences.push({ id: "ms" + now.ms + "_" + Math.floor(Math.random() * 1000), cid: cid || null, text: text, ts: now.ms });
    saveMeta("learn", 400);
  }
  function mySentencesHTML(cid) {
    var list = (state.learn.mySentences || []).filter(function (s) { return s.cid === cid; }).slice().sort(function (a, b) { return b.ts - a.ts; });
    var rows = list.length ? list.map(function (s) {
      return '<div class="card" style="margin-block-end:8px"><div class="row between" style="align-items:flex-start"><p class="en" style="margin:0;flex:1" dir="ltr">' + esc(s.text) + "</p>" + spkBtn(s.text) + "</div>" +
        '<small class="muted">' + greg(keyOf(new Date(s.ts))) + "</small></div>";
    }).join("") : '<p class="muted" style="padding:10px 0">لسه مكتبتش جمل. اكتب أول جملة بتاعتك فوق — ممكن تكون عنك أو عن يومك.</p>';
    return '<button class="linkbtn" data-act="lhome" data-c="' + cid + '">← رجوع للكورس</button>' +
      '<div class="card"><h2 style="margin:0 0 6px">' + ic("pen") + ' جملي</h2><p class="muted" style="font-size:13px;margin:0 0 10px">اكتب جملة إنجليزي عن نفسك أو يومك، وهتفضل محفوظة هنا تقدر ترجع لها.</p>' +
      '<textarea class="inp" id="msDraft" dir="ltr" rows="2" placeholder="e.g. I woke up early today..."></textarea>' +
      '<button class="btn sm" style="margin-block-start:8px" data-act="ms-save" data-c="' + cid + '">حفظ</button></div>' +
      '<div class="sec-h">المحفوظ (' + list.length + ")</div>" + rows;
  }
  function noteCardHTML(cid, n) {
    var rows = n.rows.map(function (r) {
      return '<div class="nrow"><b>' + fmtEn(r.label) + "</b><span>" + fmtEn(r.ex) + "</span></div>";
    }).join("");
    return '<div class="card notecard"><div class="row between"><h3>' + esc(n.title) + '</h3><button class="del" data-act="note-del" data-c="' + cid + '" data-id="' + esc(n.id) + '" aria-label="حذف">' + ico("trash") + "</button></div>" +
      '<div class="ntable">' + rows + "</div></div>";
  }
  function notesHTML(cid) {
    var c = COURSES[cid];
    var list = (state.learn.notes[cid] || []).slice().sort(function (a, b) { return b.ts - a.ts; });
    var cardsOut = list.length ? list.map(function (n) { return noteCardHTML(cid, n); }).join("") :
      '<p class="muted" style="font-size:14px;padding:6px 0">لسه مفيش قاعدة محفوظة هنا. ضيف أول قاعدة من النموذج فوق.</p>';
    if (!state.ndraft) state.ndraft = freshDraft();
    var d = state.ndraft;
    var rowsForm = d.rows.map(function (r, i) {
      return '<div class="ndrow">' +
        '<input class="inp" id="ndLabel' + i + '" placeholder="البند، زي: he / she / it" value="' + esc(r.label) + '">' +
        '<input class="inp" id="ndEx' + i + '" placeholder="مثال: She has a car." value="' + esc(r.ex) + '">' +
        (d.rows.length > 1 ? '<button class="ndrm" data-act="note-row-del" data-i="' + i + '" aria-label="حذف الصف">' + ico("trash") + "</button>" : '<span class="ndrm-ph"></span>') +
        "</div>";
    }).join("");
    return '<button class="linkbtn" data-act="lhome" data-c="' + cid + '">← رجوع للكورس</button>' +
      '<div class="card"><h2><span class="hico">' + ico("pin") + "</span> المهم</h2>" +
      '<p class="muted" style="font-size:14px;margin-block-end:12px">قاعدة جديدة في ' + esc(c.title) + '؟ اكتب عنوانها، وتحت كل بند فيها مع مثاله — زي كل ضمير ومثاله لوحده، مش سطر واحد مخلوط.</p>' +
      '<input class="inp" id="ndTitle" placeholder="عنوان القاعدة، زي: ضمائر الفاعل" value="' + esc(d.title) + '" style="margin-block-end:10px">' +
      '<div class="ndrows">' + rowsForm + "</div>" +
      '<button class="linkbtn" data-act="note-row-add" style="margin-block-start:4px">+ إضافة بند</button>' +
      '<button class="btn sm" data-act="note-add" data-c="' + cid + '" style="margin-block-start:10px;width:100%">حفظ القاعدة</button></div>' +
      '<div class="sec-h">اللي محفوظ (' + list.length + ")</div>" + cardsOut;
  }
  var LVL_LBL = { 0: "الكل", 1: "مبتدئ", 2: "متوسط", 3: "متقدم" };
  function bankHTML(cid) {
    var c = COURSES[cid], vocab = c.vocab || [];
    var q = norm(state.bankQ || ""), lvl = state.bankLvl || 0, onlyNew = !!state.bankNew;
    var known = {};
    vocab.forEach(function (v) { var cc = state.learn.cards[v.id]; known[v.id] = !!cc && cardStage(cc) >= 3; });
    var knownCount = vocab.filter(function (v) { return known[v.id]; }).length;
    var list = vocab.filter(function (v) {
      if (lvl && (v.lvl || 1) !== lvl) return false;
      if (onlyNew && known[v.id]) return false;
      if (q && v.en.toLowerCase().indexOf(q) === -1 && v.ar.indexOf(state.bankQ || "") === -1) return false;
      return true;
    });
    var lvlChips = '<div class="row wrapr" style="margin-block-start:8px">' + [0, 1, 2, 3].map(function (l) {
      return '<button class="chipbtn' + (lvl === l ? " on" : "") + '" data-act="bank-lvl" data-c="' + cid + '" data-lvl="' + l + '">' + LVL_LBL[l] + "</button>";
    }).join("") + '<button class="chipbtn' + (onlyNew ? " on" : "") + '" data-act="bank-new" data-c="' + cid + '">لسه ما حفظتهاش</button></div>';
    var rows = list.length ? list.map(function (v) {
      return '<div class="bankrow' + (known[v.id] ? " known" : "") + '">' +
        '<div class="bw">' + (v.emoji ? '<span style="font-size:18px;margin-inline-end:4px">' + v.emoji + "</span>" : "") + '<span class="en">' + esc(v.en) + "</span>" + spkBtn(v.ex || v.en) + "</div>" +
        '<div class="ar">' + esc(v.ar) + "</div>" +
        (v.ex ? '<div class="bex">' + fmtEn(v.ex) + "</div>" : "") +
        (v.exAr ? '<div class="bex" style="direction:rtl;text-align:start">' + esc(v.exAr) + "</div>" : "") +
        '<button class="bankchk' + (known[v.id] ? " on" : "") + '" data-act="bank-toggle" data-id="' + v.id + '">' + (known[v.id] ? "✓ متعلّمة" : "علّمها كمعروفة") + "</button>" +
        (state.learn.weak[v.id] ? "" : '<button class="linkbtn" style="margin-block-start:4px" data-act="weak-add" data-id="' + v.id + '" data-kind="word" data-cid="' + (v.c || cid) + '">' + ic("target") + ' ضيفها لنقاط ضعفي</button>') +
        "</div>";
    }).join("") : '<div class="bankempty">مفيش كلمات مطابقة للبحث أو الفلتر.</div>';
    return '<button class="linkbtn" data-act="lhome" data-c="' + cid + '">← رجوع للكورس</button>' +
      '<div class="card"><div class="bankhead"><h2><span class="hico">' + ico("book") + "</span> بنك الكلمات</h2><span class=\"chip num\">" + knownCount + "/" + vocab.length + "</span></div>" +
      '<p class="muted" style="font-size:14px;margin-block-end:4px">كل كلمات ' + esc(c.title) + ' في مكان واحد، تقدر ترجع لها في أي وقت — سواء دلوقتي أو بعد ما تحفظها بأسابيع.</p>' +
      '<input class="inp" id="bankq" dir="rtl" placeholder="دور على كلمة بالإنجليزي أو العربي…" value="' + esc(state.bankQ || "") + '" style="margin-block-start:8px">' +
      lvlChips + "</div>" +
      '<div class="sec-h">الكلمات (' + list.length + ")</div>" + rows;
  }
  function finalExamCardHTML(cid, c, done) {
    var total = c.units.length, pool = finalExamPool(cid);
    var rec = (state.learn.exam || {})[cid];
    var ms = milestoneBoundaries(cid), msLeft = ms.filter(function (n) { var r = milestoneRec(cid, n); return !r || !r.passed; }).length;
    var locked = done < total || msLeft > 0;
    var info = locked
      ? (done < total
        ? '<p class="muted" style="font-size:14px;margin-block-start:4px">أكمل كل وحدات الكورس (' + done + "/" + total + ') لفتح الامتحان النهائي</p>'
        : '<p class="muted" style="font-size:14px;margin-block-start:4px">نجّح في ' + msLeft + (msLeft === 1 ? " اختبار مرحلة " + ic("flag") + " لسه" : " اختبارات مرحلة " + ic("flag") + " لسه") + ' قبل الامتحان النهائي</p>')
      : '<p class="muted" style="font-size:14px;margin-block-start:4px">' + Math.min(30, pool.length) + ' سؤال من كل الكورس · النجاح من 80%' + (rec ? " · أفضل نتيجة <span class=\"num\">" + rec.best + "%</span>" : "") + "</p>";
    var actions = locked ? "" :
      '<div class="row wrapr">' +
      (rec && rec.passed ? '<button class="btn alt" data-act="cert-open" data-c="' + cid + '">' + ico("cert") + " شهادتي</button>" : "") +
      '<button class="btn" data-act="final-exam" data-c="' + cid + '">' + (rec ? "أعد الامتحان" : "ابدأ الامتحان") + "</button>" +
      "</div>";
    return '<div class="card" style="margin-block-start:14px"><div class="row between"><div><h3 style="margin:0">الامتحان النهائي</h3>' + info + "</div>" + actions + "</div></div>";
  }
  function courseAboutHTML(c, cid) {
    if (!c.outcomes || !c.outcomes.length) return "";
    return '<details class="card c-about"' + (courseDoneAny(c, cid) ? "" : " open") + "><summary><b>" + ic("target") + " هتطلع من الكورس ده بإيه؟</b></summary>" +
      (c.about ? '<p class="muted" style="font-size:14px;margin-block:8px">' + fmtEn(c.about) + "</p>" : "") +
      "<ul>" + c.outcomes.map(function (o) { return "<li>" + fmtEn(o) + "</li>"; }).join("") + "</ul>" +
      (c.audience ? '<p class="muted" style="font-size:13px"><b>مناسب لـ:</b> ' + esc(c.audience) + "</p>" : "") + "</details>";
  }
  // Main course → "كمّل بالكورسات المكمّلة" cards; complement → link back to the main course.
  function complementsHTML(c, cid) {
    var list = (COURSE_COMPLEMENTS[cid] || []).filter(function (x) { return COURSES[x] && ALLOWED_COURSES.indexOf(x) >= 0; });
    if (list.length) return '<div class="sec-h">كورسات مكمّلة</div><p class="muted" style="font-size:13px;margin:-4px 0 8px">تفاصيل البرامج التمهيدية (PRPs) اللي 22000 بيطلبها — خدهم بعد الكورس ده أو بالتوازي معاه.</p><div class="cgrid">' + list.map(courseCardHTML).join("") + "</div>";
    if (c.complement && COURSES[c.complement] && ALLOWED_COURSES.indexOf(c.complement) >= 0)
      return '<button class="card c-back" data-act="course-open" data-c="' + c.complement + '">' + ic("link") + "<span>الكورس ده مكمّل لـ <b>" + esc(COURSES[c.complement].title) + "</b> — افتحه</span></button>";
    return "";
  }
  function courseDoneAny(c, cid) { return c.units.some(function (u) { return (state.learn.units[cid + ":" + u.id] || {}).done; }); }
  function courseLockedHTML(cid, pre) {
    var c = COURSES[cid], P = COURSES[pre], pt = plainTitle(P.title);
    return '<button class="linkbtn" data-act="lcourses">← الكورسات</button>' +
      '<div class="chero"' + courseStyle(cid) + '><div class="row" style="gap:12px;align-items:center"><span class="feat-ic">' + ico("lock") + '</span><div><h2>' + esc(c.title) + "</h2><p>" + esc(c.desc) + "</p></div></div></div>" +
      '<div class="card c-lock"><h3>' + ico("lock") + ' الكورس ده بيفتح بعد «' + esc(pt) + '»</h3><p class="muted">المحتوى هنا مبني على اللي في «' + esc(pt) + '». خلّصه الأول، أو لو عارفه كويس انجح في امتحانه النهائي (80٪) والكورس ده يتفتح على طول.</p>' +
      '<div class="row wrapr" style="gap:8px"><button class="btn" data-act="course-open" data-c="' + pre + '">روح لـ «' + esc(pt.split(" —")[0]) + '»</button><button class="btn alt" data-act="final-exam" data-c="' + pre + '">' + ico("cap") + " امتحان التخطّي</button></div></div>" +
      courseAboutHTML(c, cid);
  }
  function skipCardHTML(cid) {
    var st = currentStage(cid); if (!st || st.to - st.first < 2) return "";
    return '<div class="card c-skip"><div class="grow"><b>' + ic("zap") + " عارف المرحلة " + st.n + " كويس؟</b><small class=\"muted\">اختبار تخطّي للوحدات " + (st.from + 1) + "–" + st.to + " · 12 سؤال · النجاح 80٪</small></div>" +
      '<button class="btn sm alt" data-act="skip-exam" data-c="' + cid + '" data-f="' + st.from + '" data-t="' + st.to + '">ابدأ الاختبار</button></div>';
  }
  function courseHomeHTML(cid, now) {
    var lockBy = courseLockedBy(cid); if (lockBy) return courseLockedHTML(cid, lockBy);
    var c = COURSES[cid], due = dueCards(now, cid, 0).length, ms = weakList("all").filter(function (w) { return w.cid === cid; }).length, done = courseDone(cid);
    var notesCount = (state.learn.notes[cid] || []).length;
    var mySentCount = (state.learn.mySentences || []).filter(function (s) { return s.cid === cid; }).length;
    var st = courseStats(cid), nu = nextUnit(cid), hasVocab = !!(c.vocab && c.vocab.length);
    // Four main tools; the rest are small links so the page stays about the course itself.
    function link(act, icon, label, n) { return '<button class="linkbtn c-link" data-act="' + act + '" data-c="' + cid + '">' + icon + " " + label + (n != null ? ' <span class="num muted">' + n + "</span>" : "") + "</button>"; }
    var links = [
      hasVocab ? link("bank-open", ic("book"), "بنك الكلمات", c.vocab.length) : "",
      hasVocab && c.vocab.length >= 8 && cid !== "en" ? link("games-open", ic("gamepad"), "ألعاب الكلمات") : "",
      mySentCount ? link("mysent-open", ic("pen"), "جملي", mySentCount) : ""
    ].filter(Boolean).join("");
    var cta = nu
      ? '<button class="btn chero-cta" data-act="unit-open" data-c="' + cid + '" data-u="' + nu.id + '">' + ic("play") + ' ' + (done ? "كمّل: " : "ابدأ: ") + esc(plainTitle(nu.title)) + "</button>"
      : '<button class="btn chero-cta" data-act="final-exam" data-c="' + cid + '">' + ic("trophy") + ' الامتحان النهائي</button>';
    function tile(act, icon, label, count, extra) {
      return '<button class="tile" data-act="' + act + '" data-c="' + cid + '"' + (extra || "") + '><span class="tile-ic">' + icon + "</span><b>" + label + "</b>" + (count != null ? '<small class="num">' + count + "</small>" : "") + "</button>";
    }
    return '<button class="linkbtn" data-act="lcourses">← الكورسات</button>' +
      '<div class="chero"' + courseStyle(cid) + '><div class="row" style="gap:12px;align-items:center"><span class="feat-ic">' + ico(COURSE_ICO[cid]) + '</span><div><h2>' + esc(c.title) + "</h2><p>" + esc(c.desc) + "</p></div></div>" +
      '<div class="chero-stats"><div><b class="num">' + st.done + "/" + st.total + '</b><small>وحدة</small></div><div><b class="num">' + st.started + '</b><small>كلمة اتعلمتها</small></div><div><b class="num">' + st.pct + '%</b><small>إنجاز</small></div></div>' +
      '<span class="bar"><i style="width:' + st.pct + '%"></i></span>' + cta + "</div>" +
      (cid === "en" ? '<button class="card co-nudge" data-act="en-path"><span class="co-ic">' + ic("compass") + '</span><span class="grow"><b>سلّم الإنجليزي</b><small class="muted">الطريق كامل بالترتيب: الأصوات، القواعد، الكلام، وامتحان كل مستوى.</small></span><span>←</span></button>' +
        '<button class="card ph-entry" data-act="ph-open"><span class="ph-entry-ic">Aa</span><span class="grow"><b>أصل الحكاية</b><small class="muted">٢٦ حرف و٤٤ صوت: كل حرف بيتنطق إزاي وإمتى صوته بيتغير</small></span><span class="num ph-entry-pct">' + phTotalPct() + "٪</span></button>" : "") +
      '<div class="tiles c-tiles">' +
      tile("cards", ico("refresh"), "كروت المراجعة", due, due ? "" : " disabled") +
      (c.examBank && c.examBank.length ? tile("exambank", ico("cap"), "بنك الأسئلة", c.examBank.length) : "") +
      tile("weak-open", "" + ic("target") + "", "نقاط ضعفي", ms) +
      tile("notes-open", ico("pin"), "المهم", notesCount) +
      "</div>" + (links ? '<div class="c-links">' + links + "</div>" : "") +
      courseAboutHTML(c, cid) + (c.complement ? complementsHTML(c, cid) : "") +
      '<div class="row between" style="margin-block:18px 4px"><h2>خريطة الكورس</h2><span class="chip num">' + done + "/" + c.units.length + "</span></div>" + skipCardHTML(cid) +
      pathHTML(cid, c.units, done) +
      finalExamCardHTML(cid, c, done) + (c.complement ? "" : complementsHTML(c, cid));
  }
  // Phase 11 — خريطة الكورس gets a 🏁 milestone node interleaved every 5 units,
  // on top of the regular unit nodes; a separate rowN counter keeps the l/r zigzag
  // alternating smoothly across both node kinds instead of resetting per unit.
  // Phase 11 — "خريطة الكورس... تفتح لوحدها على الوحدة الجاية": after the path
  // renders, scroll its current node into the middle of the view instead of
  // leaving the person to scroll down and find it themselves.
  function scrollToCurPathNode() {
    setTimeout(function () {
      var el = document.querySelector(".path-cur");
      if (el) el.scrollIntoView({ block: "center" });
    }, 60);
  }
  function milestoneRowHTML(cid, n, done, rowN) {
    var rec = milestoneRec(cid, n), locked = done < n;
    var isCur = !locked && !(rec && rec.passed);
    var side = rowN % 2 === 0 ? "l" : "r";
    var cls = "pnode milestone" + (rec && rec.passed ? " done" : "") + (isCur ? " cur" : "") + (locked ? " lock" : "");
    var inner = locked ? ico("lock") : (rec && rec.passed ? "✓" : "" + ic("flag") + "");
    var act = locked ? ' data-act="locked-unit" data-need="' + n + '"' : ' data-act="milestone-exam" data-c="' + cid + '" data-n="' + n + '"';
    var sub = locked ? "يفتح بعد إكمال " + n + " وحدات" : (rec ? "أفضل نتيجة " + rec.best + "%" : "15 سؤال · النجاح 75%");
    var lbl = milestonePhaseLabel(cid, n);
    var title = lbl ? "" + ic("flag") + " اختبار نهاية مرحلة «" + lbl + "»" : "" + ic("flag") + " اختبار المرحلة";
    return '<div class="prow ' + side + '"><button class="' + cls + '"' + act + '>' + inner + '</button><div class="plbl">' + title + '<small>' + esc(sub) + '</small></div></div>';
  }
  function pathHTML(cid, units, done) {
    var curPicked = false, rowN = 0, out = [], bounds = milestoneBoundaries(cid);
    var stages = courseStages(cid);
    units.forEach(function (u, idx) {
      var p = state.learn.units[cid + ":" + u.id] || {};
      stages.forEach(function (st, si) { if (st.from === idx && stages.length > 1) out.push('<div class="pstage">المرحلة ' + (si + 1) + " <small>· الوحدات " + (st.from + 1) + "–" + st.to + "</small></div>"); });
      var locked = unitLocked(cid, idx);
      var isCur = !locked && !p.done && !curPicked;
      if (isCur) curPicked = true;
      var side = rowN % 2 === 0 ? "l" : "r"; rowN++;
      var cls = "pnode" + (p.done ? " done" : "") + (isCur ? " cur" : "") + (locked ? " lock" : "") + (u.kind ? " bonus" : "");
      var inner = locked ? ico("lock") : (p.done ? "✓" : (u.kind === "dialogue" ? ico("chat") : esc(u.icon)));
      var act = locked ? ' data-act="locked-unit" data-c="' + cid + '"' : ' data-act="unit-open" data-c="' + cid + '" data-u="' + u.id + '"';
      var sub = locked ? "بتفتح بعد اللي قبلها" : (p.skipped ? "اتخطيتها باختبار" : p.best != null ? "أفضل نتيجة " + p.best + "%" : (isCur ? "ابدأ هنا" : "لم تبدأ بعد"));
      out.push('<div class="prow ' + side + (isCur ? " path-cur" : "") + '"><button class="' + cls + '"' + act + '>' + inner + '</button><div class="plbl">' + esc(plainTitle(u.title)) + '<small>' + esc(sub) + '</small></div></div>');
      if (bounds.indexOf(idx + 1) !== -1) { out.push(milestoneRowHTML(cid, idx + 1, done, rowN)); rowN++; }
    });
    var rows = out.join("");
    return '<div class="path">' + rows + "</div>";
  }
  function lessonSteps(u) { return u.pts; }
  // Optional per-unit teaching frame (any course JSON can add these):
  //   hook     — why this matters, in one or two sentences
  //   goals    — "after this lesson you can …" outcomes
  //   summary  — the key takeaways to remember
  //   mistakes — common misunderstandings to avoid
  //   task     — one practical thing to do at work / in life
  function unitIntroHTML(u) {
    if (!u.hook && !(u.goals && u.goals.length)) return "";
    return (u.hook ? '<div class="ug-hook">' + ic("bulb") + "<p>" + fmtEn(u.hook) + "</p></div>" : "") +
      (u.goals && u.goals.length ? '<div class="ug-box"><b>' + ic("target") + " بعد الدرس ده هتقدر:</b><ul>" + u.goals.map(function (g) { return "<li>" + fmtEn(g) + "</li>"; }).join("") + "</ul></div>" : "");
  }
  function unitOutroHTML(u, cid) {
    var out = "";
    if (u.summary && u.summary.length) out += '<div class="ug-box sum"><b>' + ic("check") + " الخلاصة اللي لازم تفتكرها:</b><ul>" + u.summary.map(function (x) { return "<li>" + fmtEn(x) + "</li>"; }).join("") + "</ul></div>";
    if (u.mistakes && u.mistakes.length) out += '<div class="ug-box warn"><b>' + ic("help") + " أخطاء شائعة:</b><ul>" + u.mistakes.map(function (x) { return "<li>" + fmtEn(x) + "</li>"; }).join("") + "</ul></div>";
    if (u.task) {
      var k = cid + ":" + u.id, done = !!((state.learn.tasks || {})[k]);
      out += '<div class="ug-box task"><b>' + ic("briefcase") + " طبّقها في الواقع:</b><p>" + fmtEn(u.task) + "</p>" +
        '<button class="btn sm' + (done ? "" : " alt") + '" data-act="unit-task" data-k="' + k + '">' + (done ? ic("check") + " طبّقتها" : "علّمها إني طبّقتها") + "</button></div>";
    }
    return out;
  }
  function wrongWhyHTML(q, a) {
    if (!a || a.ok || !q.wrong || !q.wrong[a.sel]) return "";
    return '<div class="rule warn"><b>ليه مش «' + esc(a.sel) + '»؟</b> ' + fmtEn(q.wrong[a.sel]) + "</div>";
  }
  function whyLabel(q) { return q.c === "en" ? "القاعدة" : "الشرح"; }
  // Phase 9 — الدرس التفاعلي: "اتعلم ← اتأكد ← طبّق" instead of slides + a next-only
  // button. Screens are rebuilt fresh every render from u.pts/u.qs (stateless) plus
  // state.lv.retry (the only bit of lesson-session state) — see lessonScreens().
  function lessonScreens(cid, id, u) {
    var pts = u.pts || [], qs = u.qs || [], used = {};
    // Real pt-tag matches are resolved for BOTH checkpoints first (no fallback yet),
    // so a question explicitly tagged pt:2 at array index 0 can't be swallowed by
    // checkpoint 1's positional fallback before checkpoint 2 ever gets to look for it.
    // Positional fallback (for a unit with no pt tags at all, or a point with none)
    // only runs afterwards, and only claims an index neither checkpoint already took.
    function pickQuick(idx) {
      for (var k = 0; k < qs.length; k++) { if (!used[k] && qs[k].pt === idx + 1) { used[k] = true; return qs[k]; } }
      return null;
    }
    var chunk1 = pts.slice(0, 2), chunk2 = pts.slice(2, 4), chunk3 = pts.slice(4);
    var q1 = pickQuick(0), q2 = pickQuick(1);
    if (!q1 && !used[0] && qs[0]) { q1 = qs[0]; used[0] = true; }
    if (!q2 && !used[1] && qs[1]) { q2 = qs[1]; used[1] = true; }
    var screens = [{ type: "intro" }], lastPointsIdx = 0;
    if (chunk1.length) { screens.push({ type: "points", items: chunk1, from: 0 }); lastPointsIdx = screens.length - 1; }
    if (q1) screens.push({ type: "quiz", q: q1, backTo: lastPointsIdx });
    if (chunk2.length) { screens.push({ type: "points", items: chunk2, from: 2 }); lastPointsIdx = screens.length - 1; }
    if (q2) screens.push({ type: "quiz", q: q2, backTo: lastPointsIdx });
    if (chunk3.length) { screens.push({ type: "points", items: chunk3, from: 4 }); lastPointsIdx = screens.length - 1; }
    var retry = (state.lv.retry || []).filter(Boolean);
    if (retry.length) screens.push({ type: "retry", q: retry[0] });
    var prodQ = null;
    for (var k2 = 0; k2 < qs.length; k2++) { if (!used[k2]) { prodQ = qs[k2]; used[k2] = true; break; } }
    screens.push({ type: "production", q: prodQ });
    screens.push({ type: "outro" });
    return screens;
  }
  function lessonNavBtn(act, label, k) {
    return '<div class="lnav lnav-sticky"><button class="btn" data-act="' + act + '"' + (k ? ' data-k="' + k + '"' : "") + ">" + label + "</button></div>";
  }
  function lessonQuizBody(q, a, kind) {
    var arQ = /[؀-ۿ]/.test(q.q), body;
    if (q.t === "mcq") {
      body = '<div class="opts">' + optOrder(q, state.lv).map(function (i) { return q.o[i]; }).map(function (o) {
        var c = "opt"; if (a) { if (o === q.a) c += " ok"; else if (o === a.sel) c += " bad"; }
        return '<button class="' + c + '" data-act="lesson-quiz-pick" data-v="' + esc(o) + '" data-k="' + kind + '"' + (a ? " disabled" : "") + ">" + esc(o) + "</button>";
      }).join("") + "</div>";
    } else {
      body = '<div class="opts"><input class="inp" id="lessonQA" dir="ltr" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="اكتب الإجابة" value="' + (a ? esc(a.sel) : "") + '"' + (a ? " disabled" : "") + ">" +
        (a ? "" : '<button class="btn" data-act="lesson-quiz-submit" data-k="' + kind + '">تحقق</button>') + "</div>";
    }
    var correctTxt = Array.isArray(q.a) ? q.a[0] : q.a;
    var fb = a ? '<div class="fb ' + (a.ok ? "ok" : "bad") + '">' + (a.ok ? "✓ صحيح" : "✕ الصواب: <span class=\"en\">" + esc(correctTxt) + "</span>" + spkBtn(correctTxt)) + "</div>" +
      wrongWhyHTML(q, a) + (q.why ? '<div class="rule"><b>' + ic("book") + " " + whyLabel(q) + ':</b> ' + fmtEn(q.why) + "</div>" : "") : "";
    var qRow = '<p class="qtext' + (arQ ? " ar" : "") + '">' + esc(q.q) + "</p>";
    if (!arQ) qRow = '<div class="qtext-row"><p class="qtext" style="margin:0">' + esc(q.q) + "</p>" + spkBtn(q.q.replace(/___/g, "")) + "</div>";
    qRow = questionStemVisual(q) + qRow;
    return '<div class="lstep-card"><span class="tag">' + (kind === "retry" ? "" + ic("repeat") + " نسألك تاني" : "" + ic("help") + " سؤال سريع") + "</span>" + qRow + body + fb + "</div>";
  }
  function lessonProdBody(q, a) {
    var prompt = (q && q.q) || "اكتب جملة قصيرة بتستخدم فيها اللي اتعلمته في الدرس ده.";
    var graded = !!(q && q.a);
    if (a) {
      var fb = graded
        ? '<div class="fb ' + (a.ok ? "ok" : "bad") + '">' + (a.ok ? "✓ تمام!" : "✕ جرّب تقرب من: <span class=\"en\">" + esc(Array.isArray(q.a) ? q.a[0] : q.a) + "</span>") + "</div>"
        : '<div class="fb ok">✓ تمام، كتبت: <span class="en">' + esc(a.sel) + "</span></div>";
      return '<div class="lstep-card"><span class="tag">' + ic("pen") + ' سؤال إنتاج</span><p class="qtext">' + esc(prompt) + "</p>" + fb + "</div>";
    }
    return '<div class="lstep-card"><span class="tag">' + ic("pen") + ' سؤال إنتاج</span><p class="qtext">' + esc(prompt) + '</p>' +
      '<div class="opts"><input class="inp" id="lessonProd" dir="ltr" autocomplete="off" spellcheck="false" placeholder="اكتب جملتك هنا"><button class="btn" data-act="lesson-prod-submit">تحقق</button></div></div>';
  }
  function lessonHTML(cid, id, step) {
    var u = unitOf(cid, id), p = state.learn.units[cid + ":" + id] || {};
    if (!state.lv.retry) state.lv.retry = [];
    var screens = lessonScreens(cid, id, u), n = screens.length, i = Math.max(0, Math.min(n - 1, step || 0));
    var sc = screens[i], a = state.lv.ans;
    var pct = n > 1 ? Math.round(i / (n - 1) * 100) : 100;
    var body, nav;
    if (sc.type === "intro") {
      body = '<div class="lstep-card">' + (unitIntroHTML(u) || '<p class="muted" style="margin:0">يلا نبدأ درس <b>' + esc(plainTitle(u.title)) + "</b> سوا، خطوة خطوة.</p>") + "</div>";
      nav = lessonNavBtn("lesson-next", "يلا نبدأ");
    } else if (sc.type === "points") {
      body = sc.items.map(function (t, k) {
        var absIdx = sc.from + k, txt = ptPlainText(t), pid = cid + ":" + id + ":p" + absIdx;
        return '<div class="lstep-card" style="margin-block-start:10px"><div class="txt">' + renderPt(t) + "</div>" +
          (txt && !state.learn.weak[pid] ? '<button class="linkbtn" style="margin-block-start:6px" data-act="weak-add-point" data-cid="' + cid + '" data-pid="' + pid + '" data-text="' + esc(txt) + '">' + ic("target") + ' ضيفها لنقاط ضعفي</button>' : "") + "</div>";
      }).join("");
      nav = lessonNavBtn("lesson-next", "التالي");
    } else if (sc.type === "quiz" || sc.type === "retry") {
      var q = (sc.type === "retry" && sc.q.alt) ? Object.assign({}, sc.q, { q: sc.q.alt }) : sc.q;
      body = lessonQuizBody(q, a, sc.type);
      if (!a) nav = "";
      else if (a.ok) nav = lessonNavBtn(sc.type === "retry" ? "lesson-retry-next" : "lesson-next", "التالي");
      else nav = '<div class="lnav lnav-sticky">' +
        (sc.type === "quiz" ? '<button class="btn alt" data-act="lesson-jump" data-step="' + sc.backTo + '">ارجع للنقطة</button>' : "") +
        '<button class="btn" data-act="' + (sc.type === "retry" ? "lesson-retry-next" : "lesson-next") + '">التالي</button></div>';
    } else if (sc.type === "production") {
      body = lessonProdBody(sc.q, a);
      nav = a ? lessonNavBtn("lesson-next", "التالي") : "";
    } else {
      body = '<div class="lstep-card">' + unitOutroHTML(u, cid) + '<p class="muted" style="margin:0">خلّصت درس <b>' + esc(plainTitle(u.title)) + "</b>. التدريب الكامل محتاج 80% عشان الوحدة تتحسب مكتملة.</p></div>";
      nav = '<div class="lnav lnav-sticky"><button class="btn" data-act="quiz" data-c="' + cid + '" data-u="' + id + '">ابدأ التدريب (' + u.qs.length + ' أسئلة)</button></div>';
    }
    return '<button class="linkbtn" data-act="lhome" data-c="' + cid + '">← رجوع للكورس</button>' +
      '<div class="card"><h2 style="margin:0 0 10px">' + esc(u.icon + ". " + plainTitle(u.title)) + '</h2><div class="bar"><i style="width:' + pct + '%"></i></div>' +
      '<div class="lseq">' + body + "</div></div>" + nav +
      '<button class="linkbtn" style="margin-block-start:10px" data-act="unit-flat" data-c="' + cid + '" data-u="' + id + '">عرض كل النقاط دفعة واحدة</button>' +
      (p.best != null ? '<p class="muted" style="font-size:14px;margin-block-start:8px">أفضل نتيجة سابقة: ' + p.best + "%</p>" : "") +
      (u.reading ? '<button class="btn alt" style="margin-block-start:10px" data-act="reading-open" data-c="' + cid + '" data-u="' + id + '">' + ic("book") + ' فقرة قراءة · ' + esc(LVL_LBL[u.reading.lvl]) + '</button>' : "");
  }
  function lessonQuizAnswer(val, kind) {
    var u = unitOf(state.lv.c, state.lv.u); if (!u) return;
    var screens = lessonScreens(state.lv.c, state.lv.u, u);
    var sc = screens[Math.max(0, Math.min(screens.length - 1, state.lv.step || 0))];
    if (!sc || (sc.type !== "quiz" && sc.type !== "retry") || state.lv.ans) return;
    var q = sc.q, ok;
    if (q.t === "mcq") ok = val === q.a;
    else { if (!norm(val)) return; ok = q.a.map(norm).indexOf(norm(val)) !== -1; }
    state.lv.ans = { sel: val, ok: ok };
    if (!ok && sc.type === "quiz") {
      if (!state.lv.retry) state.lv.retry = [];
      if (!state.lv.retry.some(function (r) { return r.id === q.id; })) state.lv.retry.push(q);
    }
    render();
  }
  function lessonProdAnswer() {
    var inp = $("#lessonProd"); if (!inp) return;
    var v = inp.value.trim(); if (!v) return;
    var u = unitOf(state.lv.c, state.lv.u); if (!u) return;
    var screens = lessonScreens(state.lv.c, state.lv.u, u);
    var sc = screens[Math.max(0, Math.min(screens.length - 1, state.lv.step || 0))];
    var q = sc && sc.q, ok = true;
    if (q && q.a) { var correctList = Array.isArray(q.a) ? q.a : [q.a]; ok = correctList.map(norm).indexOf(norm(v)) !== -1; }
    state.lv.ans = { sel: v, ok: ok };
    if (!q || !q.a) saveMySentence(state.lv.c, v); // free-production (no fixed answer) -> keep it in "جملي"
    addXp(5, nowR()); saveMeta("learn", 1000);
    render();
  }
  function unitFlatHTML(cid, id) {
    var u = unitOf(cid, id), p = state.learn.units[cid + ":" + id] || {};
    return '<button class="linkbtn" data-act="lhome" data-c="' + cid + '">← رجوع للكورس</button><div class="card"><h2>' + esc(u.icon + ". " + plainTitle(u.title)) + '</h2>' + unitIntroHTML(u) + '<ul class="pts">' +
      u.pts.map(function (t) { return "<li>" + renderPt(t) + "</li>"; }).join("") + "</ul>" + unitOutroHTML(u, cid) +
      '<button class="btn" data-act="quiz" data-c="' + cid + '" data-u="' + id + '">ابدأ التدريب (' + u.qs.length + " أسئلة)</button>" +
      (p.best != null ? '<p class="muted" style="font-size:14px;margin-block-start:8px">أفضل نتيجة: ' + p.best + "%</p>" : "") +
      (u.reading ? '<button class="btn alt" style="margin-block-start:10px" data-act="reading-open" data-c="' + cid + '" data-u="' + id + '">' + ic("book") + ' فقرة قراءة · ' + esc(LVL_LBL[u.reading.lvl]) + '</button>' : "") + "</div>";
  }
  function readingHTML(cid, id) {
    var u = unitOf(cid, id), r = u.reading;
    if (!r) return '<button class="linkbtn" data-act="lhome" data-c="' + cid + '">← رجوع للكورس</button><div class="card">لا توجد فقرة قراءة لهذه الوحدة.</div>';
    var v = state.lv, tr = !!v.tr;
    var fullText = r.sentences.map(function (s) { return s.en; }).join(" ");
    var rows = r.sentences.map(function (s) {
      return '<div style="margin-block-end:14px;padding-block-end:12px;border-block-end:1px dashed var(--line)">' +
        '<div class="row" style="align-items:flex-start;gap:8px"><p class="en" style="margin:0;flex:1">' + esc(s.en) + "</p>" + spkBtn(s.en) + "</div>" +
        (tr ? '<p class="muted" style="direction:rtl;margin:6px 0 0">' + esc(s.ar) + "</p>" : "") +
        "</div>";
    }).join("");
    return '<button class="linkbtn" data-act="lhome" data-c="' + cid + '">← رجوع للكورس</button><div class="card">' +
      '<div class="row between" style="align-items:center"><h2 style="margin:0">' + esc(r.title) + '</h2><span class="muted" style="font-size:12.5px">' + esc(LVL_LBL[r.lvl]) + "</span></div>" +
      '<div class="row wrapr" style="gap:8px;margin-block:10px">' +
      '<button class="btn sm" data-act="speak" data-txt="' + esc(fullText) + '">' + ic("vol") + ' استمع للفقرة كاملة</button>' +
      '<button class="btn sm alt" data-act="reading-tr" data-c="' + cid + '" data-u="' + id + '">' + (tr ? "إخفاء الترجمة" : "إظهار الترجمة") + "</button>" +
      "</div>" +
      '<div style="margin-block-start:6px">' + rows + "</div>" +
      '<button class="btn" data-act="quiz" data-c="' + cid + '" data-u="' + id + '">ابدأ التدريب (' + u.qs.length + " أسئلة)</button>" +
      "</div>";
  }
  // Phase 10: shadowing (🎤 ردّد ورايا) per dialogue line, using the same 80%-overlap
  // speech scoring as the vocab cards' "انطقها" type; state.lv.shadow is the only
  // ephemeral bit, keyed by bubble index, and simply disappears when the dialogue
  // is left (state.lv is replaced wholesale on exit).
  function shadowMic(i, txt) {
    if (!speechOK()) return;
    if (!state.lv.shadow) state.lv.shadow = {};
    if (state.lv.shadow[i] && state.lv.shadow[i].listening) return;
    state.lv.shadow[i] = { listening: true }; render();
    recognizeOnce(function (res) {
      if (res.err) { state.lv.shadow[i] = { err: true }; render(); return; }
      state.lv.shadow[i] = { heard: res.heard, ok: speechScore(res.heard, txt) >= 0.8 };
      render();
    });
  }
  function dialogueHTML(cid, id) {
    var u = unitOf(cid, id), p = state.learn.units[cid + ":" + id] || {};
    if (!state.lv.shadow) state.lv.shadow = {};
    var bubbles = u.dialogue.map(function (t, idx) {
      var sh = state.lv.shadow[idx];
      var shadowRow = !speechOK() ? "" : '<div class="row wrapr" style="margin-block-start:4px;align-items:center;gap:8px">' +
        '<button class="linkbtn" data-act="shadow-mic" data-i="' + idx + '" data-txt="' + esc(t.en) + '">' + (sh && sh.listening ? "باسمع..." : "" + ic("mic") + " ردّد ورايا") + "</button>" +
        (sh && !sh.listening ? ('<small class="muted">' + (sh.err ? "معرفناش نسمعك" : (sh.ok ? "✓ تمام" : "✕ سمعنا: " + esc(sh.heard))) + "</small>") : "") + "</div>";
      return '<div class="bub ' + t.who + '"><div class="en"><span>' + esc(t.en) + "</span>" + spkBtn(t.en) + '</div><div class="ar">' + esc(t.ar) + "</div>" + shadowRow + "</div>";
    }).join("");
    return '<button class="linkbtn" data-act="lhome" data-c="' + cid + '">← رجوع للكورس</button><div class="card"><h2>' + esc(plainTitle(u.title)) + '</h2>' +
      '<p class="muted" style="font-size:14px;margin-block-end:6px">' + fmtEn(u.pts[0]) + '</p>' +
      '<div class="chat">' + bubbles + '</div></div>' +
      '<div class="card" style="margin-block:12px"><h3 style="margin:0 0 6px">اكتب عن نفسك</h3><p class="muted" style="font-size:13px;margin:0 0 8px">جرّب تكتب جملة زي اللي فوق، بس عن نفسك.</p>' +
      '<textarea class="inp" id="dlgDraft" dir="ltr" rows="2" placeholder="Write a sentence about yourself..."></textarea>' +
      '<button class="btn sm" style="margin-block-start:8px" data-act="dlg-save-sentence" data-c="' + cid + '">حفظ في جملي</button></div>' +
      '<div class="card">' +
      '<button class="btn" data-act="quiz" data-c="' + cid + '" data-u="' + id + '">جاوب على أسئلة الحوار (' + u.qs.length + ' أسئلة)</button>' +
      (p.best != null ? '<p class="muted" style="font-size:14px;margin-block-start:8px">أفضل نتيجة: ' + p.best + "%</p>" : "") + "</div>";
  }
  function startQuiz(qs, title, unitId) {
    state.quiz = { qs: shuffle(qs), i: 0, ok: 0, ans: null, title: title, unit: unitId, wrong: [], right: [], pick: [] };
    state.lv = { mode: "quiz", c: state.lv.c }; render();
  }
  function orderBody(q, z, a) {
    var pick = z.pick || [];
    var strip = '<div class="ordstrip">' + (pick.length ? pick.map(function (wi, pos) {
      return '<button class="ordchip on" data-act="ord-rm" data-p="' + pos + '"' + (a ? " disabled" : "") + ">" + esc(q.words[wi]) + "</button>";
    }).join("") : '<span class="ordph">اضغط على الكلمات بالترتيب الصح</span>') + "</div>";
    var bank = '<div class="ordbank">' + q.words.map(function (w, wi) {
      var used = pick.indexOf(wi) !== -1;
      return '<button class="ordchip' + (used ? " used" : "") + '" data-act="ord-pick" data-i="' + wi + '"' + (used || a ? " disabled" : "") + ">" + esc(w) + "</button>";
    }).join("") + "</div>";
    var canSubmit = !a && pick.length === q.words.length;
    return strip + bank + (canSubmit ? '<button class="btn" data-act="ord-submit">تحقق</button>' : "");
  }
  // Phase 12 — 4 new "drawn" question types: the question stem is one of the
  // Phase 12 visual pts templates (bug card / case card / clauses map / timeline)
  // instead of plain text. Reuses the existing mcq/tf/order/match answering
  // mechanics (q.t unchanged) — only q.visual + q.vdata are new, so no quiz
  // engine logic needs touching, just the stem each question type renders.
  function questionStemVisual(q) {
    if (!q || !q.visual || !q.vdata) return "";
    var shape;
    if (q.visual === "bug") shape = Object.assign({ bug: q.vdata.bug }, q.vdata);
    else if (q.visual === "case") shape = Object.assign({ case: q.vdata.case }, q.vdata);
    else if (q.visual === "clauses") shape = { clauses: q.vdata.clauses, title: q.vdata.title };
    else if (q.visual === "timeline") shape = { timeline: q.vdata.timeline, title: q.vdata.title };
    else return "";
    return '<div class="q-visual">' + renderPt(shape) + "</div>";
  }
  function quizHTML() {
    var z = state.quiz; if (!z) return "";
    if (z.i >= z.qs.length) return quizEnd(z);
    var q = z.qs[z.i], a = z.ans, body;
    var arQ = /[؀-ۿ]/.test(q.q);
    if (q.t === "mcq" || q.t === "wrongword") {
      body = '<div class="opts">' + optOrder(q, z).map(function (k) {
        var o = q.o[k], c = "opt"; if (a) { if (o === q.a) c += " ok"; else if (o === a.sel) c += " bad"; }
        return '<button class="' + c + '" data-act="pick" data-k="' + k + '"' + (a ? " disabled" : "") + ">" + esc(o) + "</button>";
      }).join("") + "</div>";
    } else if (q.t === "order") {
      body = orderBody(q, z, a);
    } else if (q.t === "tf") {
      body = '<div class="opts">' + [true, false].map(function (bv) {
        var c = "opt"; if (a) { if (bv === q.a) c += " ok"; else if (bv === a.sel) c += " bad"; }
        return '<button class="' + c + '" data-act="pick-tf" data-v="' + bv + '"' + (a ? " disabled" : "") + ">" + (bv ? "صح" : "غلط") + "</button>";
      }).join("") + "</div>";
    } else if (q.t === "match") {
      // Phase 10 "وصّل": click a left item then its right partner; each pair is
      // graded immediately on commit, and the question as a whole answers once
      // every pair has been attempted.
      if (!z.matchR) z.matchR = shuffle(q.pairs.map(function (_, idx) { return idx; }));
      if (!z.matchDone) z.matchDone = {};
      var leftCol = q.pairs.map(function (pp, li) {
        var d = z.matchDone[li];
        var cls = "opt" + (d ? (d.ok ? " ok" : " bad") : (z.matchSel === li ? " on" : ""));
        return '<button class="' + cls + '" data-act="match-l" data-i="' + li + '"' + (d ? " disabled" : "") + ">" + esc(pp.l) + "</button>";
      }).join("");
      var rightCol = z.matchR.map(function (ri) {
        var usedBy = Object.keys(z.matchDone).filter(function (li) { return z.matchDone[li].rightIdx === ri; })[0];
        var cls = "opt" + (usedBy != null ? (z.matchDone[usedBy].ok ? " ok" : " bad") : "");
        return '<button class="' + cls + '" data-act="match-r" data-i="' + ri + '"' + (usedBy != null ? " disabled" : "") + ">" + esc(q.pairs[ri].r) + "</button>";
      }).join("");
      body = '<div class="cmp-grid"><div class="cmp-col">' + leftCol + "</div><div class=\"cmp-col\">" + rightCol + "</div></div>";
    } else {
      body = '<div class="opts"><input class="inp" id="ans" dir="ltr" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="اكتب الإجابة" value="' + (a ? esc(a.sel) : "") + '"' + (a ? " disabled" : "") + ">" +
        (a ? "" : '<button class="btn" data-act="submit">تحقق</button>') + "</div>";
    }
    var correctTxt = q.t === "order" ? q.a.join(" ") : (q.t === "tf" ? (q.a ? "صح" : "غلط") : (q.t === "match" ? q.pairs.map(function (pp) { return pp.l + " = " + pp.r; }).join("، ") : (Array.isArray(q.a) ? q.a[0] : q.a)));
    var fb = "";
    if (a) fb = '<div class="fb ' + (a.ok ? "ok" : "bad") + '">' + (a.ok ? "✓ صحيح" : "✕ الصواب: <span class=\"en\">" + esc(correctTxt) + "</span>" + spkBtn(correctTxt)) +
      (a.ok && z.lastCombo > 1 ? ' <span class="chip" style="color:var(--amber-deep)">' + ic("zap") + ' ×' + z.lastCombo + "</span>" : "") + "</div>" +
      wrongWhyHTML(q, a) + (q.why ? '<div class="rule"><b>' + ic("book") + " " + whyLabel(q) + ':</b> ' + fmtEn(q.why) + "</div>" : "") +
      '<button class="btn" data-act="qnext">' + (z.i + 1 >= z.qs.length ? "النتيجة" : "التالي") + "</button>";
    var qRow = '<p class="qtext' + (arQ ? " ar" : "") + '" style="margin-block-start:14px">' + esc(q.q) + "</p>";
    if (!arQ) qRow = '<div class="qtext-row" style="margin-block-start:14px">' + '<p class="qtext" style="margin:0">' + esc(q.q) + "</p>" + spkBtn(q.q.replace(/___/g, "")) + "</div>";
    qRow = questionStemVisual(q) + qRow;
    return '<button class="linkbtn" data-act="lhome">← إنهاء</button><div class="card"><div class="crumb"><span>' + esc(z.title) + '</span><span class="num">' + (z.i + 1) + " / " + z.qs.length + '</span></div><div class="bar"><i style="width:' + Math.round(z.i / z.qs.length * 100) + '%"></i></div>' +
      qRow + body + fb + "</div>";
  }
  // Phase 11 — "مقارنة بأفضل نتيجة سابقة", shared by every quiz-result screen.
  function prevBestLine(z, pct) {
    if (z.prevBest == null) return '<p class="muted" style="font-size:13px;margin-block-start:4px">أول مرة تحاول هنا.</p>';
    var diff = pct - z.prevBest;
    return '<p class="muted" style="font-size:13px;margin-block-start:4px">أفضل نتيجة سابقة <span class="num">' + z.prevBest + '%</span>' +
      (diff > 0 ? ' — <span style="color:var(--ok)">تحسّنت ' + diff + "%! 🎉</span>" : (diff < 0 ? " — هذه المرة أقل بـ" + (-diff) + "%" : " — نفس النتيجة")) + "</p>";
  }
  // Phase 11 — "مراجعة الأخطاء بسطر شرح (why)، زرار إضافة الغلط لنقاط الضعف".
  function mistakeReviewHTML(z) {
    if (!z.wrong.length) return "";
    var rows = z.wrong.map(function (id) {
      var q = QINDEX[id]; if (!q) return "";
      var correctTxt = q.t === "order" ? q.a.join(" ") : (q.t === "tf" ? (q.a ? "صح" : "غلط") : (q.t === "match" ? q.pairs.map(function (pp) { return pp.l + " = " + pp.r; }).join("، ") : (Array.isArray(q.a) ? q.a[0] : q.a)));
      var inWeak = !!state.learn.weak[id];
      return '<div class="card" style="margin-block-end:8px;text-align:start">' + questionStemVisual(q) + '<p class="qtext" style="margin:0 0 4px">' + esc(q.q) + '</p>' +
        '<p class="muted" style="font-size:13.5px;margin:0">الصواب: <b>' + esc(correctTxt) + "</b></p>" +
        (q.why ? '<div class="rule" style="margin-block-start:6px"><b>' + ic("book") + '</b> ' + esc(q.why) + "</div>" : "") +
        (inWeak ? '<span class="chip" style="margin-block-start:6px;color:var(--weak)">' + ic("target") + ' في نقاط ضعفك</span>' : '<button class="linkbtn" style="margin-block-start:6px" data-act="weak-add" data-id="' + esc(id) + '" data-kind="q" data-cid="' + (q.c || "") + '">' + ic("target") + ' ضيفها لنقاط ضعفي</button>') +
        "</div>";
    }).join("");
    return '<div class="sec-h">مراجعة الأخطاء (' + z.wrong.length + ")</div>" + rows;
  }
  function quizEnd(z) {
    var pct = Math.round(z.ok / z.qs.length * 100);
    var retryC = "", retryU = "";
    if (z.unit) { var parts = z.unit.split(":"); retryC = parts[0]; retryU = parts[1]; }
    if (z.final) {
      var passed = pct >= 80, cTitle = COURSES[z.examCid] ? COURSES[z.examCid].title : "";
      return '<div class="card"><h2>' + (passed ? "🎉 نجحت في الامتحان النهائي" : "لم تصل لنسبة النجاح") + '</h2><p style="font-size:22px" class="num">' + z.ok + " / " + z.qs.length + " (" + pct + '%)</p>' + prevBestLine(z, pct) + '<p class="muted" style="margin-block:6px 12px">' +
        (passed ? "تهانينا! أنهيت كورس " + esc(cTitle) + " بنجاح. " : "النجاح يتطلب 80% على الأقل. ") + "حصلت على <span class=\"num\">" + z.gain + "</span> نقطة.</p><div class=\"row wrapr\"><button class=\"btn\" data-act=\"lhome\" data-c=\"" + z.examCid + "\">رجوع</button>" +
        (passed ? '<button class="btn alt" data-act="cert-open" data-c="' + z.examCid + '">' + ico("cert") + " الحصول على الشهادة</button>" : '<button class="btn alt" data-act="final-exam" data-c="' + z.examCid + '">أعد الامتحان</button>') +
        "</div></div>" + mistakeReviewHTML(z);
    }
    if (z.skip) {
      var sp = pct >= 80;
      return '<div class="card"><h2>' + (sp ? "🎉 اتخطيت المرحلة" : "محتاج تذاكر المرحلة دي") + '</h2><p style="font-size:22px" class="num">' + z.ok + " / " + z.qs.length + " (" + pct + '%)</p>' +
        '<p class="muted" style="margin-block:6px 12px">' + (sp ? "اتفتحت وحدات المرحلة كلها، وكمّل من المرحلة اللي بعدها." : "التخطي محتاج 80% على الأقل. ذاكر الوحدات بالترتيب، أو جرّب تاني.") + "</p>" +
        '<div class="row wrapr"><button class="btn" data-act="lhome" data-c="' + z.skip.cid + '">رجوع للكورس</button>' + (sp ? "" : '<button class="btn alt" data-act="skip-exam" data-c="' + z.skip.cid + '" data-f="' + z.skip.from + '" data-t="' + z.skip.to + '">جرّب تاني</button>') + "</div></div>" + mistakeReviewHTML(z);
    }
    if (z.milestone) {
      var mpassed = pct >= 75;
      return '<div class="card"><h2>' + (mpassed ? "" + ic("flag") + " نجحت في اختبار المرحلة" : "لم تصل لنسبة النجاح") + '</h2><p style="font-size:22px" class="num">' + z.ok + " / " + z.qs.length + " (" + pct + '%)</p>' + prevBestLine(z, pct) +
        '<p class="muted" style="margin-block:6px 12px">' + (mpassed ? "النجاح 75% فأكثر. حصلت على " : "النجاح يتطلب 75% على الأقل. حصلت على ") + "<span class=\"num\">" + z.gain + "</span> نقطة.</p>" +
        '<div class="row wrapr"><button class="btn" data-act="lhome" data-c="' + z.milestone.cid + '">رجوع</button>' +
        (mpassed ? "" : '<button class="btn alt" data-act="milestone-exam" data-c="' + z.milestone.cid + '" data-n="' + z.milestone.n + '">أعد الاختبار</button>') +
        "</div></div>" + mistakeReviewHTML(z);
    }
    return '<div class="card"><h2>' + (pct >= 80 ? "ممتاز" : (pct >= 50 ? "جيد" : "كمّل وراجع")) + '</h2><p style="font-size:20px" class="num">' + z.ok + " / " + z.qs.length + " (" + pct + '%)</p>' + prevBestLine(z, pct) + '<p class="muted" style="margin-block:6px 12px">حصلت على <span class="num">' + z.gain + "</span> نقطة." + (z.comboBonus ? " (منها " + z.comboBonus + " من الكومبو " + ic("zap") + ")" : "") + '</p><div class="row wrapr"><button class="btn" data-act="lhome">رجوع</button>' +
      (z.unit ? '<button class="btn alt" data-act="quiz" data-c="' + retryC + '" data-u="' + retryU + '">أعد التدريب</button>' : "") + "</div></div>" + mistakeReviewHTML(z);
  }
  function finishQuiz() {
    var z = state.quiz, now = nowR(), pct = Math.round(z.ok / z.qs.length * 100), gain = z.ok * 10 + (z.comboBonus || 0);
    z.wrong.forEach(function (id) {
      state.learn.mistakes[id] = (state.learn.mistakes[id] || 0) + 1;
      // Phase 8: every wrong quiz answer feeds نقاط ضعفي — a class-session unit
      // (id "cls*") files under "class", everything else (regular unit quizzes,
      // exam bank, final exam, dialogues) files under "exam".
      var qq = QINDEX[id];
      if (qq) addWeak(id, "q", /^cls/.test(qq.u || "") ? "class" : "exam", qq.c, now);
    });
    z.right.forEach(function (id) { if (state.learn.mistakes[id]) { state.learn.mistakes[id]--; if (state.learn.mistakes[id] <= 0) delete state.learn.mistakes[id]; } });
    if (z.unit) {
      var p = state.learn.units[z.unit] || {};
      z.prevBest = p.best != null ? p.best : null; // Phase 11: for the "مقارنة بأفضل نتيجة سابقة" line
      p.best = Math.max(p.best || 0, pct); p.tries = (p.tries || 0) + 1;
      if (pct >= 80 && !p.done) { p.done = true; gain += 30; }
      p.date = now.key; // lets the admin dashboard show "last unit worked, when"
      state.learn.units[z.unit] = p;
    }
    if (z.daily && state.learn.daily) { state.learn.daily.done = true; state.learn.daily.score = pct; gain += 15; }
    // Phase 11 — weekly challenge (كل سبت): a bigger, once-per-week bonus quiz.
    if (z.weekly && state.learn.weeklyChallenge) {
      state.learn.weeklyChallenge.done = true; state.learn.weeklyChallenge.score = pct; gain += 25;
    }
    // Phase 11 — milestone (🏁) exam every 5 units: pass threshold 75%, and the
    // final exam stays locked until every milestone for the course is passed.
    if (z.skip && pct >= 80) {
      var sc = COURSES[z.skip.cid];
      sc.units.slice(0, z.skip.to).forEach(function (u) {
        var k = z.skip.cid + ":" + u.id, r = state.learn.units[k] || {};
        if (!r.done) { r.done = true; r.skipped = true; r.date = now.key; r.best = Math.max(r.best || 0, pct); state.learn.units[k] = r; }
      });
      if (milestoneBoundaries(z.skip.cid).indexOf(z.skip.to) >= 0) {
        if (!state.learn.milestones) state.learn.milestones = {};
        var smk = z.skip.cid + ":" + z.skip.to; state.learn.milestones[smk] = Object.assign({ best: 0, tries: 0 }, state.learn.milestones[smk] || {}, { passed: true, date: now.key, best: Math.max(pct, ((state.learn.milestones[smk] || {}).best || 0)) });
      }
      gain += 40;
    }
    if (z.milestone) {
      if (!state.learn.milestones) state.learn.milestones = {};
      var mk = z.milestone.cid + ":" + z.milestone.n;
      var mr = state.learn.milestones[mk] || { best: 0, passed: false, tries: 0 };
      z.prevBest = mr.tries ? mr.best : null;
      mr.best = Math.max(mr.best || 0, pct); mr.tries = (mr.tries || 0) + 1;
      if (pct >= 75) { if (!mr.passed) gain += 40; mr.passed = true; mr.date = now.key; }
      state.learn.milestones[mk] = mr;
    }
    if (z.final && z.examCid) {
      if (!state.learn.exam) state.learn.exam = {};
      var er = state.learn.exam[z.examCid] || { best: 0, passed: false };
      z.prevBest = er.tries ? er.best : null;
      er.best = Math.max(er.best || 0, pct); er.tries = (er.tries || 0) + 1;
      if (pct >= 80) { if (!er.passed) gain += 50; er.passed = true; er.date = now.key; }
      state.learn.exam[z.examCid] = er;
    }
    if (pct === 100 && z.qs.length >= 5) state.learn.perfectQuiz = true;
    z.gain = gain; addXp(gain, now); saveMeta("learn", 0);
    checkAchievements(now);
  }
  function certHTML(cid) {
    var c = COURSES[cid]; if (!c) return "";
    var rec = (state.learn.exam || {})[cid];
    if (!rec || !rec.passed) {
      return '<button class="linkbtn" data-act="lhome" data-c="' + cid + '">← رجوع</button><div class="card"><h2>لسه معندك شهادة</h2><p class="muted" style="margin-block-start:6px">لازم تنجح في الامتحان النهائي لكورس ' + esc(c.title) + " بنسبة 80% فأكثر الأول.</p></div>";
    }
    var name = state.settings.certName || "";
    return '<button class="linkbtn" data-act="lhome" data-c="' + cid + '">← رجوع</button>' +
      '<div class="card"><h2>شهادة إتمام الكورس</h2>' +
      '<label class="field" style="margin-block-start:10px">اكتب اسمك كما يظهر في الشهادة<input id="certNameInput" type="text" value="' + esc(name) + '" placeholder="اسمك بالكامل" dir="auto"></label>' +
      '<div class="row wrapr" style="margin-block-start:8px"><button class="btn alt" data-act="cert-name-save">حفظ الاسم</button></div>' +
      '<div style="margin-block-start:16px;overflow:auto"><canvas id="certCanvas" width="1200" height="850" style="width:100%;max-width:720px;display:block;margin:0 auto;border-radius:12px;background:#fff"></canvas></div>' +
      '<div class="row wrapr" style="margin-block-start:14px">' +
      (name ? '<button class="btn" data-act="cert-download" data-c="' + cid + '">⬇ تحميل الشهادة PDF</button>' : '<p class="muted">اكتب اسمك واحفظه الأول عشان تقدر تنزّل الشهادة</p>') +
      "</div></div>";
  }
  function drawCertOnCanvas(canvas, cid) {
    var c = COURSES[cid]; if (!c || !canvas) return;
    var rec = (state.learn.exam || {})[cid] || {};
    var name = state.settings.certName || "";
    var ctx = canvas.getContext("2d"); if (!ctx) return;
    var W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "#FFFFFF"; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = "#8A5426"; ctx.lineWidth = 10; ctx.strokeRect(20, 20, W - 40, H - 40);
    ctx.strokeStyle = "#EAD8C2"; ctx.lineWidth = 2; ctx.strokeRect(42, 42, W - 84, H - 84);
    ctx.textAlign = "center"; ctx.direction = "rtl";
    ctx.fillStyle = "#8A5426"; ctx.font = "bold 34px 'IBM Plex Sans Arabic', Tahoma, Arial, sans-serif";
    ctx.fillText("مسار", W / 2, 110);
    ctx.fillStyle = "#17301F"; ctx.font = "bold 48px 'IBM Plex Sans Arabic', Tahoma, Arial, sans-serif";
    ctx.fillText("شهادة إتمام", W / 2, 190);
    ctx.fillStyle = "#5E4A3A"; ctx.font = "22px 'IBM Plex Sans Arabic', Tahoma, Arial, sans-serif";
    ctx.fillText("تشهد منصّة مسار بأن", W / 2, 240);
    ctx.fillStyle = "#3A2010"; ctx.font = "bold 54px 'IBM Plex Sans Arabic', Tahoma, Arial, sans-serif";
    ctx.fillText(name || "——", W / 2, 330);
    ctx.strokeStyle = "#8A5426"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(W / 2 - 220, 352); ctx.lineTo(W / 2 + 220, 352); ctx.stroke();
    ctx.fillStyle = "#5E4A3A"; ctx.font = "24px 'IBM Plex Sans Arabic', Tahoma, Arial, sans-serif";
    ctx.fillText("أكمل بنجاح كورس", W / 2, 405);
    ctx.fillStyle = "#3A2010"; ctx.font = "bold 38px 'IBM Plex Sans Arabic', Tahoma, Arial, sans-serif";
    ctx.fillText(c.title, W / 2, 455);
    ctx.fillStyle = "#5E4A3A"; ctx.font = "22px 'IBM Plex Sans Arabic', Tahoma, Arial, sans-serif";
    ctx.fillText("بتقدير " + (rec.best || 0) + "% في الامتحان النهائي", W / 2, 515);
    ctx.fillText("بتاريخ " + fmtArDate(rec.date || ""), W / 2, 555);
    ctx.fillStyle = "#A08A76"; ctx.font = "16px 'IBM Plex Sans Arabic', Tahoma, Arial, sans-serif";
    ctx.fillText("مسار · رحلتك في التعلم والعبادة", W / 2, H - 55);
  }
  function drawCertPreview(cid) {
    var canvas = document.getElementById("certCanvas"); if (!canvas) return;
    try { drawCertOnCanvas(canvas, cid); } catch (e) { }
  }
  // jspdf.umd.min.js is ~420KB — almost nobody downloads a certificate in a given
  // session, so it's not loaded until the moment it's actually needed, instead of
  // blocking every page load. Loaded once; later calls reuse window.jspdf.
  function loadJspdfScript() {
    return new Promise(function (resolve) {
      if (window.jspdf && window.jspdf.jsPDF) { resolve(true); return; }
      var done = false, finish = function (ok) { if (done) return; done = true; resolve(ok); };
      var s = document.createElement("script");
      s.src = "jspdf.umd.min.js";
      s.onload = function () { finish(!!(window.jspdf && window.jspdf.jsPDF)); };
      s.onerror = function () { finish(false); };
      document.head.appendChild(s);
      setTimeout(function () { finish(!!(window.jspdf && window.jspdf.jsPDF)); }, 8000);
    });
  }
  async function downloadCertificate(cid) {
    var c = COURSES[cid]; if (!c) return;
    try {
      if (!window.jspdf || !window.jspdf.jsPDF) {
        toast("جارٍ تحميل مكتبة إنشاء PDF…");
        var ok = await loadJspdfScript();
        if (!ok) { toast("تعذر تحميل مكتبة إنشاء PDF"); return; }
      }
      var canvas = document.createElement("canvas"); canvas.width = 1200; canvas.height = 850;
      drawCertOnCanvas(canvas, cid);
      var img = canvas.toDataURL("image/png");
      var pageW = 842, pageH = 595; // A4 landscape, in points — a normal printable page size
      var doc = new window.jspdf.jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
      doc.addImage(img, "PNG", 0, 0, pageW, pageH, undefined, "FAST");
      doc.save("masar-certificate-" + cid + ".pdf");
    } catch (e) { toast("حصل خطأ أثناء إنشاء الشهادة"); }
  }
  // ---------------- Phase 10 — 7 vocab-card exercise types, rotating by SRS stage ----------------
  var CARD_EX_TYPES = ["choose", "listen", "flip", "type", "dictate", "complete", "speak"];
  var CARD_EX_LBL = { choose: "اختيار المعنى", listen: "اسمع واختار", flip: "الكارت العادي", type: "اكتب الكلمة", dictate: "اسمع واكتب", complete: "كمّل الجملة", speak: "🎤 انطقها" };
  function cardExType(w) {
    var cur = state.learn.cards[w.id], stage = cardStage(cur);
    var idx = Math.min(stage, CARD_EX_TYPES.length - 1);
    if (CARD_EX_TYPES[idx] === "speak" && !speechOK()) idx = CARD_EX_TYPES.length - 2; // mic unsupported -> fall back, never shown
    return CARD_EX_TYPES[idx];
  }
  function mcqFrom(list, correct, n) {
    var d = shuffle(list.filter(function (x) { return x && x !== correct; })).slice(0, n - 1);
    if (d.length < n - 1) return null;
    return shuffle([correct].concat(d));
  }
  // Phase 10 typing correction: same norm() case/whitespace tolerance everywhere,
  // plus a friendlier "قرّبت!" for a single-letter slip on a longer word, plus a
  // letter-by-letter red/green diff instead of just dumping the right answer.
  function isNearMiss(a, b) {
    a = norm(a); b = norm(b);
    if (a === b) return false;
    if (Math.max(a.length, b.length) < 5) return false;
    if (Math.abs(a.length - b.length) > 1) return false;
    var la = a.length, lb = b.length, i = 0, j = 0, diffs = 0;
    while (i < la && j < lb) {
      if (a[i] === b[j]) { i++; j++; continue; }
      diffs++; if (diffs > 1) return false;
      if (la === lb) { i++; j++; } else if (la > lb) i++; else j++;
    }
    return true;
  }
  function charDiffHTML(typed, correct) {
    var n = Math.max(typed.length, correct.length), out = "";
    for (var i = 0; i < n; i++) {
      var tC = typed[i]; if (tC == null) continue;
      var cC = correct[i], ok = cC != null && tC.toLowerCase() === cC.toLowerCase();
      out += '<span style="color:var(--' + (ok ? "ok" : "bad") + ')">' + esc(tC) + "</span>";
    }
    return '<span class="en" dir="ltr">' + out + "</span>";
  }
  function cardTypedFeedback(a, correct) {
    if (a.ok) return '<div class="fb ok">✓ صحيح</div>';
    var near = isNearMiss(a.sel, correct);
    return '<div class="fb bad">' + (near ? "🔸 قرّبت! " : "✕ ") + "الصح: " + charDiffHTML(a.sel, correct) + "</div>";
  }
  // Phase 10 speech scoring: word-overlap ratio, 80%+ counts as correct — looser
  // than the exact/substring check the standalone "تحدي النطق" screen still uses.
  function speechScore(heard, target) {
    var h = norm(heard).split(/\s+/).filter(Boolean), t = norm(target).split(/\s+/).filter(Boolean);
    if (!t.length) return 0;
    var matched = 0, left = h.slice();
    t.forEach(function (ww) { var idx = left.indexOf(ww); if (idx !== -1) { matched++; left.splice(idx, 1); } });
    return matched / t.length;
  }
  function recognizeOnce(cb) {
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { cb({ err: true, heard: "" }); return; }
    try {
      var r = new SR(); r.lang = "en-US"; r.maxAlternatives = 1;
      r.onresult = function (e) { cb({ heard: e.results[0][0].transcript }); };
      r.onerror = function () { cb({ err: true, heard: "" }); };
      r.start();
    } catch (e) { cb({ err: true, heard: "" }); }
  }
  function cardOptsHTML(opts, correct, a) {
    return '<div class="opts">' + opts.map(function (o) {
      var cls = "opt"; if (a) { if (o === correct) cls += " ok"; else if (o === a.sel) cls += " bad"; }
      return '<button class="' + cls + '" data-act="card-pick" data-v="' + esc(o) + '"' + (a ? " disabled" : "") + ">" + esc(o) + "</button>";
    }).join("") + "</div>";
  }
  function vocabPool(cid) {
    return cid && COURSES[cid] ? COURSES[cid].vocab : ALLOWED_COURSES.reduce(function (a, c) { return COURSES[c] ? a.concat(COURSES[c].vocab) : a; }, []);
  }
  function cardExBody(w, ex, c) {
    var a = c.ans;
    if (ex === "flip") {
      var emoji = w.emoji ? '<div style="font-size:40px;line-height:1.2">' + w.emoji + "</div>" : "";
      var face = c.flip ? emoji + '<div class="w" style="direction:rtl;font-size:30px">' + esc(w.ar) + '</div><div class="en muted">' + esc(w.ex) + "</div>" + (w.exAr ? '<div class="muted" style="direction:rtl">' + esc(w.exAr) + "</div>" : "") + spkBtn(w.ex || w.en) : emoji + '<div class="w">' + esc(w.en) + "</div>" + spkBtn(w.en) + '<div class="muted">اضغط لإظهار المعنى</div>';
      return '<div class="card flash" data-act="flip" role="button" tabindex="0">' + face + "</div>";
    }
    if (ex === "choose") {
      var optsAr = mcqFrom(vocabPool(w.c).map(function (v) { return v.ar; }), w.ar, 4) || mcqFrom(vocabPool(null).map(function (v) { return v.ar; }), w.ar, 4);
      if (!optsAr) return cardExBody(w, "flip", c);
      return '<div class="lstep-card">' + (w.emoji ? '<div style="font-size:32px">' + w.emoji + "</div>" : "") + '<div class="qtext-row"><p class="qtext" style="margin:0">ايه معنى: <span class="en">' + esc(w.en) + "</span></p>" + spkBtn(w.en) + "</div>" + cardOptsHTML(optsAr, w.ar, a) + "</div>";
    }
    if (ex === "listen") {
      var optsEn = mcqFrom(vocabPool(w.c).map(function (v) { return v.en; }), w.en, 4) || mcqFrom(vocabPool(null).map(function (v) { return v.en; }), w.en, 4);
      if (!optsEn) return cardExBody(w, "flip", c);
      return '<div class="lstep-card"><p class="qtext">اسمع، وبعدين اختار اللي سمعته</p>' +
        '<button class="btn alt" data-act="speak" data-txt="' + esc(w.en) + '">' + ico("vol") + " اسمع</button>" +
        cardOptsHTML(optsEn, w.en, a) + "</div>";
    }
    if (ex === "type" || ex === "dictate" || ex === "complete") {
      var prompt = "", masked = "";
      if (ex === "type") prompt = "اكتب الكلمة الإنجليزية لمعنى: " + w.ar;
      else if (ex === "dictate") prompt = "اسمع واكتب اللي سمعته";
      else { masked = w.ex ? esc(w.ex).replace(new RegExp(w.en.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), "_____") : ""; if (!masked) prompt = "اكتب: " + w.en; }
      return '<div class="lstep-card">' +
        (ex === "dictate" ? '<button class="btn alt" data-act="speak" data-txt="' + esc(w.en) + '">' + ico("vol") + " اسمع</button>" : "") +
        (prompt ? '<p class="qtext">' + esc(prompt) + "</p>" : "") +
        (masked ? '<p class="qtext">' + masked + "</p>" : "") +
        (a ? cardTypedFeedback(a, w.en) : '<div class="opts"><input class="inp" id="cardAns" dir="ltr" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="اكتب هنا"><button class="btn" data-act="card-submit">تحقق</button></div>') +
        "</div>";
    }
    if (ex === "speak") {
      var fb = a ? ('<div class="fb ' + (a.ok ? "ok" : "bad") + '">' + (a.err ? "✕ معرفناش نسمعك، جرّب تاني" : (a.ok ? "✓ نطق صح! سمعنا: " + esc(a.heard) : "✕ سمعنا: " + esc(a.heard) + " — الصح: <span class=\"en\">" + esc(w.en) + "</span>")) + "</div>") : "";
      return '<div class="lstep-card"><p class="qtext">انطق: <span class="en" dir="ltr">' + esc(w.en) + "</span></p>" +
        (a ? "" : '<button class="miccal' + (c.listening ? " on" : "") + '" data-act="card-mic">' + ico("vol") + "<span>" + (c.listening ? "باسمع..." : "اضغط واتكلم") + "</span></button>") +
        fb + "</div>";
    }
    return "";
  }
  function cardAnswer(val, isTyped) {
    var c = state.card; if (!c || c.ans) return;
    var w = c.q[c.i], ex = cardExType(w), ok;
    if (ex === "choose") ok = val === w.ar;
    else if (ex === "listen") ok = val === w.en;
    else { if (isTyped && !norm(val)) return; ok = norm(val) === norm(w.en); }
    c.ans = { sel: val, ok: ok };
    render();
  }
  function cardMic() {
    var c = state.card; if (!c || c.ans || c.listening) return;
    var w = c.q[c.i];
    c.listening = true; render();
    recognizeOnce(function (res) {
      c.listening = false;
      if (res.err) { c.ans = { err: true, ok: false, heard: "" }; render(); return; }
      var ok = speechScore(res.heard, w.en) >= 0.8;
      c.ans = { heard: res.heard, ok: ok };
      if (ok) { state.learn.speakCardOk = (state.learn.speakCardOk || 0) + 1; checkAchievements(nowR()); }
      render();
    });
  }
  function cardsHTML() {
    var c = state.card; if (!c) return "";
    var exitAct = state.lv.c ? ' data-act="lhome" data-c="' + state.lv.c + '"' : ' data-act="lcourses"';
    if (c.i >= c.q.length) return '<div class="card"><h2>خلّصت مراجعة اليوم</h2><p class="muted" style="margin-block:6px 12px">عرفت <span class="num">' + c.known + "</span> من <span class=\"num\">" + c.q.length + '</span>. الكلمات اللي لم تعرفها ترجع لك غدًا.</p><button class="btn"' + exitAct + '>رجوع</button></div>';
    var w = c.q[c.i];
    var courseTag = c.global && w.c && COURSES[w.c] ? '<span class="chip" style="margin-inline-start:6px">' + esc(COURSES[w.c].title) + "</span>" : "";
    var ex = cardExType(w), revealed = ex === "flip" ? !!c.flip : !!c.ans;
    return '<button class="linkbtn"' + exitAct + '>← إنهاء</button><div class="card"><div class="crumb">كروت المفردات · ' + (c.i + 1) + " من " + c.q.length + " · " + (LVL_LBL[w.lvl || 1]) + courseTag + ' · <span class="muted">' + CARD_EX_LBL[ex] + "</span></div>" +
      cardExBody(w, ex, c) +
      (revealed ? '<div class="grade4">' +
        '<button class="btn grade-forgot" data-act="grade" data-r="forgot">نسيتها</button>' +
        '<button class="btn grade-hard" data-act="grade" data-r="hard">صعبة</button>' +
        '<button class="btn grade-good" data-act="grade" data-r="good">عرفتها</button>' +
        '<button class="btn grade-easy" data-act="grade" data-r="easy">سهلة جدًا</button>' +
        "</div>" : "") +
      (revealed && !state.learn.weak[w.id] ? '<button class="linkbtn" style="margin-block-start:8px" data-act="weak-add" data-id="' + esc(w.id) + '" data-kind="word" data-cid="' + (w.c || "") + '">' + ic("target") + ' ضيفها لنقاط ضعفي</button>' : "") + "</div>";
  }
  var WEAK_SRC_ICON = { class: "👋", forget: "🔁", exam: "📝", manual: "🎯" };
  function weakHTML(now) {
    var tab = state.weakTab || "all";
    var all = weakList("all");
    var tabs = ["all", "class", "forget", "exam"].map(function (t) {
      var n = t === "all" ? all.length : all.filter(function (w) { return w.source === t; }).length;
      return '<button class="chipbtn' + (tab === t ? " on" : "") + '" data-act="weak-tab" data-t="' + t + '">' + WEAK_SRC_LBL[t] + " (" + n + ")</button>";
    }).join("");
    var list = tab === "all" ? all : all.filter(function (w) { return w.source === tab; });
    var rows = list.length ? list.map(function (w) {
      var info = weakItemInfo(w);
      var title = info.kind === "word" ? (info.en + " — " + esc(info.ar)) : esc(info.q);
      var due = w.stepDue && w.stepDue > now.key;
      var stepTxt = "خطوة " + (w.step + 1) + "/3 · " + WEAK_STEP_LBL[Math.min(w.step, 2)];
      return '<div class="card" style="margin-block-end:10px"><div class="row between" style="align-items:flex-start;gap:10px">' +
        '<div><div style="font-weight:600">' + (WEAK_SRC_ICON[w.source] || "" + ic("target") + "") + " " + (info.kind === "word" ? esc(info.en) + " — " + esc(info.ar) : title) + "</div>" +
        '<small class="muted">' + stepTxt + (due ? (" · تتاح يوم " + w.stepDue) : "") + "</small></div>" +
        '<button class="btn sm' + (due ? " alt" : "") + '" data-act="weak-start" data-id="' + esc(w.id) + '"' + (due ? " disabled" : "") + ">" + (due ? "لسه" : "ابدأ") + "</button>" +
        "</div></div>";
    }).join("") : '<p class="muted" style="padding:10px 0">مفيش نقاط ضعف هنا دلوقتي. برافو! 👏</p>';
    return '<button class="linkbtn" data-act="lcourses">← الكورسات</button>' +
      '<div class="card"><h2 style="margin:0 0 4px;color:var(--weak)">' + ic("target") + ' نقاط ضعفي</h2>' +
      '<p class="muted" style="font-size:13px;margin:0 0 10px">كل كلمة أو سؤال بتتنسى يتجمّع هنا، وله أولوية على أي مراجعة تانية — 3 خطوات في 3 أيام مختلفة وبيرجع يثبت.</p>' +
      '<div class="row wrapr">' + tabs + "</div></div>" + rows;
  }
  function weakDrillHTML() {
    var d = state.wd; if (!d) return weakHTML(nowR());
    var w = state.learn.weak[d.id];
    if (!w) return '<button class="linkbtn" data-act="weak-open">← رجوع</button><div class="card"><h2>تمام</h2><p class="muted">اتشالت من نقاط الضعف.</p></div>';
    var info = weakItemInfo(w);
    var back = '<button class="linkbtn" data-act="weak-open">← رجوع لنقاط ضعفي</button>';
    var head = '<div class="crumb"><span>' + WEAK_STEP_LBL[Math.min(w.step, 2)] + "</span><span class=\"num\">خطوة " + (w.step + 1) + " / 3</span></div>";
    if (d.done != null) {
      return back + '<div class="card">' + head +
        '<div class="fb ' + (d.done ? "ok" : "bad") + '">' + (d.done ? "✓ صحيح!" : "✕ مش كده — الصح: <span class=\"en\">" + esc(d.correctTxt || "") + "</span>" + spkBtn(d.correctTxt || "")) + "</div>" +
        (d.done && w.step <= 0 ? '<p class="muted" style="margin-block-start:6px">تيجي تكمل الخطوة الجاية بكرة.</p>' : (!state.learn.weak[d.id] ? '<p class="muted" style="margin-block-start:6px">🎉 اتثبتت! رجعت للمراجعة العادية.</p>' : "")) +
        '<button class="btn" style="margin-block-start:10px" data-act="weak-open">تمام</button></div>';
    }
    var body;
    if (w.step === 0) {
      var opts = weakMcqOptions(w, info);
      if (opts) {
        var qText = info.kind === "word" ? ("ايه معنى: " + info.en) : info.q;
        body = (info.kind === "word" ? '<div class="qtext-row"><p class="qtext" style="margin:0">' + esc(qText) + "</p>" + spkBtn(info.en) + "</div>" : '<p class="qtext">' + esc(qText) + "</p>") +
          '<div class="opts">' + opts.map(function (o) { return '<button class="opt" data-act="weak-pick" data-v="' + esc(o) + '">' + esc(o) + "</button>"; }).join("") + "</div>";
      } else body = weakTypedBody(w, info);
    } else body = weakTypedBody(w, info);
    return back + '<div class="card">' + head + body + "</div>";
  }
  function weakTypedBody(w, info) {
    var prompt;
    if (info.kind === "word") {
      if (w.step <= 1) prompt = esc("اكتب الكلمة الإنجليزية لمعنى: " + info.ar);
      else prompt = info.ex ? esc(info.ex).replace(new RegExp(info.en.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), "_____") : esc("اكتب: " + info.en);
    } else prompt = esc(info.q);
    return '<p class="qtext">' + prompt + '</p>' +
      '<div class="opts"><input class="inp" id="weakAns" dir="ltr" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="اكتب الإجابة">' +
      '<button class="btn" data-act="weak-submit">تحقق</button></div>';
  }


