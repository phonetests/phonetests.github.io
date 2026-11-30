/* Phone Test — runner + 21 real browser tests.
   Every test uses a real browser API. Where an API is missing or
   permission is denied, the test is recorded as skipped with the
   reason shown — results are never invented. */
(function () {
  "use strict";

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  /* ---------- shared audio ---------- */
  var actx = null;
  var stopAudio = null;
  function audioCtx() {
    if (!actx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      actx = new AC();
    }
    if (actx.state === "suspended") actx.resume();
    return actx;
  }
  function stopAnyAudio() {
    if (stopAudio) { try { stopAudio(); } catch (e) {} stopAudio = null; }
  }
  function playTone(freq, dur, pan, type) {
    var ac = audioCtx();
    if (!ac) return false;
    var osc = ac.createOscillator(), g = ac.createGain();
    osc.type = type || "sine";
    osc.frequency.value = freq;
    var t = ac.currentTime;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.5, t + 0.05);
    g.gain.setValueAtTime(0.5, t + Math.max(0.05, dur - 0.1));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    var out = g;
    if (pan != null && typeof ac.createStereoPanner === "function") {
      var p = ac.createStereoPanner(); p.pan.value = pan;
      g.connect(p); out = p;
    }
    out.connect(ac.destination);
    osc.start(); osc.stop(t + dur);
    stopAudio = function () { try { osc.stop(); } catch (e) {} };
    return true;
  }
  function playSweep(f0, f1, dur) {
    var ac = audioCtx();
    if (!ac) return false;
    var osc = ac.createOscillator(), g = ac.createGain();
    var t = ac.currentTime;
    osc.type = "sine";
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.linearRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.4, t + 0.1);
    g.gain.setValueAtTime(0.4, t + dur - 0.1);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g); g.connect(ac.destination);
    osc.start(); osc.stop(t + dur);
    stopAudio = function () { try { osc.stop(); } catch (e) {} };
    return true;
  }
  function playPhase(outOfPhase) {
    var ac = audioCtx();
    if (!ac) return false;
    var len = ac.sampleRate;
    var buf = ac.createBuffer(2, len, ac.sampleRate);
    var L = buf.getChannelData(0), R = buf.getChannelData(1);
    for (var i = 0; i < len; i++) {
      var s = Math.sin(2 * Math.PI * 440 * i / ac.sampleRate) * 0.4;
      L[i] = s; R[i] = outOfPhase ? -s : s;
    }
    var src = ac.createBufferSource();
    src.buffer = buf; src.connect(ac.destination); src.start();
    stopAudio = function () { try { src.stop(); } catch (e) {} };
    return true;
  }

  /* ---------- test registry ---------- */
  var BASE_ORDER = ["compass", "level", "screen-test", "white-screen",
    "dead-pixels", "refresh-rate", "touch-screen", "microphone",
    "speakers", "headphones", "camera", "sensors", "gps", "vibration",
    "battery", "stress-test", "nfc", "device-info"];
  var TESTS = {};
  function def(id, name, run) { TESTS[id] = { name: name, run: run }; }
  var GROUPS = {
    "used-phone-check": { name: "Used phone check", tests: BASE_ORDER.slice() },
    "iphone-test": { name: "iPhone test", tests: ["screen-test", "white-screen",
      "dead-pixels", "refresh-rate", "touch-screen", "microphone", "speakers",
      "headphones", "camera", "gps", "vibration", "stress-test", "device-info"] },
    "android-test": { name: "Android test", tests: BASE_ORDER.slice() }
  };
  var DISPLAY_NAME = {};
  BASE_ORDER.forEach(function (id) { DISPLAY_NAME[id] = ""; });
  Object.keys(GROUPS).forEach(function (id) { DISPLAY_NAME[id] = GROUPS[id].name; });

  /* ---------- runner ---------- */
  var runner = $("ptRunner"), stage = $("ptStage");
  var progressChip = $("ptProgress"), runnerName = $("ptRunnerName");
  var bottombar = $("ptBottombar");
  var btnPrev = $("ptPrevBtn"), btnProblem = $("ptProblemBtn"),
      btnGood = $("ptGoodBtn"), btnSkip = $("ptSkipBtn"), btnNext = $("ptNextBtn");
  var resultsBox = $("ptResults");

  var queue = [], qi = 0, results = {}, details = {}, currentCleanup = null;
  var lastItems = null, lastName = "", currentStep = null;

  function stepName(step) {
    if (step.kind === "group-summary") return GROUPS[step.id].name + " — report";
    return TESTS[step.id].name;
  }
  function buildQueue(items) {
    var q = [], seen = {};
    items.forEach(function (id) {
      if (GROUPS[id]) {
        GROUPS[id].tests.forEach(function (tid) {
          if (!seen[tid]) { seen[tid] = 1; q.push({ kind: "test", id: tid }); }
        });
        q.push({ kind: "group-summary", id: id });
      } else if (TESTS[id] && !seen[id]) {
        seen[id] = 1; q.push({ kind: "test", id: id });
      }
    });
    return q;
  }
  function setBarMode(mode) {
    // 'verdict': all buttons. 'continue': only Previous + Next.
    var verdict = mode === "verdict";
    btnProblem.style.display = verdict ? "" : "none";
    btnGood.style.display = verdict ? "" : "none";
    btnSkip.style.display = verdict ? "" : "none";
    btnNext.textContent = verdict ? "Next →" : "Continue →";
  }
  function recordVerdict(id, verdict, detail) {
    results[id] = { verdict: verdict, detail: detail || "" };
    if (detail) details[id] = detail;
  }
  function setDetail(id, detail) { details[id] = detail; }
  function cleanupCurrent() {
    if (currentCleanup) { try { currentCleanup(); } catch (e) {} currentCleanup = null; }
    stopAnyAudio();
    runner.classList.remove("pt-hide-bars");
  }
  function requestFull() {
    try {
      if (runner.requestFullscreen) {
        var p = runner.requestFullscreen();
        if (p && p.catch) p.catch(function () {});
      }
    } catch (e) { /* fixed overlay is the fallback — already fullscreen by CSS */ }
  }
  function exitFull() {
    try {
      if (document.exitFullscreen) {
        var p = document.exitFullscreen();
        if (p && p.catch) p.catch(function () {});
      }
    } catch (e) {}
  }
  function startRun(items, name) {
    queue = buildQueue(items);
    if (!queue.length) return;
    lastItems = items.slice(); lastName = name;
    qi = 0; results = {}; details = {};
    resultsBox.classList.add("hidden");
    resultsBox.setAttribute("aria-hidden", "true");
    runner.classList.remove("hidden");
    runner.setAttribute("aria-hidden", "false");
    requestFull();
    renderStep();
  }
  function makeCtx(step) {
    return {
      id: step.id,
      autoSkip: function (reason, extraHtml) {
        if (queue[qi] !== step) return;
        recordVerdict(step.id, "skip", reason);
        stage.innerHTML =
          '<h3>' + esc(stepName(step)) + '</h3>' +
          (extraHtml || "") +
          '<div class="pt-note-box"><h4>Skipped</h4><p>' + esc(reason) + '</p></div>' +
          '<p class="pt-hint">Nothing was guessed — this check simply cannot run here.</p>';
        setBarMode("continue");
      },
      setBars: function (mode) { setBarMode(mode); }
    };
  }
  function renderStep() {
    cleanupCurrent();
    var step = queue[qi];
    currentStep = step;
    if (!step) { finishRun(); return; }
    progressChip.textContent = "Test " + (qi + 1) + " of " + queue.length;
    runnerName.textContent = stepName(step);
    setBarMode("verdict");
    stage.innerHTML = "";
    stage.scrollTop = 0;
    try {
      if (step.kind === "group-summary") {
        currentCleanup = renderGroupSummary(step);
      } else {
        currentCleanup = TESTS[step.id].run(stage, makeCtx(step)) || null;
      }
    } catch (e) {
      recordVerdict(step.id, "skip", "This test could not start in this browser.");
      stage.innerHTML = '<h3>' + esc(stepName(step)) + '</h3>' +
        '<div class="pt-note-box"><h4>Skipped</h4><p>This test could not start in this browser.</p></div>';
      setBarMode("continue");
      currentCleanup = null;
    }
  }
  function advance(dir) {
    qi += dir;
    if (qi < 0) qi = 0;
    if (qi >= queue.length) { finishRun(); return; }
    renderStep();
  }
  function verdictAndAdvance(verdict) {
    var step = queue[qi];
    if (!step) return;
    if (step.kind === "test" && !results[step.id]) {
      recordVerdict(step.id, verdict, "");
    }
    advance(1);
  }
  function renderGroupSummary(step) {
    var g = GROUPS[step.id];
    var counts = { good: 0, problem: 0, skip: 0, none: 0 };
    var rows = "";
    g.tests.forEach(function (tid) {
      var r = results[tid];
      var v = r ? r.verdict : "none";
      counts[v]++;
      var badge = v === "good" ? "good" : v === "problem" ? "bad" : v === "skip" ? "skip" : "none";
      var label = v === "good" ? "Good" : v === "problem" ? "Problem" : v === "skip" ? "Skipped" : "Not checked";
      rows += '<div class="pt-result-row"><span class="badge ' + badge + '">' + label + '</span>' +
        '<div><div class="rname">' + esc(TESTS[tid].name) + '</div>' +
        (details[tid] ? '<div class="rdetail">' + esc(details[tid]) + '</div>' : "") + '</div></div>';
    });
    var verdict = counts.problem > 0 ? "problem" : counts.good > 0 ? "good" : "skip";
    recordVerdict(step.id, verdict,
      counts.good + " good, " + counts.problem + " problems, " +
      counts.skip + " skipped, " + counts.none + " not checked");
    stage.innerHTML =
      '<h3>' + esc(g.name) + ' — report</h3>' +
      '<p>Every check in this pass, with the result it gave on this phone.</p>' +
      '<div class="pt-summary">' +
      '<span class="pt-sum-chip good">' + counts.good + ' good</span>' +
      '<span class="pt-sum-chip bad">' + counts.problem + ' problems</span>' +
      '<span class="pt-sum-chip skip">' + counts.skip + ' skipped</span>' +
      '<span class="pt-sum-chip">' + counts.none + ' not checked</span></div>' +
      '<div style="width:min(92vw,560px);text-align:left">' + rows + '</div>';
    setBarMode("continue");
    return null;
  }
  function finishRun() {
    cleanupCurrent();
    exitFull();
    runner.classList.add("hidden");
    runner.setAttribute("aria-hidden", "true");
    showResults();
  }
  function showResults() {
    var counts = { good: 0, problem: 0, skip: 0, none: 0 };
    var rows = "";
    queue.forEach(function (step) {
      var r = results[step.id];
      var v = r ? r.verdict : "none";
      counts[v]++;
      var badge = v === "good" ? "good" : v === "problem" ? "bad" : v === "skip" ? "skip" : "none";
      var label = v === "good" ? "Good" : v === "problem" ? "Problem" : v === "skip" ? "Skipped" : "Not checked";
      rows += '<div class="pt-result-row"><span class="badge ' + badge + '">' + label + '</span>' +
        '<div><div class="rname">' + esc(stepName(step)) + '</div>' +
        (details[step.id] ? '<div class="rdetail">' + esc(details[step.id]) + '</div>' : "") + '</div></div>';
    });
    var title = $("ptResultsTitle"), sub = $("ptResultsSub");
    if (lastName === "Used phone check" || lastName === "iPhone test" || lastName === "Android test") {
      title.textContent = lastName + " — report";
      sub.textContent = "A full report of every check in this pass. Keep it in mind before buying, selling or repairing this phone.";
    } else {
      title.textContent = "Your results";
      sub.textContent = "Here is how your phone performed across the tests you ran.";
    }
    $("ptSummary").innerHTML =
      '<span class="pt-sum-chip good">' + counts.good + ' good</span>' +
      '<span class="pt-sum-chip bad">' + counts.problem + ' problems</span>' +
      '<span class="pt-sum-chip skip">' + counts.skip + ' skipped</span>' +
      '<span class="pt-sum-chip">' + counts.none + ' not checked</span>';
    $("ptResultsList").innerHTML = rows;
    var failed = failedIds();
    $("ptFailedBtn").disabled = failed.length === 0;
    $("ptFailedBtn").style.opacity = failed.length === 0 ? "0.45" : "";
    resultsBox.classList.remove("hidden");
    resultsBox.setAttribute("aria-hidden", "false");
    resultsBox.scrollTop = 0;
  }
  function failedIds() {
    var out = [], seen = {};
    queue.forEach(function (step) {
      var r = results[step.id];
      if (!r || r.verdict !== "problem") return;
      if (step.kind === "test") {
        if (!seen[step.id]) { seen[step.id] = 1; out.push(step.id); }
      } else {
        GROUPS[step.id].tests.forEach(function (tid) {
          var tr = results[tid];
          if (tr && tr.verdict === "problem" && !seen[tid]) { seen[tid] = 1; out.push(tid); }
        });
      }
    });
    return out;
  }
  function exitRun() {
    cleanupCurrent();
    exitFull();
    runner.classList.add("hidden");
    runner.setAttribute("aria-hidden", "true");
    $("ptExitModal").classList.add("hidden");
  }

  /* ---------- wiring: runner controls ---------- */
  btnGood.addEventListener("click", function () { verdictAndAdvance("good"); });
  btnProblem.addEventListener("click", function () { verdictAndAdvance("problem"); });
  btnSkip.addEventListener("click", function () { verdictAndAdvance("skip"); });
  btnNext.addEventListener("click", function () { advance(1); });
  btnPrev.addEventListener("click", function () { advance(-1); });
  $("ptExitBtn").addEventListener("click", function () {
    $("ptExitModal").classList.remove("hidden");
  });
  $("ptExitCancelBtn").addEventListener("click", function () {
    $("ptExitModal").classList.add("hidden");
  });
  $("ptExitConfirmBtn").addEventListener("click", exitRun);
  $("ptShowBars").addEventListener("click", function () {
    runner.classList.remove("pt-hide-bars");
  });
  $("ptAgainBtn").addEventListener("click", function () {
    if (lastItems) startRun(lastItems, lastName);
  });
  $("ptFailedBtn").addEventListener("click", function () {
    var f = failedIds();
    if (f.length) startRun(f, "Failed tests");
  });
  $("ptCloseBtn").addEventListener("click", function () {
    resultsBox.classList.add("hidden");
    resultsBox.setAttribute("aria-hidden", "true");
  });

  /* ---------- wiring: homepage ---------- */
  $("ptStartBtn").addEventListener("click", function () {
    startRun(BASE_ORDER.concat(["used-phone-check", "iphone-test", "android-test"]), "Phone Test");
  });
  var grid = document.querySelector(".pt-grid");
  if (grid) {
    grid.addEventListener("click", function (e) {
      var b = e.target.closest ? e.target.closest("[data-test],[data-group]") : null;
      if (!b) return;
      if (b.hasAttribute("data-group")) {
        var g = b.getAttribute("data-group");
        startRun([g], GROUPS[g].name);
      } else {
        var t = b.getAttribute("data-test");
        startRun([t], TESTS[t].name);
      }
    });
  }

  /* Badges for checks this browser definitely cannot run. */
  function addBadge(testId, text) {
    var card = document.querySelector('[data-test="' + testId + '"]');
    if (!card || card.querySelector(".pt-badge")) return;
    var s = document.createElement("span");
    s.className = "pt-badge";
    s.textContent = text;
    card.appendChild(s);
  }
  if (!("NDEFReader" in window)) addBadge("nfc", "Not in this browser");
  if (!("vibrate" in navigator)) addBadge("vibration", "Not on this device");
  if (!("getBattery" in navigator)) addBadge("battery", "No live reading here");

  /* ---------- shared slide helper (screen / white screen / dead pixels) ---------- */
  function colorSlides(stageEl, slides, opts) {
    opts = opts || {};
    var i = 0;
    function show() {
      var s = slides[i];
      stageEl.innerHTML = "";
      var wrap = document.createElement("div");
      wrap.className = "pt-slide";
      wrap.style.background = s.bg;
      var label = document.createElement("div");
      label.className = "pt-slide-label";
      label.textContent = s.label;
      wrap.appendChild(label);
      var hide = document.createElement("button");
      hide.type = "button"; hide.className = "pt-slide-hide";
      hide.textContent = "Hide controls";
      hide.addEventListener("click", function (e) {
        e.stopPropagation();
        runner.classList.add("pt-hide-bars");
      });
      wrap.appendChild(hide);
      if (opts.swatches) {
        var sw = document.createElement("div");
        sw.className = "pt-swatches";
        slides.forEach(function (sl, idx) {
          var b = document.createElement("button");
          b.type = "button";
          b.className = "pt-sw" + (idx === i ? " active" : "");
          b.style.background = sl.bg;
          b.setAttribute("aria-label", sl.label);
          b.addEventListener("click", function (e) { e.stopPropagation(); i = idx; show(); });
          sw.appendChild(b);
        });
        if (opts.custom) {
          var ci = document.createElement("input");
          ci.type = "color"; ci.className = "pt-sw"; ci.value = "#ffffff";
          ci.setAttribute("aria-label", "Pick a custom colour");
          ci.addEventListener("input", function () {
            wrap.style.background = ci.value;
            label.textContent = "Custom colour " + ci.value + " — tap to keep looking";
          });
          ci.addEventListener("click", function (e) { e.stopPropagation(); });
          sw.appendChild(ci);
        }
        wrap.appendChild(sw);
      }
      var next = document.createElement("button");
      next.type = "button"; next.className = "pt-slide-next";
      next.textContent = i < slides.length - 1 ? "Next colour →" : "Done — mark your verdict below";
      next.addEventListener("click", function (e) {
        e.stopPropagation();
        if (i < slides.length - 1) { i++; show(); }
      });
      wrap.appendChild(next);
      wrap.addEventListener("click", function () {
        if (i < slides.length - 1) { i++; show(); }
      });
      stageEl.appendChild(wrap);
    }
    show();
    return function () {};
  }
  var COLOR_SET = [
    { bg: "#ffffff", label: "White — look for dark spots, tint or uneven brightness" },
    { bg: "#000000", label: "Black — in a dim room, look for light leaking in from the edges" },
    { bg: "#ff0000", label: "Red — look for pixels that stay dark or stuck" },
    { bg: "#00ff00", label: "Green — the colour your eye notices most" },
    { bg: "#0000ff", label: "Blue — look for pixels that stay dark or stuck" },
    { bg: "#808080", label: "Gray — tint, blotches and uneven patches show up best here" }
  ];

  /* ---------- motion-sensor permission helper (compass / level / sensors) ----------
     Only checks the API exists. The permission prompt itself is always
     triggered by the test's own "Allow … access" button, so the user
     gets exactly one prompt, from a tap. */
  function motionReady(kind, onReady, onFail) {
    var Evt = kind === "motion" ? window.DeviceMotionEvent : window.DeviceOrientationEvent;
    if (!Evt) { onFail("This sensor is not available in this browser."); return; }
    onReady();
  }

  /* ---------- the 18 base tests ---------- */
  def("compass", "Compass", function (stageEl, ctx) {
    stageEl.innerHTML =
      '<h3>Compass</h3><p>Hold the phone flat and turn around slowly. The heading below is read live from your compass.</p>' +
      '<div class="pt-dial"><div class="pt-dial-needle" id="ptNeedle">N</div></div>' +
      '<div class="pt-big" id="ptHeading">—°</div>' +
      '<p class="pt-hint" id="ptCompassHint">Waiting for compass data…</p>' +
      '<button type="button" class="pt-btn" id="ptCompassAllow" style="display:none">Allow compass access</button>';
    var started = false, gotData = false, timer = null;
    function handler(e) {
      if (e.alpha == null) return;
      gotData = true;
      var h = Math.round(e.alpha);
      var hd = $("ptHeading"); if (hd) hd.textContent = h + "°";
      var nd = $("ptNeedle"); if (nd) nd.style.transform = "rotate(" + e.alpha + "deg)";
      var hint = $("ptCompassHint");
      if (hint) hint.textContent = "Heading " + h + "° — turn the phone and watch it follow.";
    }
    function start() {
      window.addEventListener("deviceorientation", handler);
      started = true;
      timer = setTimeout(function () {
        if (!gotData) ctx.autoSkip("No compass data arrived from this device.");
      }, 4000);
    }
    motionReady("orientation", function () {
      var btn = $("ptCompassAllow");
      if (typeof DeviceOrientationEvent.requestPermission === "function") {
        btn.style.display = "inline-block";
        btn.addEventListener("click", function () {
          DeviceOrientationEvent.requestPermission().then(function (s) {
            if (s === "granted") { btn.style.display = "none"; start(); }
            else ctx.autoSkip("Compass permission was denied.");
          }).catch(function () { ctx.autoSkip("Compass permission could not be requested."); });
        });
      } else {
        start();
      }
    }, function (reason) { ctx.autoSkip(reason); });
    return function () {
      if (started) window.removeEventListener("deviceorientation", handler);
      if (timer) clearTimeout(timer);
    };
  });

  def("level", "Level", function (stageEl, ctx) {
    stageEl.innerHTML =
      '<h3>Level</h3><p>Put the phone on a flat surface. The bubble follows how you tilt it.</p>' +
      '<div class="pt-level"><div class="pt-level-ring"></div><div class="pt-level-dot" id="ptBubble"></div></div>' +
      '<div class="pt-big" id="ptTilt" style="font-size:40px">—°</div>' +
      '<p class="pt-hint" id="ptLevelHint">Waiting for tilt data…</p>' +
      '<button type="button" class="pt-btn" id="ptLevelAllow" style="display:none">Allow motion access</button>';
    var started = false, gotData = false, timer = null;
    function handler(e) {
      if (e.beta == null || e.gamma == null) return;
      gotData = true;
      var tilt = Math.round(Math.sqrt(e.beta * e.beta + e.gamma * e.gamma));
      var t = $("ptTilt"); if (t) t.textContent = tilt + "° tilt";
      var dot = $("ptBubble");
      if (dot) {
        var x = Math.max(-1, Math.min(1, e.gamma / 45)) * 85;
        var y = Math.max(-1, Math.min(1, e.beta / 45)) * 85;
        dot.style.transform = "translate(calc(-50% + " + x + "px), calc(-50% + " + y + "px))";
      }
      var hint = $("ptLevelHint");
      if (hint) hint.textContent = tilt < 2 ? "Level — the bubble is centred." : "Tilted " + tilt + "° — flatten the phone to centre the bubble.";
    }
    function start() {
      window.addEventListener("deviceorientation", handler);
      started = true;
      timer = setTimeout(function () {
        if (!gotData) ctx.autoSkip("No tilt data arrived from this device.");
      }, 4000);
    }
    motionReady("orientation", function () {
      var btn = $("ptLevelAllow");
      if (typeof DeviceOrientationEvent.requestPermission === "function") {
        btn.style.display = "inline-block";
        btn.addEventListener("click", function () {
          DeviceOrientationEvent.requestPermission().then(function (s) {
            if (s === "granted") { btn.style.display = "none"; start(); }
            else ctx.autoSkip("Motion permission was denied.");
          }).catch(function () { ctx.autoSkip("Motion permission could not be requested."); });
        });
      } else {
        start();
      }
    }, function (reason) { ctx.autoSkip(reason); });
    return function () {
      if (started) window.removeEventListener("deviceorientation", handler);
      if (timer) clearTimeout(timer);
    };
  });

  def("screen-test", "Screen test", function (stageEl, ctx) {
    var slides = COLOR_SET.concat([
      { bg: "linear-gradient(90deg,#000000,#ffffff)", label: "Black-to-white gradient — look for visible steps or bands" },
      { bg: "linear-gradient(90deg,#ff0000,#ffff00,#00ff00,#00ffff,#0000ff,#ff00ff)", label: "Colour gradient — look for banding or sudden shifts" },
      { bg: "#ffffff", label: "Uniformity — compare the corners with the centre of the screen" }
    ]);
    var host = document.createElement("div");
    host.style.cssText = "position:absolute;inset:0";
    stageEl.appendChild(host);
    return colorSlides(host, slides, { swatches: false });
  });

  def("white-screen", "White screen", function (stageEl, ctx) {
    var host = document.createElement("div");
    host.style.cssText = "position:absolute;inset:0";
    stageEl.appendChild(host);
    return colorSlides(host, COLOR_SET, { swatches: true, custom: true });
  });

  def("dead-pixels", "Dead pixels", function (stageEl, ctx) {
    var host = document.createElement("div");
    host.style.cssText = "position:absolute;inset:0";
    stageEl.appendChild(host);
    return colorSlides(host, COLOR_SET, { swatches: true });
  });

  def("refresh-rate", "Refresh rate", function (stageEl, ctx) {
    stageEl.innerHTML =
      '<h3>Refresh rate</h3><p>Watching how many frames your display draws each second. Keep this page in the foreground for an accurate reading.</p>' +
      '<div class="pt-big" id="ptFps">— Hz</div>' +
      '<p class="pt-hint" id="ptFpsHint">Measuring…</p>';
    var frames = 0, startT = performance.now(), rafId = 0, done = false;
    function tick(t) {
      frames++;
      var el = $("ptFps");
      if (el) el.textContent = Math.round(frames / ((t - startT) / 1000)) + " Hz";
      if (t - startT < 2500) {
        rafId = requestAnimationFrame(tick);
      } else {
        done = true;
        var fps = frames / ((t - startT) / 1000);
        var rounded = Math.round(fps);
        var verdict = fps >= 110 ? "about 120 Hz" : fps >= 80 ? "about 90 Hz" : fps >= 55 ? "about 60 Hz" : "about " + rounded + " Hz";
        if (el) el.textContent = rounded + " Hz";
        var hint = $("ptFpsHint");
        if (hint) hint.textContent = "Measured " + fps.toFixed(1) + " frames per second — your display runs at " + verdict + ". This is a browser measurement, not a hardware spec.";
        setDetail("refresh-rate", "Measured ~" + fps.toFixed(1) + " fps (" + verdict + ")");
      }
    }
    rafId = requestAnimationFrame(tick);
    return function () {
      cancelAnimationFrame(rafId);
      if (!done) return;
    };
  });

  def("touch-screen", "Touch screen", function (stageEl, ctx) {
    stageEl.innerHTML =
      '<h3>Touch screen</h3><p>Drag your finger over every square. Covered squares turn green — any square left dark after a full pass may be a dead touch zone.</p>' +
      '<div class="pt-touch-grid" id="ptTouchGrid"></div>' +
      '<p class="pt-hint" id="ptTouchCount">Covered: 0 of 40 &nbsp;·&nbsp; Fingers now: 0</p>' +
      '<button type="button" class="pt-btn small ghost" id="ptTouchReset">Reset grid</button>';
    var grid = $("ptTouchGrid");
    var covered = 0, pointers = {};
    function update() {
      var c = $("ptTouchCount");
      if (c) c.textContent = "Covered: " + covered + " of 40 · Fingers now: " + Object.keys(pointers).length;
    }
    function markFromEvent(e) {
      var t = document.elementFromPoint(e.clientX, e.clientY);
      if (t && t.classList && t.classList.contains("pt-touch-cell") && !t.classList.contains("hit")) {
        t.classList.add("hit");
        covered++;
        update();
      }
    }
    for (var i = 0; i < 40; i++) {
      var cell = document.createElement("div");
      cell.className = "pt-touch-cell";
      grid.appendChild(cell);
    }
    function onDown(e) {
      e.preventDefault();
      pointers[e.pointerId] = 1;
      markFromEvent(e);
      update();
    }
    function onMove(e) {
      if (pointers[e.pointerId]) markFromEvent(e);
    }
    function onUp(e) { delete pointers[e.pointerId]; update(); }
    grid.addEventListener("pointerdown", onDown);
    grid.addEventListener("pointermove", onMove);
    grid.addEventListener("pointerup", onUp);
    grid.addEventListener("pointercancel", onUp);
    $("ptTouchReset").addEventListener("click", function () {
      grid.querySelectorAll(".pt-touch-cell").forEach(function (c) { c.classList.remove("hit"); });
      covered = 0; update();
    });
    return function () {
      grid.removeEventListener("pointerdown", onDown);
      grid.removeEventListener("pointermove", onMove);
      grid.removeEventListener("pointerup", onUp);
      grid.removeEventListener("pointercancel", onUp);
    };
  });

  def("microphone", "Microphone", function (stageEl, ctx) {
    stageEl.innerHTML =
      '<h3>Microphone</h3><p>Check the input level, then record a short clip and play it back to hear how it sounds.</p>' +
      '<button type="button" class="pt-btn" id="ptMicAllow">Allow microphone access</button>' +
      '<div id="ptMicLive" style="display:none;width:100%">' +
      '<div class="pt-meter"><div class="pt-meter-fill" id="ptMicFill"></div></div>' +
      '<p class="pt-hint" id="ptMicLevel">Level: 0%</p>' +
      '<button type="button" class="pt-btn" id="ptMicRec">● Start recording</button>' +
      '<button type="button" class="pt-btn ghost" id="ptMicStop" style="display:none">■ Stop recording</button>' +
      '<div id="ptMicPlay" style="margin-top:10px"></div></div>';
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      ctx.autoSkip("Microphone access is not available in this browser.");
      return null;
    }
    var stream = null, actx2 = null, analyser = null, rafId = 0;
    var rec = null, chunks = [], recUrl = null, recTimer = null;
    function meterLoop() {
      if (!analyser) return;
      var data = new Uint8Array(analyser.fftSize);
      analyser.getByteTimeDomainData(data);
      var sum = 0;
      for (var i = 0; i < data.length; i++) { var v = (data[i] - 128) / 128; sum += v * v; }
      var rms = Math.sqrt(sum / data.length);
      var pct = Math.min(100, Math.round(rms * 320));
      var fill = $("ptMicFill"), lv = $("ptMicLevel");
      if (fill) fill.style.width = pct + "%";
      if (lv) lv.textContent = "Level: " + pct + "% — speak now, the bar should move.";
      rafId = requestAnimationFrame(meterLoop);
    }
    $("ptMicAllow").addEventListener("click", function () {
      navigator.mediaDevices.getUserMedia({ audio: true }).then(function (s) {
        stream = s;
        $("ptMicAllow").style.display = "none";
        $("ptMicLive").style.display = "block";
        var AC = window.AudioContext || window.webkitAudioContext;
        actx2 = new AC();
        var src = actx2.createMediaStreamSource(stream);
        analyser = actx2.createAnalyser();
        analyser.fftSize = 512;
        src.connect(analyser);
        meterLoop();
      }).catch(function (err) {
        ctx.autoSkip(err && err.name === "NotAllowedError" ? "Microphone permission was denied." : "No microphone could be opened on this device.");
      });
    });
    $("ptMicRec").addEventListener("click", function () {
      if (!stream || typeof MediaRecorder === "undefined") {
        ctx.autoSkip("Recording is not supported in this browser.");
        return;
      }
      chunks = [];
      try {
        rec = new MediaRecorder(stream);
      } catch (e) {
        ctx.autoSkip("Recording could not start in this browser.");
        return;
      }
      rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
      rec.onstop = function () {
        var blob = new Blob(chunks, { type: rec.mimeType || "audio/webm" });
        if (recUrl) URL.revokeObjectURL(recUrl);
        recUrl = URL.createObjectURL(blob);
        var box = $("ptMicPlay");
        if (box) {
          box.innerHTML = "<p class=\"pt-hint\">Your recording — press play to hear it:</p>";
          var a = document.createElement("audio");
          a.controls = true; a.src = recUrl;
          box.appendChild(a);
        }
        var rs = $("ptMicRec"), sp = $("ptMicStop");
        if (rs) rs.style.display = "";
        if (sp) sp.style.display = "none";
      };
      rec.start();
      $("ptMicRec").style.display = "none";
      $("ptMicStop").style.display = "";
      recTimer = setTimeout(function () { if (rec && rec.state === "recording") rec.stop(); }, 10000);
    });
    $("ptMicStop").addEventListener("click", function () {
      if (recTimer) clearTimeout(recTimer);
      if (rec && rec.state === "recording") rec.stop();
    });
    return function () {
      cancelAnimationFrame(rafId);
      if (recTimer) clearTimeout(recTimer);
      if (rec && rec.state === "recording") { try { rec.stop(); } catch (e) {} }
      if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
      if (actx2) { try { actx2.close(); } catch (e) {} }
      if (recUrl) URL.revokeObjectURL(recUrl);
    };
  });

  def("speakers", "Speakers", function (stageEl, ctx) {
    stageEl.innerHTML =
      '<h3>Speakers</h3><p>Play a tone in each speaker and listen. If you hear nothing, check the volume and silent mode first.</p>' +
      '<div><button type="button" class="pt-btn" data-tone="left">Left speaker</button>' +
      '<button type="button" class="pt-btn" data-tone="right">Right speaker</button>' +
      '<button type="button" class="pt-btn" data-tone="both">Both speakers</button></div>' +
      '<div><button type="button" class="pt-btn ghost" data-tone="sweep">Frequency sweep (100–8000 Hz)</button>' +
      '<button type="button" class="pt-btn ghost" data-tone="rattle">Low rattle test (55 Hz)</button></div>' +
      '<p class="pt-hint" id="ptSpkHint">Tap a button to play its sound.</p>';
    if (!window.AudioContext && !window.webkitAudioContext) {
      ctx.autoSkip("Web Audio is not available in this browser.");
      return null;
    }
    function hint(t) { var h = $("ptSpkHint"); if (h) h.textContent = t; }
    stageEl.addEventListener("click", function (e) {
      var b = e.target.closest ? e.target.closest("[data-tone]") : null;
      if (!b) return;
      var k = b.getAttribute("data-tone");
      stopAnyAudio();
      if (k === "left") { playTone(440, 1.5, -1); hint("Playing in the LEFT speaker only — you should hear it on the left."); }
      else if (k === "right") { playTone(440, 1.5, 1); hint("Playing in the RIGHT speaker only — you should hear it on the right."); }
      else if (k === "both") { playTone(440, 1.5, 0); hint("Playing in BOTH speakers — the sound should feel centred."); }
      else if (k === "sweep") { playSweep(100, 8000, 3); hint("Sweeping from 100 Hz to 8000 Hz — listen for gaps, buzzing or drop-outs."); }
      else if (k === "rattle") { playTone(55, 2, 0); hint("Low 55 Hz tone — listen for rattling or buzzing from the speaker."); }
    });
    return function () { stopAnyAudio(); };
  });

  def("headphones", "Headphones", function (stageEl, ctx) {
    stageEl.innerHTML =
      '<h3>Headphones</h3><p>Plug your headphones in, then check each ear and the channel phase.</p>' +
      '<div><button type="button" class="pt-btn" data-hp="left">Left ear</button>' +
      '<button type="button" class="pt-btn" data-hp="right">Right ear</button></div>' +
      '<div><button type="button" class="pt-btn ghost" data-hp="phase-in">Phase test — in phase</button>' +
      '<button type="button" class="pt-btn ghost" data-hp="phase-out">Phase test — out of phase</button></div>' +
      '<p class="pt-hint" id="ptHpHint">Tap a button to play its sound.</p>';
    if (!window.AudioContext && !window.webkitAudioContext) {
      ctx.autoSkip("Web Audio is not available in this browser.");
      return null;
    }
    function hint(t) { var h = $("ptHpHint"); if (h) h.textContent = t; }
    stageEl.addEventListener("click", function (e) {
      var b = e.target.closest ? e.target.closest("[data-hp]") : null;
      if (!b) return;
      var k = b.getAttribute("data-hp");
      stopAnyAudio();
      if (k === "left") { playTone(440, 1.5, -1); hint("Tone in the LEFT ear only."); }
      else if (k === "right") { playTone(440, 1.5, 1); hint("Tone in the RIGHT ear only."); }
      else if (k === "phase-in") { playPhase(false); hint("In phase — the tone should sound centred in your head."); }
      else if (k === "phase-out") { playPhase(true); hint("Out of phase — the tone should sound wide and hard to place. If both sound the same, one channel may be faulty."); }
    });
    return function () { stopAnyAudio(); };
  });

  def("camera", "Camera", function (stageEl, ctx) {
    stageEl.innerHTML =
      '<h3>Camera</h3><p>See the live preview, switch lenses and check the flashlight where your phone supports it.</p>' +
      '<button type="button" class="pt-btn" id="ptCamAllow">Allow camera access</button>' +
      '<div id="ptCamLive" style="display:none;width:100%">' +
      '<video id="ptCamVideo" autoplay playsinline muted style="width:min(92vw,480px);max-height:52vh;border-radius:14px;background:#000"></video>' +
      '<p class="pt-hint" id="ptCamInfo">Starting preview…</p>' +
      '<div><button type="button" class="pt-btn small" id="ptCamSwitch" style="display:none">Switch camera</button>' +
      '<button type="button" class="pt-btn small ghost" id="ptCamTorch" style="display:none">Flashlight: off</button></div></div>';
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      ctx.autoSkip("Camera access is not available in this browser.");
      return null;
    }
    var stream = null, facing = "environment", torchOn = false;
    function stopStream() {
      if (stream) { stream.getTracks().forEach(function (t) { t.stop(); }); stream = null; }
    }
    function openCam() {
      stopStream();
      navigator.mediaDevices.getUserMedia({ video: { facingMode: facing } }).then(function (s) {
        stream = s;
        var v = $("ptCamVideo");
        v.srcObject = stream;
        v.play().catch(function () {});
        v.onloadedmetadata = function () {
          var info = $("ptCamInfo");
          if (info) info.textContent = "Resolution: " + v.videoWidth + " × " + v.videoHeight + " px (" + (facing === "environment" ? "rear" : "front") + " camera)";
        };
        var track = stream.getVideoTracks()[0];
        var caps = track && track.getCapabilities ? track.getCapabilities() : {};
        var torchBtn = $("ptCamTorch");
        if (caps.torch && torchBtn) {
          torchBtn.style.display = "";
          torchBtn.onclick = function () {
            torchOn = !torchOn;
            track.applyConstraints({ advanced: [{ torch: torchOn }] }).catch(function () { torchOn = false; });
            torchBtn.textContent = "Flashlight: " + (torchOn ? "on" : "off");
          };
        } else if (torchBtn) {
          torchBtn.style.display = "none";
        }
      }).catch(function (err) {
        ctx.autoSkip(err && err.name === "NotAllowedError" ? "Camera permission was denied." : "No camera could be opened on this device.");
      });
    }
    $("ptCamAllow").addEventListener("click", function () {
      $("ptCamAllow").style.display = "none";
      $("ptCamLive").style.display = "block";
      if (navigator.mediaDevices.enumerateDevices) {
        navigator.mediaDevices.enumerateDevices().then(function (devs) {
          var cams = devs.filter(function (d) { return d.kind === "videoinput"; });
          if (cams.length > 1) {
            var sw = $("ptCamSwitch");
            if (sw) {
              sw.style.display = "";
              sw.addEventListener("click", function () {
                facing = facing === "environment" ? "user" : "environment";
                openCam();
              });
            }
          }
        }).catch(function () {});
      }
      openCam();
    });
    return function () { stopStream(); };
  });

  def("sensors", "Sensors", function (stageEl, ctx) {
    stageEl.innerHTML =
      '<h3>Sensors</h3><p>Move and tilt the phone. The accelerometer and gyroscope readings below are live.</p>' +
      '<table class="pt-kv"><tr><td>Acceleration X</td><td id="ptAccX">—</td></tr>' +
      '<tr><td>Acceleration Y</td><td id="ptAccY">—</td></tr>' +
      '<tr><td>Acceleration Z</td><td id="ptAccZ">—</td></tr>' +
      '<tr><td>Rotation rate</td><td id="ptRot">—</td></tr></table>' +
      '<p class="pt-hint" id="ptSenHint">Waiting for sensor data…</p>' +
      '<button type="button" class="pt-btn" id="ptSenAllow" style="display:none">Allow motion access</button>';
    var started = false, gotData = false, timer = null;
    function handler(e) {
      var a = e.accelerationIncludingGravity || e.acceleration;
      if (!a) return;
      gotData = true;
      function set(id, v) { var n = $(id); if (n) n.textContent = v; }
      set("ptAccX", (a.x == null ? "—" : a.x.toFixed(2) + " m/s²"));
      set("ptAccY", (a.y == null ? "—" : a.y.toFixed(2) + " m/s²"));
      set("ptAccZ", (a.z == null ? "—" : a.z.toFixed(2) + " m/s²"));
      var r = e.rotationRate;
      set("ptRot", r && (r.alpha != null) ? (r.alpha.toFixed(1) + "°, " + r.beta.toFixed(1) + "°, " + r.gamma.toFixed(1) + "° /s") : "Not reported");
      var hint = $("ptSenHint");
      if (hint) hint.textContent = "Live — tilt or shake the phone and watch the numbers move.";
    }
    function start() {
      window.addEventListener("devicemotion", handler);
      started = true;
      timer = setTimeout(function () {
        if (!gotData) ctx.autoSkip("No motion data arrived from this device.");
      }, 4000);
    }
    motionReady("motion", function () {
      var btn = $("ptSenAllow");
      if (typeof DeviceMotionEvent.requestPermission === "function") {
        btn.style.display = "inline-block";
        btn.addEventListener("click", function () {
          DeviceMotionEvent.requestPermission().then(function (s) {
            if (s === "granted") { btn.style.display = "none"; start(); }
            else ctx.autoSkip("Motion permission was denied.");
          }).catch(function () { ctx.autoSkip("Motion permission could not be requested."); });
        });
      } else {
        start();
      }
    }, function (reason) { ctx.autoSkip(reason); });
    return function () {
      if (started) window.removeEventListener("devicemotion", handler);
      if (timer) clearTimeout(timer);
    };
  });

  def("gps", "GPS", function (stageEl, ctx) {
    stageEl.innerHTML =
      '<h3>GPS</h3><p>Finds your position and measures how long the fix takes and how accurate it is. Your location is shown to you only and never leaves this page.</p>' +
      '<button type="button" class="pt-btn" id="ptGpsFind">Find my location</button>' +
      '<div id="ptGpsOut" style="display:none;width:100%">' +
      '<table class="pt-kv"><tr><td>Latitude</td><td id="ptLat">—</td></tr>' +
      '<tr><td>Longitude</td><td id="ptLon">—</td></tr>' +
      '<tr><td>Accuracy</td><td id="ptAcc">—</td></tr>' +
      '<tr><td>Time to fix</td><td id="ptFix">—</td></tr></table></div>' +
      '<p class="pt-hint" id="ptGpsHint"></p>';
    if (!("geolocation" in navigator)) {
      ctx.autoSkip("Location services are not available in this browser.");
      return null;
    }
    $("ptGpsFind").addEventListener("click", function () {
      var t0 = Date.now();
      var hint = $("ptGpsHint");
      if (hint) hint.textContent = "Locating… keep still, this can take a few seconds.";
      navigator.geolocation.getCurrentPosition(function (pos) {
        var dt = ((Date.now() - t0) / 1000).toFixed(1);
        $("ptGpsOut").style.display = "block";
        $("ptLat").textContent = pos.coords.latitude.toFixed(5) + "°";
        $("ptLon").textContent = pos.coords.longitude.toFixed(5) + "°";
        $("ptAcc").textContent = "±" + Math.round(pos.coords.accuracy) + " m";
        $("ptFix").textContent = dt + " s";
        if (hint) hint.textContent = pos.coords.accuracy <= 20 ? "Good fix — accurate to within about " + Math.round(pos.coords.accuracy) + " metres." : "Fix found, but accuracy is rough (±" + Math.round(pos.coords.accuracy) + " m). Try outdoors with a clear view of the sky.";
        setDetail("gps", "Fix in " + dt + " s, accuracy ±" + Math.round(pos.coords.accuracy) + " m");
      }, function (err) {
        ctx.autoSkip(err && err.code === 1 ? "Location permission was denied." : "Could not get a location fix. Try outdoors with location turned on.");
      }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
    });
    return null;
  });

  def("vibration", "Vibration", function (stageEl, ctx) {
    stageEl.innerHTML =
      '<h3>Vibration</h3><p>Feel each pattern in your hand. A weak or missing buzz can mean a worn vibration motor.</p>' +
      '<div><button type="button" class="pt-btn" data-vib="short">Short buzz</button>' +
      '<button type="button" class="pt-btn" data-vib="long">Long buzz</button></div>' +
      '<div><button type="button" class="pt-btn ghost" data-vib="pattern">Pattern buzz</button>' +
      '<button type="button" class="pt-btn ghost" data-vib="double">Double tap</button></div>' +
      '<p class="pt-hint" id="ptVibHint">Tap a button to feel its buzz.</p>';
    if (!("vibrate" in navigator)) {
      ctx.autoSkip("Vibration is not supported on this device or browser.");
      return null;
    }
    stageEl.addEventListener("click", function (e) {
      var b = e.target.closest ? e.target.closest("[data-vib]") : null;
      if (!b) return;
      var k = b.getAttribute("data-vib");
      var pat = k === "short" ? 100 : k === "long" ? 500 : k === "pattern" ? [100, 100, 100, 100, 300] : [80, 50, 80];
      navigator.vibrate(pat);
      var h = $("ptVibHint");
      if (h) h.textContent = "Buzzing now — did you feel it clearly?";
    });
    return function () { try { navigator.vibrate(0); } catch (e) {} };
  });

  def("battery", "Battery", function (stageEl, ctx) {
    if (!("getBattery" in navigator)) {
      var guide =
        '<div class="pt-note-box"><h4>How to check battery health on iPhone</h4>' +
        '<p>Your browser does not share battery data with websites, so this page cannot read it — and it will not invent a number.</p>' +
        '<ol><li>Open <strong>Settings</strong> on your iPhone.</li>' +
        '<li>Tap <strong>Battery</strong>, then <strong>Battery Health &amp; Charging</strong>.</li>' +
        '<li><strong>Maximum Capacity</strong> is your battery health — a new battery shows 100%.</li></ol>' +
        '<p>On Android phones and laptops, the browser can usually read the live level, so this test shows a reading there instead.</p></div>';
      ctx.autoSkip("Battery data is not available in this browser.", guide);
      return null;
    }
    stageEl.innerHTML =
      '<h3>Battery</h3><p>Live charge level and charging state, read from your device.</p>' +
      '<div class="pt-big" id="ptBatLevel">—%</div>' +
      '<table class="pt-kv"><tr><td>Charging</td><td id="ptBatCharging">—</td></tr>' +
      '<tr><td>Time to full / empty</td><td id="ptBatTime">—</td></tr></table>' +
      '<p class="pt-hint">Browsers do not report charging speed in watts — watch the level rise over a few minutes while plugged in.</p>';
    var bat = null;
    function fmtTime(sec) {
      if (sec == null || !isFinite(sec)) return "Not reported";
      var m = Math.round(sec / 60);
      return m < 1 ? "Under a minute" : m + " min";
    }
    function update() {
      if (!bat) return;
      var lv = $("ptBatLevel"), ch = $("ptBatCharging"), tm = $("ptBatTime");
      if (lv) lv.textContent = Math.round(bat.level * 100) + "%";
      if (ch) ch.textContent = bat.charging ? "Yes — plugged in and charging" : "No — running on battery";
      if (tm) tm.textContent = bat.charging ? fmtTime(bat.chargingTime) + " to full" : fmtTime(bat.dischargingTime) + " to empty";
      setDetail("battery", Math.round(bat.level * 100) + "%" + (bat.charging ? ", charging" : ", on battery"));
    }
    navigator.getBattery().then(function (b) {
      bat = b;
      update();
      b.addEventListener("levelchange", update);
      b.addEventListener("chargingchange", update);
    }).catch(function () {
      ctx.autoSkip("Battery data could not be read on this device.");
    });
    return function () {
      if (bat) {
        bat.removeEventListener("levelchange", update);
        bat.removeEventListener("chargingchange", update);
      }
    };
  });

  def("stress-test", "Stress test", function (stageEl, ctx) {
    stageEl.innerHTML =
      '<h3>Stress test</h3><p>A short processor benchmark in two rounds. If the second round is much slower, the phone may be throttling under load.</p>' +
      '<button type="button" class="pt-btn" id="ptStressRun">Run benchmark</button>' +
      '<div id="ptStressOut" style="display:none;width:100%">' +
      '<div class="pt-progress"><div class="pt-progress-fill" id="ptStressFill"></div></div>' +
      '<p class="pt-hint" id="ptStressHint">Running round 1…</p>' +
      '<table class="pt-kv"><tr><td>Round 1</td><td id="ptRound1">—</td></tr>' +
      '<tr><td>Round 2</td><td id="ptRound2">—</td></tr>' +
      '<tr><td>Verdict</td><td id="ptStressVerdict">—</td></tr></table></div>';
    function bench(ms) {
      var end = performance.now() + ms, ops = 0, x = 0;
      while (performance.now() < end) {
        for (var i = 0; i < 1000; i++) { x += Math.sqrt(i) * Math.sin(i); }
        ops += 1000;
      }
      return { ops: ops, x: x };
    }
    var cancelled = false;
    $("ptStressRun").addEventListener("click", function () {
      $("ptStressRun").style.display = "none";
      $("ptStressOut").style.display = "block";
      var fill = $("ptStressFill"), hint = $("ptStressHint");
      var t0 = Date.now();
      var prog = setInterval(function () {
        if (fill) fill.style.width = Math.min(100, ((Date.now() - t0) / 3200) * 100) + "%";
      }, 100);
      setTimeout(function () {
        if (cancelled) return;
        var r1 = bench(1400);
        var r1el = $("ptRound1");
        if (r1el) r1el.textContent = (r1.ops / 1000).toFixed(0) + "k operations";
        if (hint) hint.textContent = "Running round 2…";
        setTimeout(function () {
          clearInterval(prog);
          if (cancelled) return;
          var r2 = bench(1400);
          var r2el = $("ptRound2");
          if (r2el) r2el.textContent = (r2.ops / 1000).toFixed(0) + "k operations";
          var ratio = r2.ops / r1.ops;
          var v = $("ptStressVerdict");
          var note = ratio >= 0.9 ? "Steady — no sign of throttling in this short run." :
            ratio >= 0.75 ? "A little slower in round 2 — could be background load." :
            "Much slower in round 2 — possible throttling, or a busy phone.";
          if (v) v.textContent = note;
          if (hint) hint.textContent = "Done. Mark your verdict below.";
          if (fill) fill.style.width = "100%";
          setDetail("stress-test", "Round 1: " + (r1.ops / 1000).toFixed(0) + "k ops, Round 2: " + (r2.ops / 1000).toFixed(0) + "k ops");
        }, 50);
      }, 50);
    });
    return function () { cancelled = true; };
  });

  def("nfc", "NFC", function (stageEl, ctx) {
    stageEl.innerHTML =
      '<h3>NFC</h3><p>Hold a card or tag against the back of the phone. Reading needs Chrome on Android over a secure connection.</p>' +
      '<button type="button" class="pt-btn" id="ptNfcScan">Start scanning</button>' +
      '<button type="button" class="pt-btn ghost" id="ptNfcStop" style="display:none">Stop scanning</button>' +
      '<p class="pt-hint" id="ptNfcHint"></p>' +
      '<div id="ptNfcOut" style="display:none;width:100%"><table class="pt-kv"><tr><td>Tag serial</td><td id="ptNfcSerial">—</td></tr>' +
      '<tr><td>Message</td><td id="ptNfcMsg">—</td></tr></table></div>';
    if (!("NDEFReader" in window)) {
      ctx.autoSkip("NFC reading is not supported in this browser. It needs Chrome on Android over HTTPS.");
      return null;
    }
    var reader = null, timer = null;
    $("ptNfcScan").addEventListener("click", function () {
      var hint = $("ptNfcHint");
      try {
        reader = new NDEFReader();
      } catch (e) {
        ctx.autoSkip("NFC could not start on this device.");
        return;
      }
      reader.scan().then(function () {
        $("ptNfcScan").style.display = "none";
        $("ptNfcStop").style.display = "";
        if (hint) hint.textContent = "Scanning… hold a card or tag near the phone.";
        timer = setTimeout(function () {
          if (hint) hint.textContent = "No tag found yet — keep the tag still against the phone, or stop and try again.";
        }, 30000);
      }).catch(function (err) {
        ctx.autoSkip(err && err.name === "NotAllowedError" ? "NFC permission was denied." : "NFC could not start on this device.");
      });
      reader.onreading = function (ev) {
        if (timer) clearTimeout(timer);
        $("ptNfcOut").style.display = "block";
        $("ptNfcSerial").textContent = ev.serialNumber || "Not reported";
        var text = "";
        try {
          (ev.message.records || []).forEach(function (rec) {
            if (rec.recordType === "text" && rec.data) {
              text += new TextDecoder().decode(rec.data) + " ";
            } else if (rec.recordType === "url" && rec.data) {
              text += new TextDecoder().decode(rec.data) + " ";
            }
          });
        } catch (e) {}
        $("ptNfcMsg").textContent = text.trim() || "Tag read, but it carries no text or link.";
        if (hint) hint.textContent = "Tag read — mark your verdict below.";
        setDetail("nfc", "Tag read" + (ev.serialNumber ? " (" + ev.serialNumber + ")" : ""));
      };
      reader.onreadingerror = function () {
        if (hint) hint.textContent = "A tag was detected but could not be read. Try again.";
      };
    });
    $("ptNfcStop").addEventListener("click", function () {
      if (timer) clearTimeout(timer);
      if (reader) { try { reader.abort && reader.abort(); } catch (e) {} }
      $("ptNfcScan").style.display = "";
      $("ptNfcStop").style.display = "none";
      var hint = $("ptNfcHint");
      if (hint) hint.textContent = "Scanning stopped.";
    });
    return function () {
      if (timer) clearTimeout(timer);
      if (reader) { try { reader.abort && reader.abort(); } catch (e) {} }
    };
  });

  def("device-info", "Device info", function (stageEl, ctx) {
    var gpu = "Not available";
    try {
      var cv = document.createElement("canvas");
      var gl = cv.getContext("webgl") || cv.getContext("experimental-webgl");
      if (gl) {
        var ext = gl.getExtension("WEBGL_debug_renderer_info");
        gpu = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : "WebGL available (renderer hidden)";
      }
    } catch (e) {}
    function browserName() {
      var ua = navigator.userAgent;
      if (/Edg\//.test(ua)) return "Microsoft Edge";
      if (/Chrome\//.test(ua) && !/Edg\//.test(ua)) return "Google Chrome";
      if (/Firefox\//.test(ua)) return "Firefox";
      if (/Safari\//.test(ua) && !/Chrome\//.test(ua)) return "Safari";
      return "Unknown browser";
    }
    stageEl.innerHTML =
      '<h3>Device info</h3><p>Everything this browser reports about your phone, in one list.</p>' +
      '<table class="pt-kv">' +
      '<tr><td>Screen</td><td>' + esc(screen.width) + ' × ' + esc(screen.height) + ' @ ' + esc(window.devicePixelRatio || 1) + 'x</td></tr>' +
      '<tr><td>Viewport</td><td>' + esc(window.innerWidth) + ' × ' + esc(window.innerHeight) + ' px</td></tr>' +
      '<tr><td>Processor cores</td><td>' + esc(navigator.hardwareConcurrency || "Not reported") + '</td></tr>' +
      '<tr><td>Memory</td><td>' + esc(navigator.deviceMemory ? "~" + navigator.deviceMemory + " GB" : "Not reported") + '</td></tr>' +
      '<tr><td>Graphics</td><td>' + esc(gpu) + '</td></tr>' +
      '<tr><td>Touch points</td><td>' + esc(navigator.maxTouchPoints) + '</td></tr>' +
      '<tr><td>Browser</td><td>' + esc(browserName()) + '</td></tr>' +
      '<tr><td>Connection</td><td>' + esc(navigator.connection ? (navigator.connection.effectiveType || "Unknown") : "Not reported") + '</td></tr>' +
      '</table>' +
      '<p class="pt-hint">Some values are hidden by the browser on purpose — "Not reported" means the browser chose not to share it, not that your phone lacks it.</p>';
    setDetail("device-info", screen.width + "×" + screen.height + " @ " + (window.devicePixelRatio || 1) + "x, " + (navigator.hardwareConcurrency || "?") + " cores");
    return null;
  });

  /* Fill display names for the runner (kept after definitions so TESTS exists). */
  BASE_ORDER.forEach(function (id) { DISPLAY_NAME[id] = TESTS[id].name; });
})();
