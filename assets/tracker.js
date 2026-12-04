/* Retrieval practice tracker engine, Mr Sawyer's exam prep site.
   One engine for every course. A page gives it a course file and the class files, either:
   - on the site: <div id="app" data-course="../courses/ib-aisl.json" data-classes="../classes/index.json">
   - in a single downloadable file: <script type="application/json" id="course"> and <script type="application/json" id="classes">.
   Progress is kept in the browser under 'retrieval-tracker:<course id>' (never rename a course id or a skill id).
   Never call localStorage.clear(): this site shares its web address (and so its storage) with the Years 7–9 site. */
(function () {
'use strict';

var CACHE = 'exam-prep:cache:';   // last good copy of each data file, so the page still opens offline
function embedded(id) {
  var el = document.getElementById(id);
  if (!el) return undefined;
  var t = el.textContent.trim();
  if (!t || t.indexOf('/*__') === 0) return undefined;
  return JSON.parse(t);
}
function getJSON(url) {
  var abs = new URL(url, location.href).href;
  return fetch(abs, { cache: 'no-cache' }).then(function (r) {
    if (!r.ok) throw new Error(r.status + ' ' + url);
    return r.text();
  }).then(function (t) {
    var d = JSON.parse(t);
    try { localStorage.setItem(CACHE + abs, t); } catch (e) {}
    return d;
  }, function (err) {
    var t = null; try { t = localStorage.getItem(CACHE + abs); } catch (e) {}
    if (t) return JSON.parse(t);
    throw err;
  });
}
function failed(msg) {
  document.getElementById('app').innerHTML = '<div class="start"><h2>The tracker couldn’t load</h2><p>' + msg + '</p><p>Check your internet connection and reload the page. Your progress is safe: it’s saved in this browser.</p></div>';
}
function boot() {
  var app = document.getElementById('app');
  var course = embedded('course'), classes = embedded('classes');
  if (course) { start(course, classes || []); return; }
  var cUrl = app.getAttribute('data-course'), kUrl = app.getAttribute('data-classes');
  if (!cUrl) { failed('This page has no course set.'); return; }
  Promise.all([getJSON(cUrl), kUrl ? getJSON(kUrl).catch(function () { return { classes: [] }; }) : { classes: [] }]).then(function (res) {
    var c = res[0], list = (res[1].classes || []).filter(function (k) { return k.course === c.id; });
    var base = kUrl ? new URL(kUrl, location.href).href : location.href;
    return Promise.all(list.map(function (k) {
      return getJSON(new URL(k.file, base).href).then(function (d) { d.id = d.id || k.id; return loadSets(d, base); }, function () { return null; });
    })).then(function (ks) { start(c, ks.filter(Boolean)); });
  }).catch(function (e) { failed('The course file didn’t load (' + String(e.message || e) + ').'); });
}
// Class question sets: listed in the class file ("sets"), one file each in sets/<class id>/<set id>.json.
// Only sets on the site today are fetched; a set that fails to load is skipped.
function loadSets(k, base) {
  var today = new Date(); today = today.getFullYear() + '-' + ('0' + (today.getMonth() + 1)).slice(-2) + '-' + ('0' + today.getDate()).slice(-2);
  var list = (k.sets || []).filter(function (x) { return x && x.id && (!x.from || x.from <= today) && (!x.until || today <= x.until); });
  k.setData = {};
  return Promise.all(list.map(function (x) {
    var url = new URL('../sets/' + k.id + '/' + x.id + '.json', base).href;
    return getJSON(url).then(function (d) { d.id = x.id; d.until = d.until || x.until; d._url = url; k.setData[x.id] = d; }, function () {});
  })).then(function () { return k; });
}
function start(COURSE, CLASSES) {

/* ---------- Course and settings ---------- */
var CFG = Object.assign({
  sessionSize: 4, thinWarning: 8, freshShare: 0.25, decentGap: [3, 5], mixCooldown: 5,
  tierWeights: { 1: 3, 2: 2, 3: 1 }, spotCheckDays: 21
}, COURSE.settings || {});
if (COURSE.settings && COURSE.settings.maxSize && !COURSE.settings.thinWarning) CFG.thinWarning = COURSE.settings.maxSize;   // older course files
var LOCALE = COURSE.locale || 'en-NZ';
var KEY = 'retrieval-tracker:' + COURSE.id;
COURSE.skills.forEach(function (s) { s.refs = s.refs || []; s.refs.forEach(function (r) { r.kind = r.kind || 'paper'; }); s.sheets = s.sheets || []; s.tier = s.tier || 2; s.can = s.can || ''; });
var TEXT = Object.assign({
  doOne: 'Do at least one question for each skill, using the suggestions on its card, and tick every one you do.',
  linksLabel: 'Practice sheet',
  shownFirst: 3,
  otherQuestion: 'I practised something else (another question, class work, homework…)',
  otherPlaceholder: 'e.g. Nov 2023 Paper 1 Q5, or worksheet Q1–6',
  pickLabel: 'Tick every question you did',
  spreadTip: 'Nice work. Practice spread across different topics sticks better than lots on one skill, so mix in another topic next time.',
  paperLink: 'Question paper',
  markLink: 'Mark scheme'
}, COURSE.text || {});
// Kinds of practice a student can pick when they log "something else".
// Slips a student can tick when they rate a skill (feature 3). A course can replace the list.
var SLIPS = COURSE.slips || [
  { id: 'sf', label: 'Rounding or accuracy (3 s.f.)', short: '3 s.f. / accuracy' },
  { id: 'units', label: 'Units', short: 'units' },
  { id: 'misread', label: 'Misread the question', short: 'misread the question' },
  { id: 'calc', label: 'Calculator', short: 'calculator' },
  { id: 'notation', label: 'Working or notation', short: 'working or notation' },
  { id: 'method', label: 'Method', short: 'method' }
];
var SLIP = {}; SLIPS.forEach(function (x) { SLIP[x.id] = x; });
var PRACTICE_TYPES = COURSE.practiceTypes || ['Another past paper question', 'Class work', 'Homework', 'Worksheet or textbook', 'Online practice site', 'Something else'];
// Optional: keep questions from the newest papers back until nearer the exam.
// COURSE.recent = { label, showFrom: 'YYYY-MM-DD' }; refs flagged "recent": true stay hidden until then,
// unless the student ticks the box to show them sooner (state.showRecent, true or false; absent = automatic).
var RECENT = COURSE.recent || null;
// Engine version. Students' progress is kept in the browser under the course id, so a new file with the
// same id picks up where the old one left off. When this changes, returning students see a short
// "updated, your progress has carried over" note listing WHATS_NEW.
var ENGINE_VERSION = '2026-12-04', VERSION_LABEL = '4 Dec 2026 (site)';
var WHATS_NEW = COURSE.whatsNew || 'Your tracker now lives on a web page and knows your class: skills switch on as your class is taught them, and your test dates show. New: Ask my AI for practice questions, tick slips (like 3 s.f. or units), record your marks, and a clearer Show my teacher page.';
var PAPERS = COURSE.papers || {};   // optional: { "<paper key>": { qp: url, ms: url } }, referenced by a ref's "paper" field
var SK = {}; COURSE.skills.forEach(function (s) { SK[s.id] = s; });
var SHEET = {};   // 'MAI 1.1' -> { label, url, sol }, for sheet questions' links
COURSE.skills.forEach(function (s) { s.sheets.forEach(function (sh) { var m = /^(\S+ [\d.]+)/.exec(sh.label); if (m) SHEET[m[1]] = sh; }); });
function sheetOf(r) { var m = r.kind === 'sheet' && /^(\S+ \d+\.\d+) Q(\d+)/.exec(r.id); return m ? { sh: SHEET[m[1]], key: m[1], q: m[2] } : null; }
var TOPIC = {}; COURSE.topics.forEach(function (t) { TOPIC[t.id] = t; });
var TIER = COURSE.tiers || { 1: 'Core', 2: 'Standard', 3: 'Extension' };
var CORE = String(TIER[1] || 'Core').toLowerCase();   // e.g. "core" or "key", used in help text
var RATING = {
  again: { word: 'Did poorly', next: 'Again next session' },
  soon:  { word: 'Did decently', next: 'Again in ' + CFG.decentGap[0] + '–' + CFG.decentGap[1] + ' sessions' },
  good:  { word: 'Did very well', next: 'Back of the queue' }
};
document.title = COURSE.appTitle || 'Retrieval practice';

/* ---------- Classes ----------
   A class file (classes/<class>.json) holds no names: the skills the class has been taught, and its dates.
   { "id", "course", "name", "taught": [skill ids], "taughtTopics": [topic ids],
     "dates": [{ "date": "YYYY-MM-DD", "kind": "topic-test" | "end-of-year" | "exam" | "checkpoint", "label", "topics": [topic ids] }] }
   A student picks their class once (state.classId; '' = no class). Skills the class file lists are switched on
   for them automatically, once each (state.classOn), so a skill the student switches off stays off. */
CLASSES = (CLASSES || []).filter(function (k) { return k && k.id && (!k.course || k.course === COURSE.id); });
var KLASS = {}; CLASSES.forEach(function (k) { KLASS[k.id] = k; });
var KIND = { 'topic-test': 'Topic test', 'end-of-year': 'End-of-year test', exam: 'Exam', checkpoint: 'Checkpoint' };

/* ---------- Small helpers ---------- */
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function nowISO() { return new Date().toISOString(); }
function dayStart(d) { var x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
function daysAgo(iso) { return Math.round((dayStart(new Date()) - dayStart(new Date(iso))) / 864e5); }
function fmtDay(iso, long) { return new Date(iso).toLocaleDateString(LOCALE, long ? { weekday: 'long', day: 'numeric', month: 'long' } : { weekday: 'short', day: 'numeric', month: 'short' }); }
function relDay(iso) { var d = daysAgo(iso); return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d + ' days ago'; }
function randInt(a, b) { return a + Math.floor(Math.random() * (b - a + 1)); }
function shuffle(a) { a = a.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
function firstName() { return (state && state.name ? state.name.trim().split(/\s+/)[0] : ''); }

/* ---------- Storage ---------- */
var storageOK = true;
function load() {
  try { var raw = window.localStorage.getItem(KEY); return raw ? JSON.parse(raw) : null; }
  catch (e) { storageOK = false; return null; }
}
function save() {
  if (!state) return;
  state.updatedAt = nowISO();
  try { window.localStorage.setItem(KEY, JSON.stringify(state)); storageOK = true; }
  catch (e) { storageOK = false; }
}

function blankSkill(id, q) { return { st: 'pool', q: q, due: null, locked: !!SK[id].locked, last: null, n: 0 }; }
function newState(name) {
  var st = { v: 2, course: COURSE.id, name: name, createdAt: nowISO(), updatedAt: nowISO(), session: 1, current: null, skills: {}, log: [], lastBackup: null, seenVersion: ENGINE_VERSION };
  var tiers = {};
  COURSE.skills.forEach(function (s) { (tiers[s.tier] = tiers[s.tier] || []).push(s.id); });
  var order = [];
  Object.keys(tiers).sort().forEach(function (t) { order = order.concat(shuffle(tiers[t])); });
  order.forEach(function (id, i) { st.skills[id] = blankSkill(id, i + 1); });
  return st;
}
function reconcile(st) {
  st.skills = st.skills || {}; st.log = st.log || []; st.session = st.session || 1;
  var maxQ = 0;
  Object.keys(st.skills).forEach(function (id) { maxQ = Math.max(maxQ, st.skills[id].q || 0); });
  COURSE.skills.forEach(function (s) { if (!st.skills[s.id]) st.skills[s.id] = blankSkill(s.id, ++maxQ); });
  if (st.current) st.current.items = st.current.items.filter(function (it) { return SK[it.id]; }).map(normItem);
  st.log.forEach(function (l) { (l.items || []).forEach(normItem); });
  if (typeof st.showRecent !== 'boolean') delete st.showRecent;   // optional; absent = automatic
  st.v = 2;
  return st;
}
// Version 1 stored one ticked question per card as `ref` (a question id, or 'other').
// Version 2 stores every ticked question in `refs`, plus `other` for practice described by the student.
function normItem(it) {
  if (Object.prototype.hasOwnProperty.call(it, 'ref')) {
    if (!it.refs) it.refs = it.ref && it.ref !== 'other' ? [it.ref] : [];
    if (it.ref === 'other' && !it.other) it.other = { cat: '', text: '', n: 1 };
    delete it.ref;
  }
  if (!Array.isArray(it.refs)) it.refs = [];
  if (it.other === undefined) it.other = null;
  if (!Array.isArray(it.slips)) it.slips = [];
  if (!it.marks || typeof it.marks !== 'object') it.marks = {};
  return it;
}

var state = load();
if (state) state = reconcile(state);

/* ---------- Newest papers: shown or kept back ---------- */
function recentDate() { return RECENT && RECENT.showFrom ? new Date(RECENT.showFrom + 'T00:00:00') : null; }
function recentAuto() { var d = recentDate(); return !d || new Date() >= d; }
function showRecent() {
  if (!RECENT) return true;
  if (state && typeof state.showRecent === 'boolean') return state.showRecent;
  return recentAuto();
}
// The questions to list for a skill. Kept-back ones are left out, except any already ticked (`keep`).
// If a skill only has kept-back questions, all of them are shown so the card is never empty.
function visibleRefs(sk, keep) {
  var v = sk.refs;
  if (!showRecent()) {
    v = sk.refs.filter(function (r) { return !r.recent || (keep && keep.indexOf(r.id) > -1); });
    if (!v.some(function (r) { return !r.recent; })) v = sk.refs;
  }
  // Starter questions first: a skill's past paper questions show once its starter sheet questions are logged.
  // After that, the rest of the sheet and the past paper questions come mixed together.
  if (!papersOpen(sk)) return v.filter(function (r) { return r.kind !== 'paper' || (keep && keep.indexOf(r.id) > -1); });
  var st = v.filter(function (r) { return r.starter; }), sh = v.filter(function (r) { return r.kind === 'sheet' && !r.starter; }), pp = v.filter(function (r) { return r.kind === 'paper'; });
  var mix = st.slice();
  for (var i = 0; i < Math.max(sh.length, pp.length); i++) { if (pp[i]) mix.push(pp[i]); if (sh[i]) mix.push(sh[i]); }
  return mix;
}
function starterRefs(sk) { var st = sk.refs.filter(function (r) { return r.starter; }); return st.length ? st : sk.refs.filter(function (r) { return r.kind === 'sheet'; }); }
function starterDone(sk) { var d = doneRefs(sk.id); return starterRefs(sk).filter(function (r) { return d[r.id]; }).length; }
function papersOpen(sk) { var n = starterRefs(sk).length; return !n || starterDone(sk) >= n; }
function recentBox() {
  if (!RECENT) return '';
  var on = showRecent(), manual = state && typeof state.showRecent === 'boolean', d = recentDate();
  var when = d ? d.toLocaleDateString(LOCALE, { day: 'numeric', month: 'long', year: 'numeric' }) : '';
  var note = manual
    ? (on ? 'You’ve switched these on.' : 'You’ve switched these off.') + ' <button type="button" class="btn quiet inline" data-action="recentauto">Go back to automatic</button>'
    : on ? 'These are now included, as your exam is getting close.'
    : 'Kept back until ' + esc(when) + ', so you have fresh questions for final revision. Tick to use them now.';
  return '<div class="recent-opt"><label class="switch"><input type="checkbox" data-action="recent" data-key="recent-opt"' + (on ? ' checked' : '') + '> ' + esc(RECENT.label || 'Include questions from the newest papers') + '</label><p class="note">' + note + '</p></div>';
}

/* ---------- Scheduling engine ---------- */
function S(id) { return state.skills[id]; }
function active() { return COURSE.skills.filter(function (s) { return !S(s.id).locked; }); }
function maxQ() { var m = 0; Object.keys(state.skills).forEach(function (id) { m = Math.max(m, state.skills[id].q || 0); }); return m; }
function weightedPick(list) {
  var w = list.map(function (s) { return CFG.tierWeights[s.tier] || 1; });
  var tot = w.reduce(function (a, b) { return a + b; }, 0), r = Math.random() * tot;
  for (var i = 0; i < list.length; i++) { r -= w[i]; if (r < 0) return list[i]; }
  return list[list.length - 1];
}
// Pick the next card for a session that is aiming for `target` cards.
// Reviews that are due take every slot except the ones kept for fresh skills (at least one per session),
// "did poorly" and just-taught skills first, then the most overdue. Fresh slots alternate between
// "next in the queue" (front of the main pool) and "mixed in" (weighted random, favouring core skills).
function urgent(id) { var s = S(id); return (s.last && s.last.r === 'again') || !s.n; }
function nextItem(items, target) {
  var n = state.session;
  var taken = {}; items.forEach(function (it) { taken[it.id] = true; });
  var topics = {}; items.forEach(function (it) { topics[SK[it.id].topic] = true; });
  var spread = function (list) { var f = list.filter(function (s) { return !topics[s.topic]; }); return f.length ? f : list; };
  var act = active().filter(function (s) { return !taken[s.id]; });
  var due = act.filter(function (s) { return S(s.id).st === 'review' && S(s.id).due <= n; }).sort(function (a, b) {
    return (urgent(b.id) - urgent(a.id)) || (S(a.id).due - S(b.id).due) || (a.tier - b.tier);
  });
  var make = function (s, why) { return { id: s.id, why: why, prev: S(s.id).last ? S(s.id).last.r : null, refs: [], other: null, last: null, rating: null, slips: [], marks: {} }; };
  var pool = act.filter(function (s) { return S(s.id).st === 'pool'; });
  var fresh = items.filter(function (it) { return it.why === 'next' || it.why === 'mix'; }).length;
  var reviews = items.filter(function (it) { return it.why === 'due'; }).length;
  var minFresh = Math.max(1, Math.round(target * CFG.freshShare));
  if (due.length && (reviews < target - minFresh || !pool.length)) {
    var band = urgent(due[0].id) ? due.filter(function (s) { return urgent(s.id); }) : due;
    return make(spread(band)[0], 'due');
  }
  if (!pool.length) {
    var upcoming = act.filter(function (s) { return S(s.id).st === 'review'; }).sort(function (a, b) { return S(a.id).due - S(b.id).due; });
    return upcoming.length ? make(upcoming[0], 'early') : null;
  }
  if ((fresh + n) % 2 === 1) {
    var front = spread(pool).sort(function (a, b) { return S(a.id).q - S(b.id).q; })[0];
    return make(front, 'next');
  }
  var rested = pool.filter(function (s) { var L = S(s.id).last; return !L || n - L.n > CFG.mixCooldown; });
  return make(weightedPick(spread(rested.length ? rested : pool)), 'mix');
}
function buildSession() {
  var items = [];
  for (var i = 0; i < CFG.sessionSize; i++) { var it = nextItem(items, CFG.sessionSize); if (!it) break; items.push(it); }
  state.current = { n: state.session, startedAt: nowISO(), items: items };
  save();
}
function addCard() {
  var cur = state.current; if (!cur) return null;
  var it = nextItem(cur.items, cur.items.length + 1);
  if (it) { cur.items.push(it); save(); }
  return it;
}
function finishSession() {
  var cur = state.current, n = cur.n, at = nowISO(), counts = { again: 0, soon: 0, good: 0, skipped: 0 };
  cur.items.forEach(function (it) {
    var s = S(it.id);
    if (it.rating === 'again') { s.st = 'review'; s.due = n + 1; }
    else if (it.rating === 'soon') { s.st = 'review'; s.due = n + randInt(CFG.decentGap[0], CFG.decentGap[1]); }
    else if (it.rating === 'good') { s.st = 'pool'; s.due = null; s.q = maxQ() + 1; }
    if (it.rating) { s.last = { n: n, r: it.rating, at: at }; s.n = (s.n || 0) + 1; counts[it.rating]++; }
    else counts.skipped++;
  });
  state.log.push({ n: n, at: at, started: cur.startedAt, items: cur.items.map(function (it) { return { id: it.id, why: it.why, r: it.rating, refs: it.refs.slice(), other: copyOther(it.other), slips: (it.slips || []).slice(), marks: copyMarks(it) }; }) });
  state.session = n + 1;
  state.current = null;
  save();
  return { n: n, counts: counts };
}
// Practice done outside a session (class, homework, own revision). Applied straight away,
// scheduled from the session in progress or the last one finished, and logged as extra practice.
// `what` (optional) is { refs: [...question ids], other: { cat, text, n } | null }.
function logPractice(id, r, what) {
  var s = S(id), base = state.current ? state.current.n : state.session - 1, at = nowISO();
  what = what || {};
  if (r === 'again') { s.st = 'review'; s.due = base + 1; }
  else if (r === 'soon') { s.st = 'review'; s.due = base + randInt(CFG.decentGap[0], CFG.decentGap[1]); }
  else { s.st = 'pool'; s.due = null; s.q = maxQ() + 1; }
  s.last = { n: base, r: r, at: at }; s.n = (s.n || 0) + 1;
  state.log.push({ n: base, at: at, extra: true, items: [{ id: id, why: 'logged', r: r, refs: (what.refs || []).slice(), other: copyOther(what.other), slips: (what.slips || []).slice(), marks: copyMarks(what) }] });
  save();
  return state.log.length - 1;
}
function copyOther(o) {
  if (!o) return null;
  var c = { cat: o.cat || '', text: (o.text || '').trim(), n: Math.max(1, +o.n || 1) };
  if (isNum(o.mk) && +o.of > 0) { c.mk = +o.mk; c.of = +o.of; }
  return c;
}
// Marks kept only for questions still ticked, and only where a score was typed: { questionId: { s, of } }.
function copyMarks(it) {
  var m = {}, src = it.marks || {};
  (it.refs || []).forEach(function (r) { var x = src[r]; if (x && isNum(x.s) && +x.of > 0) m[r] = { s: +x.s, of: +x.of }; });
  return m;
}
function isNum(v) { return v !== '' && v != null && isFinite(+v); }
// Marks scored and available across what's ticked on a card or log entry (feature 4).
function markTotals(it) {
  var s = 0, of = 0;
  (it.refs || []).forEach(function (r) { var x = (it.marks || {})[r]; if (x && isNum(x.s) && +x.of > 0) { s += +x.s; of += +x.of; } });
  if (it.other && isNum(it.other.mk) && +it.other.of > 0) { s += +it.other.mk; of += +it.other.of; }
  return of ? { s: s, of: of, pct: s / of } : null;
}
function suggestRating(t) { return !t ? null : t.pct < 0.5 ? 'again' : t.pct >= 0.85 ? 'good' : 'soon'; }
function sessionsOnly() { return state.log.filter(function (l) { return !l.extra; }); }
// Switch skills on or off. Progress is never lost by switching off.
// Switching on one skill or one topic means "just taught": unpractised skills come up next session.
// Switching on everything at once (toQueue) puts unpractised skills back in the queue in their
// original core-first order instead, so a whole course doesn't arrive as one wall of reviews.
function setTaughtMany(ids, taught, toQueue) {
  var changed = 0;
  ids.forEach(function (id) {
    var s = S(id);
    if (taught && s.locked) {
      s.locked = false; changed++;
      if (!s.n) {
        if (toQueue) { s.st = 'pool'; s.due = null; s.justTaught = false; }
        else { s.st = 'review'; s.due = state.session; s.justTaught = true; }
      }
    } else if (!taught && !s.locked) { s.locked = true; changed++; }
  });
  if (!taught && state.current) {
    state.current.items = state.current.items.filter(function (it) { return !S(it.id).locked || it.rating; });
    if (!state.current.items.length) state.current = null;   // nothing left to do: close the empty session
  }
  save();
  return changed;
}
function setTaught(id, taught) { return setTaughtMany([id], taught, false); }

/* ---------- The student's class ---------- */
function myClass() { return state && state.classId ? KLASS[state.classId] || null : null; }
function classTaught(k) {
  var on = {};
  (k.taught || []).forEach(function (id) { if (SK[id]) on[id] = true; });
  (k.taughtTopics || []).forEach(function (t) { COURSE.skills.forEach(function (s) { if (s.topic === t) on[s.id] = true; }); });
  return COURSE.skills.filter(function (s) { return on[s.id]; }).map(function (s) { return s.id; });
}
// Switch on what the class has been taught. `first` = the student has just picked this class.
// A student with no practice yet gets exactly the class's skills; anyone else only gains skills.
// Returns the skills switched on now.
function applyClass(first) {
  var k = myClass(); if (!k) return [];
  var taught = classTaught(k);
  if (first && !state.log.length) {
    var inClass = {}; taught.forEach(function (id) { inClass[id] = true; });
    setTaughtMany(COURSE.skills.filter(function (s) { return !inClass[s.id]; }).map(function (s) { return s.id; }), false, false);
  }
  state.classOn = state.classOn || [];
  var fresh = taught.filter(function (id) { return state.classOn.indexOf(id) < 0; });
  if (!fresh.length) return [];
  var toOn = fresh.filter(function (id) { return S(id).locked; });
  state.classOn = state.classOn.concat(fresh);
  if (toOn.length) setTaughtMany(toOn, true, first || toOn.length > 6); else save();
  return toOn;
}
function setClass(id) {
  state.classId = id || '';
  state.classOn = [];
  var on = applyClass(true); save();
  return on;
}
function todayISO() { return localDate(nowISO()); }
function daysTo(ymd) { return Math.round((new Date(ymd + 'T00:00:00') - dayStart(new Date())) / 864e5); }
// The class's dates still to come, soonest first.
function classDates() {
  var k = myClass(); if (!k) return [];
  var ds = (k.dates || []).slice();
  if (state.examDate) ds = ds.filter(function (d) { return d.kind !== 'exam'; }).concat([{ date: state.examDate, kind: 'exam', label: 'My exams' }]);
  return ds;
}
function classExam() { var k = myClass(); var e = k && (k.dates || []).filter(function (d) { return d.kind === 'exam'; })[0]; return e || null; }
function upcoming(kinds) {
  var k = myClass(); if (!k) return [];
  return classDates().filter(function (d) { return d.date >= todayISO() && (!kinds || kinds.indexOf(d.kind) > -1); })
    .sort(function (a, b) { return a.date < b.date ? -1 : 1; });
}
function whenText(ymd) {
  var n = daysTo(ymd), d = new Date(ymd + 'T00:00:00').toLocaleDateString(LOCALE, { weekday: 'short', day: 'numeric', month: 'short' });
  return d + (n === 0 ? ', today' : n === 1 ? ', tomorrow' : n < 15 ? ', in ' + n + ' days' : ', in ' + Math.round(n / 7) + ' weeks');
}
function comingUp() {
  var list = upcoming(['topic-test', 'end-of-year', 'exam']).filter(function (d) { return daysTo(d.date) <= 70; }).slice(0, 3);
  if (!list.length) return '';
  return '<div class="coming"><h3>Coming up for your class</h3><ul>' + list.map(function (d) {
    return '<li><b>' + esc(d.label || KIND[d.kind] || 'Test') + '</b> <span class="note">' + esc(whenText(d.date)) + '</span></li>';
  }).join('') + '</ul></div>';
}
function classSelect(sel, name) {
  return '<select id="' + name + '" name="' + name + '" required><option value="" disabled' + (sel == null ? ' selected' : '') + '>Choose…</option>' +
    CLASSES.map(function (k) { return '<option value="' + esc(k.id) + '"' + (sel === k.id ? ' selected' : '') + '>' + esc(k.name || k.id) + '</option>'; }).join('') +
    '<option value="none"' + (sel === '' ? ' selected' : '') + '>None of these (I’ll switch skills on myself)</option></select>';
}
function classNewsBanner() {
  if (!ui.classNews || !ui.classNews.length) return '';
  var names = ui.classNews.map(function (id) { return SK[id].name; });
  var shown = names.length > 6 ? names.slice(0, 5).join('; ') + ' and ' + (names.length - 5) + ' more' : names.join('; ');
  return '<div class="banner update" role="status"><p><b>Your class has been taught ' + plural(names.length, 'new skill') + ', so ' + (names.length === 1 ? 'it’s' : 'they’re') + ' switched on:</b> ' + esc(shown) + '. ' + (names.length === 1 ? 'It’ll come up' : 'They’ll come up') + ' over the next few sessions.</p><button type="button" class="btn" data-action="classnews">Got it</button></div>';
}
function classPicker() {
  var k = myClass();
  if (!CLASSES.length) return '';
  var ce = classExam(), exam = '';
  if (k && ce) {
    var fmt = function (ymd) { return new Date(ymd + 'T00:00:00').toLocaleDateString(LOCALE, { month: 'long', year: 'numeric' }); };
    exam = ui.pickExam
      ? '<form data-form="exam" class="classform"><label for="exd">My exams start</label> <input type="date" id="exd" name="exd" value="' + esc(state.examDate || ce.date) + '"> <button class="btn primary" type="submit">Save</button> <button type="button" class="btn quiet" data-action="exam-cancel">Cancel</button>' +
        (state.examDate ? ' <button type="button" class="btn quiet" data-action="exam-reset">Use my class’s date</button>' : '') + '<p class="note">Only change this if your exams aren’t with this class (for example, you’re a year ahead).</p></form>'
      : '<p class="note">Exams: ' + esc(fmt(state.examDate || ce.date)) + (state.examDate ? ' (your own date)' : ' (your class’s date)') + ' <button type="button" class="btn quiet inline" data-action="pickexam">Change</button></p>';
  }
  if (!ui.pickClass) return '<p class="note">Class: ' + (k ? esc(k.name || k.id) : 'none chosen') + ' <button type="button" class="btn quiet inline" data-action="pickclass">Change</button></p>' + exam;
  return '<form data-form="class" class="classform"><label for="cls">Your class</label> ' + classSelect(state.classId, 'cls') +
    ' <button class="btn primary" type="submit">Save</button> <button type="button" class="btn quiet" data-action="pickclass-cancel">Cancel</button>' +
    '<p class="note">Changing class keeps all your progress. It switches on the skills your new class has been taught.</p></form>';
}

/* ---------- Describing a skill's place in the schedule ---------- */
function queueOrder() {
  return active().filter(function (s) { return S(s.id).st === 'pool'; }).sort(function (a, b) { return S(a.id).q - S(b.id).q; });
}
function statusText(id, order) {
  var s = S(id);
  if (s.locked) return 'Not taught yet';
  if (state.current && state.current.items.some(function (it) { return it.id === id; })) return 'In this session';
  if (s.st === 'review') {
    var d = s.due - state.session;
    if (!s.n) return 'Next session (just taught)';
    return d <= 0 ? 'Due now' : d === 1 ? 'Next session' : 'In ' + d + ' sessions';
  }
  var pos = order.findIndex(function (x) { return x.id === id; }) + 1;
  return (s.n ? 'Queue: ' : 'Not practised yet, queue: ') + pos + ' of ' + order.length;
}
function whyText(it) {
  var s = S(it.id);
  if (it.why === 'due') {
    if (!s.n) return { t: 'Just taught', c: 'new' };
    if (it.prev === 'again') return { t: 'Back from last time', c: 'again' };
    return { t: 'Back for review', c: 'soon' };
  }
  if (it.why === 'early') return { t: 'Early review', c: '' };
  if (it.why === 'chosen') return { t: 'You added this', c: '' };
  if (it.why === 'mix') return { t: s.n ? 'Mixed in' : 'Mixed in, first time', c: '' };
  return { t: s.n ? 'Next in the queue' : 'Next in the queue, first time', c: '' };
}
function refLine(r) {
  var bits = [];
  if (r.parts) bits.push('part' + (r.parts.indexOf(',') > -1 ? 's ' : ' ') + r.parts);
  if (r.marks) bits.push(r.marks + (r.of && r.of !== r.marks ? ' of ' + r.of : '') + ' marks');
  if (r.note) bits.push(r.note);
  return bits.join(', ');
}
function refLinks(r) {
  var so = sheetOf(r);
  if (so && so.sh) return '<div class="ref-links"><a href="' + esc(so.sh.url) + '" target="_blank" rel="noopener">Open the ' + esc(so.key) + ' sheet</a>' + (so.sh.sol ? ' · <a href="' + esc(so.sh.sol) + '" target="_blank" rel="noopener">Solutions</a>' : '') + '</div>';
  var p = r.paper && PAPERS[r.paper];
  var qp = r.url || (p && p.qp), ms = r.ms || (p && p.ms);
  if (!qp && !ms) return '';
  var a = [];
  if (qp) a.push('<a href="' + esc(qp) + '" target="_blank" rel="noopener">' + esc(TEXT.paperLink) + '</a>');
  if (ms) a.push('<a href="' + esc(ms) + '" target="_blank" rel="noopener">' + esc(TEXT.markLink) + '</a>');
  return '<div class="ref-links">' + a.join(' · ') + '</div>';
}
/* ---------- What was practised ---------- */
function otherText(o) { return (o.cat || 'Other practice') + (o.text ? ': ' + o.text : '') + ((o.n || 1) > 1 ? ' (×' + o.n + ')' : ''); }
function whatText(it) { var a = (it.refs || []).slice(); if (it.other) a.push(otherText(it.other)); return a.join('; '); }
function marksText(it) { var t = markTotals(it); return t ? t.s + '/' + t.of + ' marks' : ''; }
function slipsText(it) { return (it.slips || []).map(function (x) { return SLIP[x] ? SLIP[x].short || SLIP[x].label : x; }).join(', '); }
function extraText(it) { var a = []; if (marksText(it)) a.push(marksText(it)); if (slipsText(it)) a.push('slips: ' + slipsText(it)); return a.join('; '); }
function qCount(it) { return (it.refs ? it.refs.length : 0) + (it.other ? Math.max(1, +it.other.n || 1) : 0); }
function fmtShort(iso) { return new Date(iso).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' }); }
// Questions from the tracker's list that this student has already ticked for a skill: { questionId: date last done }.
function doneRefs(id) {
  var d = {};
  state.log.forEach(function (l) { l.items.forEach(function (it) { if (it.id === id) (it.refs || []).forEach(function (r) { d[r] = l.at; }); }); });
  return d;
}
// Every logged skill as one row, newest first.
function allRows() {
  var rows = [];
  state.log.forEach(function (l) {
    l.items.forEach(function (it) {
      var sk = SK[it.id]; if (!sk) return;
      rows.push({ at: l.at, where: l.extra ? 'Extra practice' : 'Session ' + l.n, extra: !!l.extra, sk: sk, r: it.r, it: it, q: qCount(it) });
    });
  });
  return rows.reverse();
}
// The question list on a card or in the Log practice box. `sel` holds what's ticked: { refs, other, last }.
// scope 'card' (key = card index), 'log' (key = skill id) or 'after' (suggestions after logging).
function refItem(r, on, attr, dkey, extra) {
  return '<button type="button" class="ref" data-action="pick" ' + attr + ' data-ref="' + esc(r.id) + '" aria-pressed="' + on + '" data-key="' + dkey + '">' +
    '<span class="tick" aria-hidden="true"></span><span class="line1"><span class="code">' + esc(r.id) + '</span> <span class="meta">' + esc(refLine(r)) + '</span>' + (extra || '') + '</span>' +
    (refSum(r) ? '<span class="sum">' + esc(refSum(r)) + '</span>' : '') + '</button>' + refLinks(r);
}
function refSum(r) {
  var so = sheetOf(r);
  if (!so || !so.sh) return r.summary || '';
  return 'Question ' + so.q + ' on the ' + so.sh.label + ' sheet' + (r.summary ? ' (' + r.summary.replace(/^[^,]+, (?=short|longer)/, '') + ')' : '');
}
function spreadTip() { return '<p class="spread">' + esc(TEXT.spreadTip) + '</p>'; }
function pickerHTML(sk, sel, scope, key) {
  var done = doneRefs(sk.id), cnt = qCount(sel), attr = 'data-scope="' + scope + '" data-k="' + esc(key) + '"';
  var all = visibleRefs(sk, sel.refs);
  var fresh = all.filter(function (r) { return !done[r.id]; });
  var sugId = fresh.length ? fresh[0].id : (all.length ? all[(S(sk.id).n || 0) % all.length].id : null);
  var ticked = sel.refs.slice(); if (sel.other) ticked.push('other');
  var tipAt = cnt >= 2 ? (ticked.indexOf(sel.last) > -1 ? sel.last : ticked[ticked.length - 1]) : null;
  // Show the next few questions not done yet (and anything ticked); the rest sit behind "Show all".
  var openKey = scope + ':' + key, showAll = !!(ui.allQs && ui.allQs[openKey]);
  var next = (papersOpen(sk) ? fresh.slice(0, TEXT.shownFirst) : fresh.filter(function (r) { return r.starter; })).map(function (r) { return r.id; });
  if (!next.length && sugId) next = [sugId];
  var list = showAll ? all : all.filter(function (r) { return next.indexOf(r.id) > -1 || sel.refs.indexOf(r.id) > -1; });
  var html = list.map(function (r, i) {
    var on = sel.refs.indexOf(r.id) > -1;
    var extra = (r.starter ? '<span class="starter">Starter</span>' : '') + (r.id === sugId && !on ? '<span class="sug">Try this one</span>' : '') + (done[r.id] ? '<span class="done-before">Done ' + esc(fmtShort(done[r.id])) + '</span>' : '');
    return '<li>' + refItem(r, on, attr, 'pk-' + scope + '-' + key + '-' + i, extra) + (on ? marksBox(r, sel, attr, 'mk-' + scope + '-' + key + '-' + i) : '') + (tipAt === r.id ? spreadTip() : '') + '</li>';
  }).join('');
  var nSt = starterRefs(sk).length, nDone = starterDone(sk), hidden = all.length - list.length;
  var head = '';
  if (nSt) head = '<p class="qprog">' + (papersOpen(sk)
    ? 'Starter questions done' + (all.some(function (r) { return r.kind === 'paper'; }) ? ', so past exam questions are now mixed in with the rest of the sheet.' + (TEXT.paperWhere ? ' ' + esc(TEXT.paperWhere) : '') : '.')
    : 'Starter questions: ' + nDone + ' of ' + nSt + ' done. Tick each one when you’ve done it to open past exam questions.') + ' Questions you’ve ticked before are remembered, so the card suggests ones you haven’t done.</p>';
  if (hidden > 0 || showAll) html += '<li><button type="button" class="btn quiet inline" data-action="allqs" data-q="' + esc(openKey) + '" data-key="aq-' + esc(openKey) + '">' + (showAll ? 'Show fewer questions' : 'Show all ' + all.length + ' questions (' + hidden + ' more)') + '</button></li>';
  var o = sel.other;
  html += '<li><button type="button" class="ref other" data-action="pick" ' + attr + ' data-ref="other" aria-pressed="' + !!o + '" data-key="pk-' + scope + '-' + key + '-o"><span class="tick" aria-hidden="true"></span><span class="line1">' + esc(TEXT.otherQuestion) + '</span></button>' +
    (o ? '<div class="other-form">' +
      '<label><span>Type of practice</span><select data-action="otherfield" data-f="cat" ' + attr + '><option value="">Choose…</option>' + PRACTICE_TYPES.map(function (c) { return '<option' + (o.cat === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select></label>' +
      '<label class="wide"><span>What you did</span><input type="text" maxlength="140" placeholder="' + esc(TEXT.otherPlaceholder) + '" value="' + esc(o.text) + '" data-action="otherfield" data-f="text" ' + attr + '></label>' +
      '<label class="num"><span>Questions</span><input type="number" min="1" max="50" value="' + (o.n || 1) + '" data-action="otherfield" data-f="n" ' + attr + '></label>' +
      '<div class="num"><span>Marks <small>(optional)</small></span><span class="frac"><input type="number" min="0" max="999" inputmode="numeric" aria-label="Marks scored" value="' + (isNum(o.mk) ? esc(o.mk) : '') + '" data-action="otherfield" data-f="mk" ' + attr + '><span aria-hidden="true">/</span><input type="number" min="1" max="999" inputmode="numeric" aria-label="Out of" value="' + (+o.of > 0 ? esc(o.of) : '') + '" data-action="otherfield" data-f="of" ' + attr + '></span></div></div>' : '') +
    (tipAt === 'other' ? spreadTip() : '') + '</li>';
  return head + '<ul class="refs">' + html + '</ul>';
}
function marksBox(r, sel, attr, dkey) {
  var x = (sel.marks || {})[r.id] || {};
  var of = r.marks ? '<b>' + r.marks + '</b>' : '<input type="number" min="1" max="99" inputmode="numeric" aria-label="Out of" value="' + (+x.of > 0 ? esc(x.of) : '') + '" data-action="mark" data-f="of" data-ref="' + esc(r.id) + '" ' + attr + ' data-key="' + dkey + '-of">';
  return '<div class="mk"><span>Marks</span><span class="frac"><input type="number" min="0" max="99" inputmode="numeric" aria-label="Marks scored" value="' + (isNum(x.s) ? esc(x.s) : '') + '" data-action="mark" data-f="s" data-ref="' + esc(r.id) + '" ' + attr + ' data-key="' + dkey + '-s"><span aria-hidden="true">/</span>' + of + '</span> <span class="note">optional</span></div>';
}
// Slip ticks and the rating buttons, shared by session cards and the Log practice box.
function slipsHTML(sel, attr, key) {
  return '<p class="rate-q">Any slips? <span class="note">Optional: tick any that cost you marks.</span></p><div class="slips" role="group" aria-label="Slips">' + SLIPS.map(function (x) {
    return '<button type="button" class="chip" data-action="slip" data-s="' + esc(x.id) + '" ' + attr + ' aria-pressed="' + (sel.slips.indexOf(x.id) > -1) + '" data-key="sl-' + key + '-' + esc(x.id) + '">' + esc(x.label) + '</button>';
  }).join('') + '</div>';
}
function suggestText(sel) {
  var t = markTotals(sel); if (!t) return '';
  return 'Your marks: ' + t.s + ' out of ' + t.of + ' (' + Math.round(100 * t.pct) + '%). Suggested: <b>' + esc(RATING[suggestRating(t)].word) + '</b>. You choose.';
}
function rateHTML(sel, rg, label, btn) {
  var sug = suggestRating(markTotals(sel));
  return '<p class="rate-q">How did it go?</p><p class="sugg" data-sg="' + rg + '">' + suggestText(sel) + '</p><div class="rate" data-rg="' + rg + '" role="group" aria-label="' + esc(label) + '">' +
    ['again', 'soon', 'good'].map(function (r) { return btn(r, sug === r ? ' suggest' : ''); }).join('') + '</div>';
}
// After typing a mark: update the suggestion in place, so nothing redraws under the cursor.
function refreshSuggest(rg, sel) {
  var p = document.querySelector('[data-sg="' + rg + '"]'); if (p) p.innerHTML = suggestText(sel);
  var sug = suggestRating(markTotals(sel));
  Array.prototype.forEach.call(document.querySelectorAll('[data-rg="' + rg + '"] button'), function (b) {
    b.classList.toggle('suggest', b.getAttribute('data-r') === sug);
  });
}
function refOf(id, ref) { var r = SK[id] && SK[id].refs.filter(function (x) { return x.id === ref; })[0]; return r && r.marks ? r.marks : null; }

/* ---------- Ask my AI (feature 2) ---------- */
function calcNote(sk) {
  if (sk.calc) return sk.calc;
  var no = 0, yes = 0;
  sk.refs.forEach(function (r) { var n = String(r.note || ''); if (/no calculator/i.test(n)) no++; else if (/calculator|GDC/i.test(n)) yes++; });
  return no && !yes ? 'not allowed' : yes && !no ? 'allowed (GDC)' : yes && no ? 'some questions without a calculator, some with (GDC)' : (COURSE.aiCalc || '');
}
function skillBrief(sk) {
  var lines = ['Skill: ' + sk.name, 'What I should be able to do: ' + sk.can];
  var pp = sk.refs.filter(function (r) { return r.kind === 'paper' && r.summary; }), refs = [];
  for (var i = 0; i < pp.length && refs.length < 4; i += Math.max(1, Math.floor(pp.length / 4))) refs.push(pp[i]);
  if (refs.length) {
    lines.push('The kind of exam questions on this skill (described, not quoted):');
    refs.forEach(function (r) { var bits = []; if (r.marks) bits.push(r.marks + ' marks'); if (r.note) bits.push(r.note);
      lines.push('- ' + r.summary + (bits.length ? ' (' + bits.join(', ') + ')' : '')); });
  }
  var c = calcNote(sk); if (c) lines.push('Calculator: ' + c + '.');
  if (sk.prompt) lines.push(sk.prompt);
  return lines.join('\n');
}
function aiPrompt(list, n) {
  var head = 'I’m a student studying ' + (COURSE.aiCourse || COURSE.title) + '. ' + (list.length === 1
    ? 'Write ' + n + ' exam-style practice questions on this skill.'
    : 'Write ' + n + ' exam-style practice questions on each of these ' + list.length + ' skills, in a mixed order rather than grouped by skill.');
  var rules = ['How to write them:',
    '- Make them like real exam questions: use the exam’s command terms (Write down, Find, Show that, Hence), split longer questions into parts, and show the marks for each part.',
    '- Start with a short question, then make them longer and harder.',
    '- Use new contexts and numbers. Don’t copy past exam questions.',
    '- Say what accuracy is wanted the way the exam does (for example, 3 significant figures).',
    '- Give me the questions only. Don’t show any answers or the markscheme until I ask.',
    '- When I ask, give a full markscheme with method and answer marks, the final answers, and the common mistakes to watch for. If I share my working, mark it against the markscheme.'];
  return head + '\n\n' + list.map(skillBrief).join('\n\n') + '\n\n' + rules.join('\n') + (COURSE.aiExtra ? '\n' + COURSE.aiExtra : '');
}
function aiBox(key) {
  if (!ui.ai || ui.ai.key !== key) return '';
  return '<div class="ai-box" role="status"><p><b>' + (ui.ai.copied ? 'Prompt copied.' : 'Copy this prompt.') + '</b> Paste it into your AI. ' + (ui.ai.tutor ? 'It works through the question with you a step at a time, then gives you a similar one to try.' : 'It gives you questions first and keeps the answers hidden until you ask.') + '</p>' +
    '<textarea class="copybox" readonly aria-label="Prompt for your AI" data-key="ai-text">' + esc(ui.ai.text) + '</textarea>' +
    '<button type="button" class="btn quiet" data-action="ai-close">Close</button></div>';
}
function tutorPrompt(sk, it) {
  var picked = (it && it.refs || []).filter(function (id) { return sk.refs.some(function (r) { return r.id === id; }); });
  var lines = ['I’m a student studying ' + (COURSE.aiCourse || COURSE.title) + '. Please tutor me on one question I’m working on, on this skill.', '', skillBrief(sk), '',
    'The question: ' + (picked.length ? picked.join(', ') + ' (I’ll paste it or add a photo).' : 'I’ll paste it or add a photo.'),
    '',
    'How to tutor me:',
    '- First ask me to show what I’ve tried, or where I got stuck. Don’t solve it for me.',
    '- Work out what I’m thinking. If I’ve made a mistake, find the misconception behind it and ask me a short question that shows me the problem, rather than just telling me.',
    '- Break the question into small steps, one at a time. Give a hint for the next step, wait for my answer, and check it before moving on.',
    '- If a step needs an earlier skill, check that skill with a quick question first.',
    '- Use the exam’s language and accuracy (for example, 3 significant figures) and say what earns the marks.',
    '- When I’ve finished, ask me to explain the method back in a sentence.',
    '- Then give me a similar question with new numbers and context, broken into parts that build up the same skills, for me to try on my own. Mark it when I share my working.'];
  return lines.join('\n') + (COURSE.aiExtra ? '\n' + COURSE.aiExtra : '');
}
function askAI(key, list, n, tutorItem, given) {
  var text = given || (tutorItem ? tutorPrompt(list[0], tutorItem) : aiPrompt(list, n));
  ui.ai = { key: key, text: text, copied: false, tutor: !!(tutorItem || given) };
  try {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(function () { if (ui.ai && ui.ai.key === key) { ui.ai.copied = true; render(); } }, function () {});
    }
  } catch (e) {}
}

function getSel(scope, k) {
  if (scope === 'card') return state.current && state.current.items[+k];
  if (scope === 'log') return ui.logDraft && ui.logDraft.id === k ? ui.logDraft : null;
  if (scope === 'after') { var l = ui.afterLog && state.log[ui.afterLog.i]; return l && l.items[0].id === k ? l.items[0] : null; }
  return null;
}
// After logging practice: a couple more questions on the same skill, ones not done before first.
function suggestAfter(id, it) {
  var done = doneRefs(id), left = visibleRefs(SK[id], it.refs).filter(function (r) { return it.refs.indexOf(r.id) < 0; });
  left.sort(function (a, b) { return (done[a.id] ? 1 : 0) - (done[b.id] ? 1 : 0) || (done[a.id] || '').localeCompare(done[b.id] || ''); });
  return left.slice(0, 2).map(function (r) { return r.id; });
}

/* ---------- UI state ---------- */
var ui = { view: state ? 'today' : 'setup', msg: '', confirmFinish: false, justDone: null, confirmRestore: null, confirmReset: false, showCopy: false, lastRated: null, filter: 'all', recTopic: '' };
try { var v = window.sessionStorage.getItem(KEY + ':view'); if (v && state && /^(today|skills|record|teacher)$/.test(v)) ui.view = v; } catch (e) {}
if (state && myClass()) { var news0 = applyClass(false); if (news0.length) ui.classNews = news0; }
function readSetLink() { var m = /^#set=([\w-]+)/.exec(location.hash || ''); if (m) { ui.setId = m[1]; if (state) ui.view = 'set'; } }
readSetLink();
window.addEventListener('hashchange', function () { readSetLink(); render(); window.scrollTo(0, 0); });
function go(view) { if (view !== 'set' && /^#set=/.test(location.hash)) { try { window.history.replaceState(null, '', location.pathname + location.search); } catch (e) {} } ui.view = view; ui.msg = ''; ui.logging = null; ui.logDraft = null; ui.afterLog = null; ui.confirmFinish = false; ui.showCopy = false; try { window.sessionStorage.setItem(KEY + ':view', view); } catch (e) {} render(); window.scrollTo(0, 0); }

/* ---------- Class question sets ---------- */
function classSets() {
  var k = myClass(); if (!k || !k.setData) return [];
  return (k.sets || []).map(function (x) { return k.setData[x.id]; }).filter(Boolean);
}
function setRec(id) { state.sets = state.sets || {}; return (state.sets[id] = state.sets[id] || { q: {} }); }
function setTotal(q) { return (q.parts || []).reduce(function (a, p) { return a + (+p.marks || 0); }, 0) || +q.marks || 0; }
function setProgress(d) { var r = (state.sets || {})[d.id], n = (d.questions || []).filter(function (q) { return r && r.q[q.n] && r.q[q.n].done; }).length; return n; }
function answersOpen(d) { return d.mode !== 'assess' || (d.answersFrom && todayISO() >= d.answersFrom); }
function fmtText(t) {
  return esc(t || '').replace(/_([^_\s][^_]*)_/g, '<i>$1</i>').replace(/\n/g, '<br>');
}
function untilText(d) { return d.until ? 'On the site until ' + new Date(d.until + 'T00:00:00').toLocaleDateString(LOCALE, { weekday: 'short', day: 'numeric', month: 'short' }) : ''; }
function setsBox() {
  var list = classSets(); if (!list.length) return '';
  return '<div class="coming sets"><h3>Questions from your teacher</h3><ul>' + list.map(function (d) {
    var nq = (d.questions || []).length, done = setProgress(d);
    return '<li><a href="#set=' + esc(d.id) + '"><b>' + esc(d.title) + '</b></a> <span class="note">' + plural(nq, 'question') + (done ? ', ' + done + ' done' : '') + '. ' + esc(untilText(d)) + '.</span></li>';
  }).join('') + '</ul><p class="note">These don’t change your session: come back to it any time.</p></div>';
}
function setQuestionHTML(d, q) {
  var r = setRec(d.id).q[q.n] || {}, open = answersOpen(d), tot = setTotal(q), id = esc(d.id), show = open && (r.done || d.mode === 'assess');
  var h = '<section class="setq" aria-labelledby="sq-' + esc(q.n) + '"><h3 id="sq-' + esc(q.n) + '">Question ' + esc(q.n) + (tot ? ' <span class="note">(' + tot + ' marks)</span>' : '') + '</h3>';
  if (q.text) h += '<p>' + fmtText(q.text) + '</p>';
  (q.data || []).forEach(function (x) { h += '<p class="setdata">' + (x.label ? '<b>' + fmtText(x.label) + '</b><br>' : '') + fmtText(x.values) + '</p>'; });
  if (q.table) h += '<div class="tablewrap"><table class="settable"><tbody>' + q.table.map(function (row) { return '<tr>' + row.map(function (c, i) { return i === 0 ? '<th scope="row">' + fmtText(String(c)) + '</th>' : '<td>' + fmtText(String(c)) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>';
  if (q.image) h += '<figure class="setimg"><img src="' + esc(new URL(q.image.src, d._url || location.href).href) + '" alt="' + esc(q.image.alt || '') + '" loading="lazy">' + (q.image.caption ? '<figcaption>' + fmtText(q.image.caption) + '</figcaption>' : '') + '</figure>';
  h += '<ol class="parts">' + (q.parts || []).map(function (p) {
    return '<li><span class="plabel">' + esc(p.label) + '</span><span class="ptext">' + fmtText(p.text) + (p.marks ? ' <span class="pm">[' + p.marks + ']</span>' : '') + '</span>' +
      (show && p.answer ? '<div class="ans"><b>Answer</b> ' + fmtText(p.answer) + '</div>' : '') + '</li>';
  }).join('') + '</ol>';
  if (d.mode === 'assess') {
    h += '<p><button type="button" class="ref slim" data-action="setdone" data-set="' + id + '" data-q="' + esc(q.n) + '" aria-pressed="' + !!r.done + '"><span class="tick" aria-hidden="true"></span> I’ve handed in a photo of my working for question ' + esc(q.n) + '</button></p>' +
      (open ? '' : '<p class="note">Answers come later' + (d.answersFrom ? ', from ' + esc(fmtShort(d.answersFrom)) : '') + '.</p>');
  } else {
    h += '<p><button type="button" class="ref slim" data-action="setdone" data-set="' + id + '" data-q="' + esc(q.n) + '" aria-pressed="' + !!r.done + '"><span class="tick" aria-hidden="true"></span> I’ve done question ' + esc(q.n) + ': show me the answers</button></p>';
  }
  if (r.done && tot) h += '<div class="mk"><span>My marks</span><span class="frac"><input type="number" min="0" max="' + tot + '" inputmode="numeric" aria-label="Marks scored" value="' + (isNum(r.mk) ? esc(r.mk) : '') + '" data-action="setmark" data-set="' + id + '" data-q="' + esc(q.n) + '" data-key="sm-' + id + '-' + esc(q.n) + '"><span aria-hidden="true">/</span><b>' + tot + '</b></span> <span class="note">optional</span></div>';
  h += '<p class="ai-line"><button type="button" class="btn quiet inline" data-action="set-tutor" data-set="' + id + '" data-q="' + esc(q.n) + '" data-key="st-' + id + '-' + esc(q.n) + '">Prompt for AI to tutor me on this question</button></p>' + aiBox('set-' + q.n);
  return h + '</section>';
}
function setTutorPrompt(d, q) {
  var lines = ['I’m a student studying ' + (COURSE.aiCourse || COURSE.title) + '. Please tutor me on this question from my teacher.', '', 'Question ' + q.n + (setTotal(q) ? ' (' + setTotal(q) + ' marks)' : '') + ':'];
  if (q.text) lines.push(q.text.replace(/_/g, ''));
  (q.data || []).forEach(function (x) { lines.push((x.label ? x.label + ' ' : '') + x.values); });
  if (q.table) q.table.forEach(function (row) { lines.push(row.join(' | ').replace(/_/g, '')); });
  if (q.image) lines.push('(There is a graph: ' + (q.image.alt || 'see the question') + ' I’ll add a photo of it.)');
  (q.parts || []).forEach(function (p) { lines.push(p.label + ' ' + p.text.replace(/_/g, '') + (p.marks ? ' [' + p.marks + ']' : '')); });
  lines.push('', 'How to tutor me:',
    '- First ask me to show what I’ve tried, or where I got stuck. Don’t solve it for me.',
    '- If I’ve made a mistake, find the misconception behind it and ask me a short question that shows me the problem.',
    '- Break each part into small steps, one at a time. Give a hint for the next step, wait for my answer, and check it before moving on.',
    '- Use the exam’s language and accuracy (for example, 3 significant figures) and say what earns the marks.',
    '- When I’ve finished, ask me to explain the method back in a sentence, then give me a similar question with new numbers to try on my own.');
  if (d.mode === 'assess' && !answersOpen(d)) lines.push('- This question is for assessment: don’t give me the final answers, only hints.');
  return lines.join('\n') + (COURSE.aiExtra ? '\n' + COURSE.aiExtra : '');
}
function viewSet() {
  var k = myClass(), d = k && k.setData && k.setData[ui.setId];
  var back = '<p><button type="button" class="btn quiet" data-action="go" data-view="today">← Back to Today</button></p>';
  if (!d) {
    var owner = CLASSES.filter(function (c) { return (c.sets || []).some(function (x) { return x.id === ui.setId; }); })[0];
    var why = owner && owner !== k ? 'This set is for ' + esc(owner.name || owner.id) + '. If that’s your class, choose it under “Class” at the bottom of the page.'
      : owner ? 'This set isn’t on the site at the moment.' : 'This set isn’t on the site any more, or the link is wrong.';
    return '<div class="start">' + back + '<h2>Questions from your teacher</h2><p>' + why + '</p></div>';
  }
  var nq = (d.questions || []).length, done = setProgress(d);
  var how = d.mode === 'assess'
    ? 'This set is to check how you’re going. Do it on paper, photograph your working and hand it in on Teams, then tick each question. Answers come later.'
    : 'Do each question on paper first. When you tick a question, its answers show so you can mark your work.';
  return '<div class="setview">' + back + '<h2>' + esc(d.title) + '</h2><p class="note">' + esc(untilText(d)) + '. ' + done + ' of ' + plural(nq, 'question') + ' done. Your session isn’t affected.</p>' +
    (d.intro ? '<p>' + fmtText(d.intro) + '</p>' : '') + '<p>' + how + '</p>' +
    (d.questions || []).map(function (q) { return setQuestionHTML(d, q); }).join('') + back + '</div>';
}

/* ---------- Views ---------- */
function header() {
  var k = myClass(), who = state ? esc(state.name) + ', ' + esc(k ? k.name || k.id : COURSE.title) : esc(COURSE.title);
  var tabs = state ? '<nav class="tabs" aria-label="Sections">' + [['today', 'Today'], ['skills', 'All skills'], ['record', 'My practice'], ['teacher', 'Show my teacher']].map(function (t) {
    return '<button type="button" data-action="go" data-view="' + t[0] + '"' + (ui.view === t[0] ? ' aria-current="page"' : '') + '>' + t[1] + '</button>';
  }).join('') + '</nav>' : '';
  return '<header class="top"><div><h1>' + esc(COURSE.appTitle || 'Retrieval practice') + '</h1><p class="who">' + who + '</p></div>' + tabs + '</header>' +
    (!storageOK ? '<p class="banner" role="alert">This browser isn’t saving your progress. Use <b>Download backup</b> at the bottom of the page after each session, or open this file in Chrome or Edge.</p>' : '') +
    (state && state.seenVersion !== ENGINE_VERSION ? '<div class="banner update" role="status"><p><b>This tracker has been updated, and your progress has carried over.</b> ' + esc(WHATS_NEW) + '</p><button type="button" class="btn" data-action="seenupdate">Got it</button></div>' : '') +
    (COURSE.draft ? '<p class="banner" role="note"><b>Preview only.</b> ' + esc(COURSE.draft === true ? 'This course is still being built. Don’t start using it yet: progress made here won’t carry over.' : COURSE.draft) + '</p>' : '') +
    (state ? classNewsBanner() : '') +
    (state && CLASSES.length && typeof state.classId !== 'string' && ui.view !== 'setup' ? '<form data-form="class" class="banner classform" role="status"><p><b>Which class are you in?</b> Your tracker will switch on the skills your class has been taught and show your test dates.</p><label for="cls0" class="sr">Your class</label>' + classSelect(null, 'cls0') + ' <button class="btn primary" type="submit">Save</button></form>' : '');
}

function viewSetup() {
  return '<div class="start"><h2>Set up your tracker</h2>' +
    '<p>This tracker keeps track of which ' + esc(COURSE.title) + ' skills you’ve practised and when each one should come back. Everything stays in this browser on this device: nothing is sent anywhere.</p>' +
    '<ol><li>Each session gives you ' + CFG.sessionSize + ' skills. You can add more if you have time.</li>' +
    '<li>' + esc(TEXT.doOne) + '</li>' +
    '<li>Rate how it went. Skills you found hard come back sooner.</li></ol>' +
    '<form data-form="setup"><div class="field"><label for="nm">Your name</label><input id="nm" name="nm" autocomplete="name" required maxlength="60"></div>' +
    (CLASSES.length ? '<div class="field"><label for="cl">Your class</label>' + classSelect(null, 'cl') + '</div>' : '') +
    '<button class="btn primary" type="submit">Start tracking</button></form>' +
    '<p class="note" style="margin-top:18px">Already have a backup file, or moving from the tracker file your teacher gave you? Click <b>Download backup</b> in your old file first, then <button type="button" class="btn quiet" data-action="restore">Restore from backup</button></p>' +
    (ui.confirmRestore ? restoreConfirm() : '') + '<p class="status" role="status">' + esc(ui.msg) + '</p></div>';
}

function viewToday() {
  var cur = state.current;
  if (!cur) return viewStart();
  var rated = cur.items.filter(function (it) { return it.rating; }).length;
  var html = '<div class="session-head"><h2>Session ' + cur.n + '</h2>' +
    '<p>Do at least one question for each skill, tick what you did, then rate how it went. Started ' + relDay(cur.startedAt) + '. ' + rated + ' of ' + cur.items.length + ' rated.</p>' +
    '<p><button type="button" class="btn" data-action="ai-session" data-key="ai-session">Prompt for AI to generate more questions on this session</button></p>' + aiBox('session') + '</div>';
  html += '<div class="deck">' + cur.items.map(cardHTML).join('') + '</div>';
  var canAdd = true, thin = cur.items.length >= CFG.thinWarning;
  var waiting = active().filter(function (sk) { return S(sk.id).st === 'review' && S(sk.id).due <= cur.n && !cur.items.some(function (it) { return it.id === sk.id; }); }).length;
  html += '<div class="session-foot"><div class="left">' +
    (canAdd ? '<button type="button" class="btn" data-action="add">Add another skill</button>' : '') +
    '<span class="note">' + plural(cur.items.length, 'skill') + ' in this session.' + (waiting && !thin ? ' ' + plural(waiting, 'more skill is', 'more skills are') + ' due for review, so adding one will catch you up.' : '') + '</span></div>' +
    '<button type="button" class="btn primary" data-action="finish"' + (rated ? '' : ' disabled') + '>Finish session</button></div>';
  if (thin) html += '<p class="banner thin">' + plural(cur.items.length, 'skill') + ' is a lot for one session. A few questions done properly beat many rushed ones, so think about finishing here and starting a fresh session next time.</p>';
  html += '<p class="note">Practised a skill somewhere else, like in class or for homework? Log it in <button type="button" class="btn quiet inline" data-action="go" data-view="skills">All skills</button>.</p>';
  if (ui.confirmFinish) {
    var left = cur.items.length - rated;
    html += '<div class="confirm" role="alert"><p>' + plural(left, 'skill isn’t', 'skills aren’t') + ' rated yet. If you finish now ' + (left === 1 ? 'it' : 'they') + ' will be logged as skipped and stay where ' + (left === 1 ? 'it is' : 'they are') + '.</p>' +
      '<button type="button" class="btn" data-action="finish-cancel">Keep going</button><button type="button" class="btn primary" data-action="finish-yes">Finish anyway</button></div>';
  }
  html += recentBox();
  html += '<p class="status" role="status">' + esc(ui.msg) + '</p>' + howItWorks();
  return html;
}

function cardHTML(it, idx) {
  var sk = SK[it.id], why = whyText(it);
  var refs = pickerHTML(sk, it, 'card', idx);
  var sheets = sk.sheets.length ? '<p class="sheets">' + esc(TEXT.linksLabel) + ': ' + sk.sheets.map(function (sh) {
    return '<a href="' + esc(sh.url) + '" target="_blank" rel="noopener">' + esc(sh.label) + '</a>' + (sh.sol ? ' (<a href="' + esc(sh.sol) + '" target="_blank" rel="noopener">solutions</a>)' : '');
  }).join('; ') + '</p>' : '';
  var rate = rateHTML(it, 'card-' + idx, 'How did ' + sk.name + ' go?', function (r, extra) {
    return '<button type="button" class="' + r + extra + '" data-action="rate" data-i="' + idx + '" data-r="' + r + '" aria-pressed="' + (it.rating === r) + '" data-key="rate-' + idx + '-' + r + '"><b>' + RATING[r].word + '</b><span>' + RATING[r].next + '</span></button>';
  });
  var removable = idx >= CFG.sessionSize && !it.rating;
  return '<article class="card' + (ui.lastRated === idx ? ' just-rated' : '') + '" aria-labelledby="sk-' + idx + '">' +
    '<div class="card-head"><span>' + esc(TOPIC[sk.topic].name) + '</span><span class="why ' + why.c + '">' + esc(why.t) + '</span></div>' +
    '<div class="card-body">' +
    (removable ? '<button type="button" class="btn quiet x" data-action="remove" data-i="' + idx + '" aria-label="Remove ' + esc(sk.name) + ' from this session">Remove</button>' : '') +
    '<h3 id="sk-' + idx + '">' + esc(sk.name) + (sk.tier === 1 ? '<span class="core">' + esc(TIER[1]) + ' skill</span>' : '') + '</h3>' +
    '<p class="can">' + esc(sk.can) + '</p>' +
    '<p class="label">' + esc(TEXT.pickLabel) + '</p>' + refs + sheets +
    '<p class="ai-line"><button type="button" class="btn quiet inline" data-action="ai-tutor" data-i="' + idx + '" data-key="ait-' + idx + '">Prompt for AI to tutor me</button>' +
    '<button type="button" class="btn quiet inline" data-action="ai" data-i="' + idx + '" data-key="ai-' + idx + '">Prompt for AI to generate more questions</button></p>' + aiBox('card-' + idx) +
    slipsHTML(it, 'data-scope="card" data-k="' + idx + '"', 'card-' + idx) + rate +
    '</div></article>';
}

function viewStart() {
  var n = state.session, html = '<div class="start">';
  if (ui.justDone) {
    var c = ui.justDone.counts;
    html += '<h2>Session ' + ui.justDone.n + ' done</h2><ul class="done-list">' +
      (c.again ? '<li><span class="dot again"></span>' + plural(c.again, 'skill comes', 'skills come') + ' back next session.</li>' : '') +
      (c.soon ? '<li><span class="dot soon"></span>' + plural(c.soon, 'skill comes', 'skills come') + ' back in ' + CFG.decentGap[0] + '–' + CFG.decentGap[1] + ' sessions.</li>' : '') +
      (c.good ? '<li><span class="dot good"></span>' + plural(c.good, 'skill goes', 'skills go') + ' to the back of the queue.</li>' : '') +
      (c.skipped ? '<li><span class="dot"></span>' + plural(c.skipped, 'skill was', 'skills were') + ' skipped and stay where they were.</li>' : '') +
      '</ul><p>Start the next one whenever you’re ready, or come back later.</p>';
  } else if (!sessionsOnly().length) {
    html += '<h2>Ready for your first session</h2><p>You’ll get ' + CFG.sessionSize + ' skills to practise. ' + esc(TIER[1]) + ' skills come up first, with others mixed in.</p>';
  } else {
    var all = sessionsOnly(), last = all[all.length - 1] || state.log[state.log.length - 1];
    html += '<h2>Ready for session ' + n + '</h2><p>Your last ' + (last.extra ? 'practice' : 'session') + ' was ' + relDay(last.at) + ' (' + fmtDay(last.at) + ').' + dueSummary() + '</p>';
  }
  if (!active().length) html += '<p><b>Every skill is switched off.</b> Go to <button type="button" class="btn quiet" data-action="go" data-view="skills">All skills</button> and switch on the topics you’ve been taught.</p>';
  html += '<button type="button" class="btn primary" data-action="start"' + (active().length ? '' : ' disabled') + '>Start session ' + n + '</button>' + setsBox() + comingUp() + recentBox() + '<p class="status" role="status">' + esc(ui.msg) + '</p></div>' + howItWorks();
  return html;
}
function dueSummary() {
  var n = state.session, due = active().filter(function (s) { return S(s.id).st === 'review' && S(s.id).due <= n; }).length;
  return due ? ' ' + plural(due, 'skill is', 'skills are') + ' due for review.' : '';
}
function howItWorks() {
  var d = recentDate();
  return '<details class="how"><summary>How the schedule works</summary><div><ul>' +
    '<li><b>Did poorly</b>: the skill comes back next session.</li>' +
    '<li><b>Did decently</b>: it comes back in ' + CFG.decentGap[0] + ' to ' + CFG.decentGap[1] + ' sessions.</li>' +
    '<li><b>Did very well</b>: it goes to the back of the queue of all your skills.</li>' +
    '<li>Skills due for review fill the session first: ones you did poorly on (and ones just taught) before the rest, then the most overdue.</li>' +
    '<li>Every session keeps at least one slot for a skill from the queue, alternating between the skill at the front of the queue and one mixed in at random. The queue starts with ' + esc(CORE) + ' skills, and ' + esc(CORE) + ' skills are more likely to be mixed in.</li>' +
    '<li>Where possible, each skill in a session comes from a different topic.</li>' +
    '<li>Skills your class hasn’t been taught yet are switched off. Switch them on in <b>All skills</b> when your teacher says, one skill or a whole topic at a time, and they’ll come up over the next few sessions.</li>' +
    '<li><b>Switch all on</b> puts any skills you haven’t practised into your queue, ' + esc(CORE) + ' skills first. <b>Switch all off</b> keeps your progress, so nothing is lost.</li>' +
    (RECENT ? '<li>Questions from the newest papers are kept back' + (d ? ' until ' + esc(d.toLocaleDateString(LOCALE, { day: 'numeric', month: 'long', year: 'numeric' })) : '') + ', so you still have unseen ones for final revision. Older questions are listed first. You can use the newest ones sooner with the box on the Today page.</li>' : '') +
    '</ul>' + (COURSE.papersNote ? '<p>' + esc(COURSE.papersNote) + '</p>' : '') + (COURSE.credit ? '<p>' + esc(COURSE.credit) + '</p>' : '') + '</div></details>';
}

function viewSkills() {
  var order = queueOrder();
  var html = '<p class="skills-intro">Every skill in the course and where it sits in your schedule. Switch on skills as you’re taught them. You can add a skill to today’s session, or log practice you did somewhere else, like in class or for homework.</p>';
  html += '<div class="filters" role="group" aria-label="Show">' + [['all', 'All skills'], ['taught', 'Taught only'], ['locked', 'Not taught yet']].map(function (f) {
    return '<label><input type="radio" name="flt" data-action="filter" value="' + f[0] + '"' + (ui.filter === f[0] ? ' checked' : '') + '> ' + f[1] + '</label>';
  }).join('') + '</div>';
  var nOn = active().length, nAll = COURSE.skills.length;
  html += '<div class="bulk"><span class="note">' + nOn + ' of ' + nAll + ' skills switched on.</span>' +
    (nOn < nAll ? '<button type="button" class="btn" data-action="bulk" data-on="1">Switch all on</button>' : '') +
    (nOn > 0 ? '<button type="button" class="btn" data-action="bulk" data-on="0">Switch all off</button>' : '') + '</div>' + recentBox();
  var cur = state.current;
  COURSE.topics.forEach(function (t) {
    var inTopic = COURSE.skills.filter(function (s) { return s.topic === t.id; });
    var list = inTopic.filter(function (s) {
      return ui.filter === 'all' || (ui.filter === 'taught' ? !S(s.id).locked : S(s.id).locked);
    });
    if (!list.length) return;
    var anyOff = inTopic.some(function (s) { return S(s.id).locked; }), anyOn = inTopic.some(function (s) { return !S(s.id).locked; });
    html += '<section class="topic"><div class="topic-head"><h3>' + esc(t.name) + '</h3><span class="acts">' +
      (anyOff ? '<button type="button" class="btn quiet" data-action="bulk" data-topic="' + esc(t.id) + '" data-on="1" data-key="bt1-' + esc(t.id) + '">Switch topic on</button>' : '') +
      (anyOn ? '<button type="button" class="btn quiet" data-action="bulk" data-topic="' + esc(t.id) + '" data-on="0" data-key="bt0-' + esc(t.id) + '">Switch topic off</button>' : '') +
      '</span></div><div class="rows">' + list.map(function (sk) {
      var s = S(sk.id), inSession = cur && cur.items.some(function (it) { return it.id === sk.id; });
      var last = s.last ? '<span class="dot ' + s.last.r + '"></span>' + esc(RATING[s.last.r].word) + ', ' + relDay(s.last.at) : (s.locked ? '' : '<span class="dot"></span>Not rated yet');
      return '<div class="row' + (s.locked ? ' locked' : '') + '"><div><div class="nm">' + esc(sk.name) + '<small>' + esc(TIER[sk.tier]) + (sk.note ? ', ' + esc(sk.note) : '') + '</small></div><div class="cd">' + esc(sk.can) + '</div></div>' +
        '<div class="st">' + esc(statusText(sk.id, order)) + (s.n ? '<br>Practised ' + plural(s.n, 'time') : '') + '</div>' +
        '<div class="last">' + last + '</div>' +
        '<div class="acts"><label class="switch"><input type="checkbox" data-action="taught" data-id="' + sk.id + '"' + (s.locked ? '' : ' checked') + ' data-key="t-' + sk.id + '"> Taught</label>' +
        (!s.locked && !inSession ? '<button type="button" class="btn quiet" data-action="addskill" data-id="' + sk.id + '" data-key="a-' + sk.id + '">Add to today</button>' +
          '<button type="button" class="btn quiet" data-action="logopen" data-id="' + sk.id + '" data-key="l-' + sk.id + '" aria-expanded="' + (ui.logging === sk.id) + '">Log practice</button>' : '') + '</div>' +
        (ui.logging === sk.id && ui.logDraft && !s.locked && !inSession ? '<div class="logbox"><p class="label">What did you practise? ' + esc(TEXT.pickLabel) + '.</p>' + pickerHTML(sk, ui.logDraft, 'log', sk.id) +
          slipsHTML(ui.logDraft, 'data-scope="log" data-k="' + esc(sk.id) + '"', 'log-' + sk.id) +
          rateHTML(ui.logDraft, 'log-' + sk.id, 'How did ' + sk.name + ' go?', function (r, extra) {
          return '<button type="button" class="' + r + extra + '" data-action="lograte" data-id="' + sk.id + '" data-r="' + r + '" data-key="lr-' + sk.id + '-' + r + '"><b>' + RATING[r].word + '</b><span>' + RATING[r].next + '</span></button>';
        }) + '<button type="button" class="btn quiet cancel" data-action="logcancel">Cancel</button></div>' : '') +
        (ui.afterLog && ui.afterLog.id === sk.id ? afterLogHTML(sk) : '') + '</div>';
    }).join('') + '</div></section>';
  });
  return html + '<p class="status" role="status">' + esc(ui.msg) + '</p>';
}

function afterLogHTML(sk) {
  var a = ui.afterLog, l = state.log[a.i]; if (!l) return '';
  var it = l.items[0], attr = 'data-scope="after" data-k="' + esc(sk.id) + '"';
  var sug = a.sug.map(function (id) { return sk.refs.filter(function (r) { return r.id === id; })[0]; }).filter(Boolean);
  var tickedSug = sug.filter(function (r) { return it.refs.indexOf(r.id) > -1; });
  var tipAt = tickedSug.length ? (tickedSug.some(function (r) { return r.id === it.last; }) ? it.last : tickedSug[tickedSug.length - 1].id) : null;
  var what = whatText(it);
  return '<div class="after" tabindex="-1" data-key="after-' + esc(sk.id) + '"><p><b>Logged:</b> ' + esc(sk.name) + ', ' + esc(RATING[it.r].word.toLowerCase()) + (what ? ' (' + esc(what) + ')' : '') + '. ' + esc(a.next) + '</p>' +
    (sug.length ? '<p class="label">Got time for a couple more? Tick any you do.</p><ul class="refs">' + sug.map(function (r, i) {
      return '<li>' + refItem(r, it.refs.indexOf(r.id) > -1, attr, 'as-' + sk.id + '-' + i) + (tipAt === r.id ? spreadTip() : '') + '</li>';
    }).join('') + '</ul>' : '<p>You’ve done every question listed for this skill. Next time, try a skill from a different topic.</p>') +
    '<button type="button" class="btn" data-action="afterdone" data-key="ad-' + esc(sk.id) + '">Done</button></div>';
}

/* ---------- Show my teacher, at a glance (feature 5) ---------- */
// Every rating of a skill, oldest first: { r, at, t } (t = marks totals, if typed).
function history(id) {
  var h = [];
  state.log.forEach(function (l) { l.items.forEach(function (it) { if (it.id === id && it.r) h.push({ r: it.r, at: l.at, t: markTotals(it) }); }); });
  return h;
}
// Why a skill needs more practice, or '' if it doesn't.
function weakReason(id) {
  if (S(id).locked) return '';
  var h = history(id); if (!h.length) return '';
  var last = h[h.length - 1], last3 = h.slice(-3), poor = last3.filter(function (x) { return x.r === 'again'; }).length;
  if (last.r === 'again') return poor >= 2 ? 'did poorly ' + poor + ' of the last ' + last3.length + ' times' : 'did poorly last time';
  if (poor >= 2) return 'did poorly ' + poor + ' of the last 3 times';
  if (last.t && last.t.pct < 0.5) return 'under half marks last time';
  return '';
}
function goingWell(id) {
  if (S(id).locked || weakReason(id)) return false;
  var h = history(id), last = h[h.length - 1];
  return !!last && (last.r === 'good' || (last.r === 'soon' && last.t && last.t.pct >= 0.85));
}
function keyFirst(a, b) { return (a.tier - b.tier) || (S(b.id).last.n - S(a.id).last.n); }
function sinceISO() { return state.teacherSince || ''; }
function inWindow(at) { var d = sinceISO(); return d ? localDate(at) >= d : daysAgo(at) < 30; }
function windowText() { var d = sinceISO(); return d ? 'since ' + new Date(d + 'T00:00:00').toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' }) : 'in the last 30 days'; }
function slipCounts(inWin) {
  var c = {};
  state.log.forEach(function (l) { if (inWin && !inWindow(l.at)) return; l.items.forEach(function (it) { (it.slips || []).forEach(function (x) { c[x] = (c[x] || 0) + 1; }); }); });
  return SLIPS.filter(function (x) { return c[x.id]; }).map(function (x) { return { id: x.id, short: x.short || x.label, label: x.label, n: c[x.id] }; }).sort(function (a, b) { return b.n - a.n; });
}
function windowStats() {
  var rows = allRows().filter(function (x) { return inWindow(x.at); }), s = 0, of = 0, ids = {};
  rows.forEach(function (x) { var t = markTotals(x.it); if (t) { s += t.s; of += t.of; } if (x.r) ids[x.sk.id] = true; });
  return { sessions: sessionsOnly().filter(function (l) { return inWindow(l.at); }).length, extra: state.log.filter(function (l) { return l.extra && inWindow(l.at); }).length,
    q: rows.reduce(function (a, x) { return a + x.q; }, 0), skills: Object.keys(ids).length, s: s, of: of };
}
function glanceHTML() {
  var tag = function (sk) { return sk.tier === 1 ? '<span class="core">' + esc(TIER[1]) + '</span>' : ''; };
  var well = COURSE.skills.filter(function (sk) { return goingWell(sk.id); }).sort(keyFirst);
  var weak = COURSE.skills.filter(function (sk) { return weakReason(sk.id); }).sort(keyFirst);
  var shownWell = well.slice(0, 10);
  var w = shownWell.map(function (sk) { return '<li><span class="dot good"></span><span class="nm-g">' + esc(sk.name) + tag(sk) + '</span><span class="when">' + esc(relDay(S(sk.id).last.at)) + '</span></li>'; }).join('');
  var k = weak.map(function (sk) { return '<li><span class="dot again"></span><span class="nm-g">' + esc(sk.name) + tag(sk) + '</span><span class="why-weak">' + esc(weakReason(sk.id)) + ', ' + esc(relDay(S(sk.id).last.at)) + '</span></li>'; }).join('');
  var slips = slipCounts(true), st = windowStats();
  var since = '<form class="since" data-form="since"><label for="since">Show practice since</label> <input type="date" id="since" name="since" value="' + esc(sinceISO()) + '" max="' + todayISO() + '"> <button type="submit" class="btn quiet">Show</button>' +
    (sinceISO() ? ' <button type="button" class="btn quiet" data-action="since-clear">Last 30 days</button>' : '') + '</form>';
  var lede = '<p class="t-lede"><b>' + esc(windowText().replace(/^./, function (c) { return c.toUpperCase(); })) + ':</b> ' + plural(st.sessions, 'session') + (st.extra ? ' and ' + plural(st.extra, 'extra practice log', 'extra practice logs') : '') + ', ' + plural(st.q, 'question') + ', ' + plural(st.skills, 'skill') + ' practised' +
    (st.of ? ', ' + st.s + ' of ' + st.of + ' marks (' + Math.round(100 * st.s / st.of) + '%) where marks were recorded' : '') + '.</p>';
  return since + lede + '<div class="glance"><div class="glance-main">' +
    '<div class="panel well"><h3>Going well</h3><p>Skills I last did very well on' + (well.some(function (x) { return x.tier === 1; }) ? ', ' + esc(CORE) + ' skills first' : '') + '.</p>' + (w ? '<ul class="plain">' + w + '</ul>' + (well.length > 10 ? '<p class="note">and ' + (well.length - 10) + ' more.</p>' : '') : '<p class="empty">None yet. Keep going!</p>') + '</div>' +
    '<div class="panel weak"><h3>Needs more practice</h3><p>Skills I did poorly on recently, ' + esc(CORE) + ' skills first.</p>' + (k ? '<ul class="plain">' + k + '</ul>' : '<p class="empty">None right now.</p>') + '</div></div>' +
    '<aside class="panel slip-panel"><h3>Slip reminders</h3><p>Slips I ticked ' + esc(windowText()) + '.</p>' + (slips.length ? '<ul class="plain">' + slips.map(function (x) { return '<li><b>' + esc(x.short) + '</b> ×' + x.n + '</li>'; }).join('') + '</ul>' : '<p class="empty">None ticked.</p>') + '</aside></div>';
}

function teacherSets() {
  var k = myClass(), list = classSets(), rec = state.sets || {};
  if (!list.length) return '';
  return '<div class="t-sets"><h3>Questions from your teacher</h3><ul>' + list.map(function (d) {
    var r = rec[d.id] || { q: {} };
    var bits = (d.questions || []).map(function (q) { var x = r.q[q.n]; return 'Q' + q.n + ': ' + (x && x.done ? (d.mode === 'assess' ? 'handed in' : 'done') + (isNum(x.mk) ? ', ' + x.mk + '/' + setTotal(q) : '') : 'not yet'); });
    return '<li><b>' + esc(d.title) + '</b>: ' + esc(bits.join('; ')) + '</li>';
  }).join('') + '</ul></div>';
}
function viewTeacher() {
  var log = sessionsOnly(), name = esc(state.name), extras = state.log.filter(function (l) { return l.extra && daysAgo(l.at) < 14; }).length;
  var last = log[log.length - 1];
  var recent = log.filter(function (l) { return daysAgo(l.at) < 14; }).length;
  var practised = COURSE.skills.filter(function (s) { return S(s.id).n; }).length;
  var taught = active().length;
  var html = '<div class="t-head"><h2>' + name + '’s practice record</h2></div>' + glanceHTML() + teacherSets() + '<h3 class="detail-h">The detail</h3>';
  if (!log.length) {
    html += '<p class="t-lede">No sessions finished yet.' + (state.current ? ' Session 1 is in progress.' : '') + '</p>';
  } else {
    html += '<p class="t-lede">' + plural(log.length, 'session') + ' finished. The last one was ' + relDay(last.at) + ' (' + fmtDay(last.at, true) + '), and ' + plural(recent, 'session was', 'sessions were') + ' in the last 14 days. ' +
      practised + ' of ' + taught + ' taught skills practised at least once.' + (extras ? ' ' + plural(extras, 'skill was', 'skills were') + ' also logged as extra practice in the last 14 days.' : '') +
      ' ' + plural(questions14(), 'question') + ' ticked or logged in the last 14 days.</p>';
  }
  var spot = COURSE.skills.filter(function (s) { var L = S(s.id).last; return L && L.r === 'good' && daysAgo(L.at) <= CFG.spotCheckDays; })
    .sort(function (a, b) { return S(b.id).last.n - S(a.id).last.n; });
  var li = function (s) { return '<li><span class="dot ' + S(s.id).last.r + '"></span>' + esc(s.name) + '<span class="when">' + esc(relDay(S(s.id).last.at)) + '</span></li>'; };
  html += '<div class="t-cols"><div class="panel"><h3>Quiz me on these</h3><p>Skills I rated ‘did very well’ in the last ' + Math.round(CFG.spotCheckDays / 7) + ' weeks.</p>' +
    (spot.length ? '<ul class="plain">' + spot.map(li).join('') + '</ul>' : '<p class="empty">None yet.</p>') + '</div></div>';

  html += '<section class="block"><h3>Every skill</h3><div class="legend">' +
    '<span><span class="dot good"></span>Very well</span><span><span class="dot soon"></span>Decently</span><span><span class="dot again"></span>Poorly</span>' +
    '<span><span class="dot"></span>Not practised</span><span><span class="dot locked"></span>Not taught yet</span><span>Latest rating shown, ×n = times practised</span></div><div class="map">' +
    COURSE.topics.map(function (t) {
      return '<div class="panel"><h4>' + esc(t.name) + '</h4><ul>' + COURSE.skills.filter(function (s) { return s.topic === t.id; }).map(function (sk) {
        var s = S(sk.id), cls = s.locked ? 'locked' : (s.last ? s.last.r : '');
        return '<li class="' + (s.locked ? 'locked' : '') + '"><span class="dot ' + cls + '"></span>' + esc(sk.name) + '<span class="n">' + (s.n ? '×' + s.n : '') + '</span></li>';
      }).join('') + '</ul></div>';
    }).join('') + '</div></section>';

  var full = state.log;
  html += '<section class="block"><h3>Practice log</h3>' + (full.length ? '<div class="log">' + full.slice().reverse().slice(0, ui.allLog ? full.length : 15).map(function (l) {
    return '<div class="entry"><h4>' + (l.extra ? 'Extra practice, logged outside a session' : 'Session ' + l.n) + '<span>' + esc(fmtDay(l.at)) + '</span></h4><ul>' + l.items.map(function (it) {
      var sk = SK[it.id]; if (!sk) return '';
      return '<li><span class="dot ' + (it.r || '') + '"></span>' + esc(sk.name) + ': ' + (it.r ? esc(RATING[it.r].word.toLowerCase()) : 'skipped') + (whatText(it) ? ' <span class="q">' + esc(whatText(it)) + '</span>' : '') + (extraText(it) ? ' <span class="q">' + esc(extraText(it)) + '</span>' : '') + '</li>';
    }).join('') + '</ul></div>';
  }).join('') + '</div>' + (full.length > 15 && !ui.allLog ? '<p><button type="button" class="btn quiet" data-action="alllog">Show all ' + full.length + ' entries</button></p>' : '') : '<p class="empty">Nothing logged yet.</p>') + '</section>';

  html += '<section class="block"><h3>Send a summary</h3><p class="note">Copy a short text summary to paste into an email or message to your teacher.</p>' +
    '<button type="button" class="btn" data-action="copy">Copy summary</button>' +
    (ui.showCopy ? '<textarea class="copybox" readonly aria-label="Summary text">' + esc(summaryText()) + '</textarea>' : '') + '</section>';
  html += '<p class="status" role="status">' + esc(ui.msg) + '</p>';
  return html;
}

function summaryText() {
  var log = sessionsOnly(), lines = [];
  lines.push(state.name + ', ' + COURSE.title + ' retrieval practice');
  if (!log.length) { lines.push('No sessions finished yet.'); return lines.join('\n'); }
  var last = log[log.length - 1];
  var recent = log.filter(function (l) { return daysAgo(l.at) < 14; }).length;
  lines.push(plural(log.length, 'session') + ' finished, last on ' + fmtDay(last.at, true) + ' (' + recent + ' in the last 14 days).');
  lines.push(plural(questions14(), 'question') + ' ticked or logged in the last 14 days.');
  lines.push('');
  lines.push('Last session (' + last.n + '):');
  last.items.forEach(function (it) { var sk = SK[it.id]; if (sk) lines.push('- ' + sk.name + ': ' + (it.r ? RATING[it.r].word.toLowerCase() : 'skipped') + (whatText(it) ? ' (' + whatText(it) + ')' : '') + (extraText(it) ? ' [' + extraText(it) + ']' : '')); });
  var ex = state.log.filter(function (l) { return l.extra && daysAgo(l.at) < 14; });
  if (ex.length) { lines.push(''); lines.push('Extra practice logged in the last 14 days:'); ex.forEach(function (l) { var it = l.items[0], sk = SK[it.id]; if (sk) lines.push('- ' + sk.name + ': ' + RATING[it.r].word.toLowerCase() + ' (' + fmtDay(l.at) + (whatText(it) ? '; ' + whatText(it) : '') + ')'); }); }
  var well = COURSE.skills.filter(function (s) { return goingWell(s.id); }).sort(keyFirst);
  var weak = COURSE.skills.filter(function (s) { return weakReason(s.id); }).sort(keyFirst);
  var slips = slipCounts(true);
  lines.push('');
  lines.push('Going well: ' + (well.length ? well.map(function (s) { return s.name; }).join('; ') : 'none yet'));
  lines.push('Needs more practice: ' + (weak.length ? weak.map(function (s) { return s.name + ' (' + weakReason(s.id) + ')'; }).join('; ') : 'none'));
  lines.push('Slips ' + windowText() + ': ' + (slips.length ? slips.map(function (x) { return x.short + ' ×' + x.n; }).join(', ') : 'none ticked'));
  return lines.join('\n');
}
function questions14() { return allRows().filter(function (x) { return daysAgo(x.at) < 14; }).reduce(function (a, x) { return a + x.q; }, 0); }

/* ---------- My practice: everything logged, as tables and a spreadsheet ---------- */
function viewRecord() {
  var rows = allRows();
  var html = '<div class="t-head"><h2>My practice</h2></div><p class="skills-intro">Everything you’ve practised, from sessions and from practice you logged yourself. Download it as a spreadsheet to keep, or to share with your teacher.</p>';
  if (!rows.length) return html + '<p class="empty">Nothing here yet. Finish a session, or log some practice in All skills, and it’ll show up here.</p>';
  var sum = function (list) { return list.reduce(function (a, x) { return a + x.q; }, 0); };
  var recent = rows.filter(function (x) { return daysAgo(x.at) < 14; });
  var practised = COURSE.skills.filter(function (s) { return S(s.id).n; }).length;
  html += '<div class="stats">' +
    '<div class="stat"><b>' + sessionsOnly().length + '</b><span>sessions finished</span></div>' +
    '<div class="stat"><b>' + state.log.filter(function (l) { return l.extra; }).length + '</b><span>times you logged extra practice</span></div>' +
    '<div class="stat"><b>' + sum(rows) + '</b><span>questions ticked or logged (' + sum(recent) + ' in the last 14 days)</span></div>' +
    '<div class="stat"><b>' + practised + '</b><span>of ' + active().length + ' switched-on skills practised</span></div></div>';
  // A gentle nudge if recent practice is lopsided.
  var byT = {}; recent.forEach(function (x) { byT[x.sk.topic] = (byT[x.sk.topic] || 0) + x.q; });
  var tot = sum(recent), top = Object.keys(byT).sort(function (a, b) { return byT[b] - byT[a]; })[0];
  html += (tot >= 6 && byT[top] / tot > 0.5 ? '<p class="nudge">Over half your questions in the last two weeks were on ' + esc(TOPIC[top].name) + '. Mixing in other topics will help it all stick.</p>' : '<p class="nudge"></p>');

  html += '<section class="block"><h3>By topic</h3><div class="table-wrap"><table class="grid"><thead><tr><th>Topic</th><th class="num">Skills practised</th><th class="num">Times practised</th><th class="num">Questions</th><th>Last practised</th></tr></thead><tbody>' +
    COURSE.topics.map(function (t) {
      var list = rows.filter(function (x) { return x.sk.topic === t.id; }), inT = COURSE.skills.filter(function (s) { return s.topic === t.id; });
      var did = inT.filter(function (s) { return S(s.id).n; }).length;
      return '<tr><td>' + esc(t.name) + '</td><td class="num">' + did + ' of ' + inT.length + '</td><td class="num">' + list.filter(function (x) { return x.r; }).length + '</td><td class="num">' + sum(list) + '</td><td class="nowrap">' + (list.length ? esc(relDay(list[0].at)) : '–') + '</td></tr>';
    }).join('') + '</tbody></table></div></section>';

  var types = [['Questions from this tracker', rows.reduce(function (a, x) { return a + x.it.refs.length; }, 0), rows.filter(function (x) { return x.it.refs.length; }).length]];
  PRACTICE_TYPES.concat(['']).forEach(function (c) {
    var l = rows.filter(function (x) { return x.it.other && (x.it.other.cat || '') === c; });
    if (l.length) types.push([c || 'Other practice, no type chosen', l.reduce(function (a, x) { return a + (x.it.other.n || 1); }, 0), l.length]);
  });
  html += '<section class="block"><h3>By type of practice</h3><div class="table-wrap"><table class="grid"><thead><tr><th>Type</th><th class="num">Questions</th><th class="num">Times logged</th></tr></thead><tbody>' +
    types.map(function (t) { return '<tr><td>' + esc(t[0]) + '</td><td class="num">' + t[1] + '</td><td class="num">' + t[2] + '</td></tr>'; }).join('') + '</tbody></table></div></section>';

  var allSlips = slipCounts(false);
  if (allSlips.length) {
    var month = {}; slipCounts(true).forEach(function (x) { month[x.id] = x.n; });
    html += '<section class="block"><h3>Slips</h3><div class="table-wrap"><table class="grid"><thead><tr><th>Slip</th><th class="num">' + esc(windowText().replace(/^./, function (c) { return c.toUpperCase(); })) + '</th><th class="num">All time</th></tr></thead><tbody>' +
      allSlips.map(function (x) { return '<tr><td>' + esc(x.label) + '</td><td class="num">' + (month[x.id] || 0) + '</td><td class="num">' + x.n + '</td></tr>'; }).join('') + '</tbody></table></div></section>';
  }
  var shown = rows.filter(function (x) { return !ui.recTopic || x.sk.topic === ui.recTopic; });
  html += '<section class="block"><h3>Every entry</h3><div class="rec-tools"><label>Topic <select data-action="rectopic"><option value="">All topics</option>' +
    COURSE.topics.map(function (t) { return '<option value="' + esc(t.id) + '"' + (ui.recTopic === t.id ? ' selected' : '') + '>' + esc(t.name) + '</option>'; }).join('') + '</select></label>' +
    '<button type="button" class="btn" data-action="csv">Download spreadsheet</button></div>' +
    '<div class="table-wrap"><table class="grid"><thead><tr><th>Date</th><th>Skill</th><th>Rating</th><th>What you did</th><th class="num">Questions</th><th class="num">Marks</th><th>Slips</th></tr></thead><tbody>' +
    shown.slice(0, ui.allRec ? shown.length : 40).map(function (x) {
      return '<tr><td class="nowrap">' + esc(fmtDay(x.at)) + '<small>' + esc(x.where) + '</small></td><td>' + esc(x.sk.name) + '<small>' + esc(TOPIC[x.sk.topic].name) + '</small></td>' +
        '<td class="nowrap">' + (x.r ? '<span class="dot ' + x.r + '"></span> ' + esc(RATING[x.r].word) : 'Skipped') + '</td><td class="what">' + (esc(whatText(x.it)) || '<span class="note">Not recorded</span>') + '</td><td class="num">' + x.q + '</td>' +
        '<td class="num nowrap">' + (markTotals(x.it) ? markTotals(x.it).s + '/' + markTotals(x.it).of : '') + '</td><td>' + esc(slipsText(x.it)) + '</td></tr>';
    }).join('') + '</tbody></table></div>' +
    (shown.length > 40 && !ui.allRec ? '<p><button type="button" class="btn quiet" data-action="allrec">Show all ' + shown.length + ' entries</button></p>' : '') + '</section>';
  return html + '<p class="status" role="status">' + esc(ui.msg) + '</p>';
}
function csvCell(v) {
  v = String(v == null ? '' : v);
  if (/^[=+\-@]/.test(v)) v = "'" + v;   // stop spreadsheet apps treating typed text as a formula
  return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
}
function localDate(iso) { var d = new Date(iso), p = function (n) { return (n < 10 ? '0' : '') + n; }; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); }
function saveFile(name, text, type) {
  var blob = new Blob([text], { type: type }), a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
}
function fileStem() { return (state.name || 'student').replace(/[^\w-]+/g, '-').replace(/^-|-$/g, '') + '-' + localDate(nowISO()); }
function downloadCSV() {
  var lines = [['Date', 'Day', 'Entry', 'Topic', 'Skill', 'Rating', 'Tracker questions ticked', 'Other practice type', 'Other practice details', 'Other practice questions', 'Questions total', 'Marks scored', 'Marks available', 'Slips']];
  allRows().reverse().forEach(function (x) {
    var o = x.it.other;
    lines.push([localDate(x.at), new Date(x.at).toLocaleDateString(LOCALE, { weekday: 'short' }), x.where, TOPIC[x.sk.topic].name, x.sk.name, x.r ? RATING[x.r].word : 'Skipped',
      x.it.refs.join('; '), o ? (o.cat || 'Other') : '', o ? o.text : '', o ? (o.n || 1) : '', x.q,
      markTotals(x.it) ? markTotals(x.it).s : '', markTotals(x.it) ? markTotals(x.it).of : '', slipsText(x.it)]);
  });
  saveFile('practice-log-' + COURSE.id + '-' + fileStem() + '.csv', '﻿' + lines.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n'), 'text/csv;charset=utf-8');
  ui.msg = 'Spreadsheet downloaded. It opens in Excel, Numbers or Google Sheets.';
}

function footer() {
  if (!state) return '';
  var lb = state.lastBackup ? 'Last backup ' + relDay(state.lastBackup) + '.' : 'No backup yet.';
  return '<footer class="save">' + classPicker() + '<p>Your progress is saved in this browser on this device. Download a backup now and then, and keep it somewhere safe, like your school drive. ' + lb + '</p>' +
    '<button type="button" class="btn" data-action="backup">Download backup</button>' +
    '<button type="button" class="btn quiet" data-action="restore">Restore from backup</button>' +
    '<button type="button" class="btn quiet danger" data-action="reset">Start again</button><p class="ver">Tracker version ' + esc(VERSION_LABEL) + '</p></footer>' +
    (ui.confirmRestore ? restoreConfirm() : '') +
    (ui.confirmReset ? '<div class="confirm" role="alert"><p>This deletes all your progress on this computer. Download a backup first if you might want it back.</p><button type="button" class="btn" data-action="reset-cancel">Cancel</button><button type="button" class="btn primary" data-action="reset-yes">Delete my progress</button></div>' : '');
}
function restoreConfirm() {
  var r = ui.confirmRestore;
  return '<div class="confirm" role="alert"><p>Restore the backup for <b>' + esc(r.name) + '</b> from ' + esc(fmtDay(r.updatedAt, true)) + ' (' + plural(r.log.length, 'session') + ')? ' + (state ? 'This replaces what’s in the tracker now.' : '') + '</p>' +
    '<button type="button" class="btn" data-action="restore-cancel">Cancel</button><button type="button" class="btn primary" data-action="restore-yes">Restore</button></div>';
}

function render() {
  var keep = document.activeElement && document.activeElement.getAttribute('data-key');
  var body = ui.view === 'setup' || !state ? viewSetup() : ui.view === 'set' ? viewSet() : ui.view === 'skills' ? viewSkills() : ui.view === 'record' ? viewRecord() : ui.view === 'teacher' ? viewTeacher() : viewToday();
  document.getElementById('app').innerHTML = header() + '<main>' + body + '</main>' + footer();
  if (ui.focusKey) { keep = null; var f = document.querySelector('[data-key="' + ui.focusKey + '"]'); ui.focusKey = null; if (f) { f.focus({ preventScroll: true }); f.scrollIntoView({ block: 'nearest' }); } }
  if (keep) { var el = document.querySelector('[data-key="' + keep + '"]'); if (el) el.focus(); }
  ui.lastRated = null;
}

/* ---------- Actions ---------- */
function downloadBackup() {
  var data = { app: 'retrieval-tracker', course: COURSE.id, engine: ENGINE_VERSION, exportedAt: nowISO(), state: state };
  saveFile('retrieval-backup-' + COURSE.id + '-' + fileStem() + '.json', JSON.stringify(data), 'application/json');
  state.lastBackup = nowISO(); save();
  ui.msg = 'Backup downloaded. Keep it somewhere safe, like your school drive.';
}
function readBackup(file) {
  var fr = new FileReader();
  fr.onload = function () {
    try {
      var d = JSON.parse(fr.result), st = d && d.state;
      if (!st || !st.skills || !Array.isArray(st.log)) throw new Error('shape');
      if (d.course && d.course !== COURSE.id) { ui.msg = 'That backup is for a different course (' + d.course + '), so it wasn’t loaded.'; render(); return; }
      ui.confirmRestore = st; ui.msg = ''; render();
    } catch (e) { ui.msg = 'That file isn’t a tracker backup. Choose the .json file you downloaded with “Download backup”.'; render(); }
  };
  fr.readAsText(file);
}
function copySummary() {
  var text = summaryText();
  ui.showCopy = true;
  var done = function (ok) { ui.msg = ok ? 'Summary copied. Paste it into your message.' : 'Select the text below and copy it.'; render(); };
  try {
    if (navigator.clipboard && window.isSecureContext) { navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); }); return; }
  } catch (e) {}
  done(false);
}

document.addEventListener('click', function (e) {
  var b = e.target.closest('[data-action]'); if (!b) return;
  var a = b.getAttribute('data-action'), cur = state && state.current, i = +b.getAttribute('data-i');
  if (/^(INPUT|SELECT|TEXTAREA|OPTION)$/.test(b.tagName)) return;   // form fields are handled on input/change
  ui.msg = '';
  switch (a) {
    case 'go': go(b.getAttribute('data-view')); return;
    case 'start':
      ui.justDone = null;
      if (!active().length) { ui.msg = 'Every skill is switched off. Switch on what you’ve been taught in All skills first.'; break; }
      buildSession(); break;
    case 'pick':
      var sc = b.getAttribute('data-scope'), sel = getSel(sc, b.getAttribute('data-k')), r = b.getAttribute('data-ref');
      if (!sel) break;
      if (r === 'other') sel.other = sel.other ? null : { cat: '', text: '', n: 1 };
      else { var at2 = sel.refs.indexOf(r); if (at2 > -1) sel.refs.splice(at2, 1); else sel.refs.push(r); }
      sel.last = r;
      if (sc !== 'log') save();
      break;
    case 'rate': var v = b.getAttribute('data-r'); cur.items[i].rating = cur.items[i].rating === v ? null : v; ui.lastRated = i; ui.confirmFinish = false; save(); break;
    case 'remove': cur.items.splice(i, 1); save(); break;
    case 'add': if (!addCard()) ui.msg = 'No more skills are available to add right now.'; break;
    case 'finish':
      if (cur.items.some(function (it) { return !it.rating; })) { ui.confirmFinish = true; break; }
      ui.justDone = finishSession(); ui.confirmFinish = false; window.scrollTo(0, 0); break;
    case 'finish-yes': ui.justDone = finishSession(); ui.confirmFinish = false; window.scrollTo(0, 0); break;
    case 'finish-cancel': ui.confirmFinish = false; break;
    case 'addskill':
      var id = b.getAttribute('data-id');
      if (!cur) { buildSession(); cur = state.current; }
      if (cur.items.some(function (it) { return it.id === id; })) ui.msg = SK[id].name + ' is already in this session.';
      else { cur.items.push({ id: id, why: 'chosen', prev: S(id).last ? S(id).last.r : null, refs: [], other: null, last: null, rating: null, slips: [], marks: {} }); save(); ui.msg = SK[id].name + ' added to session ' + cur.n + '.'; }
      break;
    case 'bulk':
      var on = b.getAttribute('data-on') === '1', tp = b.getAttribute('data-topic');
      var ids = COURSE.skills.filter(function (s) { return !tp || s.topic === tp; }).map(function (s) { return s.id; });
      var n = setTaughtMany(ids, on, on && !tp);
      if (tp) ui.msg = TOPIC[tp].name + ': ' + plural(n, 'skill') + ' switched ' + (on ? 'on. Ones you haven’t practised will come up over the next few sessions.' : 'off. Your progress on them is kept.');
      else ui.msg = on ? 'All skills switched on. Ones you haven’t practised have joined your queue, ' + CORE + ' skills first.' : 'All skills switched off. Your progress is kept. Switch skills or topics back on as you’re taught them.';
      break;
    case 'recentauto': delete state.showRecent; save(); ui.msg = 'The newest papers’ questions will now appear automatically when it’s time.'; ui.focusKey = 'recent-opt'; break;
    case 'alllog': ui.allLog = true; break;
    case 'logopen':
      var lid = b.getAttribute('data-id'); ui.afterLog = null;
      if (ui.logging === lid) { ui.logging = null; ui.logDraft = null; }
      else { ui.logging = lid; ui.logDraft = { id: lid, refs: [], other: null, last: null, slips: [], marks: {} }; }
      break;
    case 'logcancel': ui.logging = null; ui.logDraft = null; break;
    case 'lograte':
      var lid2 = b.getAttribute('data-id'), lr = b.getAttribute('data-r'), draft = ui.logDraft && ui.logDraft.id === lid2 ? ui.logDraft : null;
      var li = logPractice(lid2, lr, draft);
      ui.afterLog = { i: li, id: lid2, sug: suggestAfter(lid2, state.log[li].items[0]),
        next: lr === 'again' ? 'It’ll come back next session.' : lr === 'soon' ? 'It’ll come back in ' + CFG.decentGap[0] + '–' + CFG.decentGap[1] + ' sessions.' : 'It’s gone to the back of the queue.' };
      ui.logging = null; ui.logDraft = null; ui.focusKey = 'after-' + lid2;
      break;
    case 'afterdone':
      var ad = ui.afterLog; ui.afterLog = null;
      if (ad && state.log[ad.i]) { var q = qCount(state.log[ad.i].items[0]); ui.msg = 'Saved: ' + SK[ad.id].name + (q ? ', ' + plural(q, 'question') : '') + '. See everything you’ve logged in My practice.'; }
      break;
    case 'seenupdate': state.seenVersion = ENGINE_VERSION; save(); break;
    case 'classnews': ui.classNews = null; break;
    case 'slip':
      var ssel = getSel(b.getAttribute('data-scope'), b.getAttribute('data-k')), sid = b.getAttribute('data-s');
      if (!ssel) break;
      ssel.slips = ssel.slips || [];
      var sat = ssel.slips.indexOf(sid); if (sat > -1) ssel.slips.splice(sat, 1); else ssel.slips.push(sid);
      if (b.getAttribute('data-scope') !== 'log') save();
      break;
    case 'ai': var ait = cur && cur.items[i]; if (ait) { askAI('card-' + i, [SK[ait.id]], 3); ui.focusKey = 'ai-text'; } break;
    case 'ai-session': if (cur) { askAI('session', cur.items.map(function (x) { return SK[x.id]; }), 2); ui.focusKey = 'ai-text'; } break;
    case 'ai-tutor': var tit = cur && cur.items[i]; if (tit) { askAI('card-' + i, [SK[tit.id]], 1, tit); ui.focusKey = 'ai-text'; } break;
    case 'allqs': var qk = b.getAttribute('data-q'); ui.allQs = ui.allQs || {}; ui.allQs[qk] = !ui.allQs[qk]; break;
    case 'ai-close': ui.ai = null; break;
    case 'pickexam': ui.pickExam = true; break;
    case 'setdone': var sr = setRec(b.getAttribute('data-set')), sqn = b.getAttribute('data-q'); var sx = sr.q[sqn] = sr.q[sqn] || {}; if (sx.done) delete sx.done; else sx.done = nowISO(); save(); break;
    case 'set-tutor': var sk0 = myClass(), sd = sk0 && sk0.setData && sk0.setData[b.getAttribute('data-set')]; var sq = sd && (sd.questions || []).filter(function (q) { return String(q.n) === b.getAttribute('data-q'); })[0];
      if (sq) { askAI('set-' + sq.n, [], 0, null, setTutorPrompt(sd, sq)); ui.focusKey = 'ai-text'; } break;
    case 'exam-cancel': ui.pickExam = false; break;
    case 'exam-reset': delete state.examDate; ui.pickExam = false; save(); break;
    case 'since-clear': delete state.teacherSince; save(); break;
    case 'pickclass': ui.pickClass = true; ui.focusKey = null; break;
    case 'pickclass-cancel': ui.pickClass = false; break;
    case 'csv': downloadCSV(); break;
    case 'allrec': ui.allRec = true; break;
    case 'copy': copySummary(); return;
    case 'backup': downloadBackup(); break;
    case 'restore': document.getElementById('restore-file').click(); return;
    case 'restore-cancel': ui.confirmRestore = null; break;
    case 'restore-yes': state = reconcile(ui.confirmRestore); state.seenVersion = ENGINE_VERSION; ui.confirmRestore = null; save(); ui.view = 'today'; ui.msg = 'Backup restored.';
      if (myClass()) { var rn = applyClass(false); if (rn.length) ui.classNews = rn; }
      break;
    case 'reset': ui.confirmReset = true; break;
    case 'reset-cancel': ui.confirmReset = false; break;
    case 'reset-yes': try { window.localStorage.removeItem(KEY); } catch (err) {} state = null; ui = { view: 'setup', msg: 'Progress deleted.', filter: 'all' }; break;
  }
  render();
});
document.addEventListener('change', function (e) {
  var t = e.target, a = t.getAttribute('data-action');
  if (a === 'taught') {
    var id = t.getAttribute('data-id');
    setTaught(id, t.checked);
    ui.msg = t.checked ? SK[id].name + ' switched on. ' + (S(id).n ? '' : 'It’ll come up next session.') : SK[id].name + ' switched off until it’s taught.';
    render();
  } else if (a === 'recent') {
    state.showRecent = t.checked; save();
    ui.msg = t.checked ? 'Questions from the newest papers are now listed on your cards, after the older ones.' : 'Questions from the newest papers are hidden again. Any you’ve ticked stay in your record.';
    render();
  } else if (a === 'filter') { ui.filter = t.value; render(); }
  else if (a === 'rectopic') { ui.recTopic = t.value; ui.allRec = false; render(); }
  else if (t.id === 'restore-file' && t.files && t.files[0]) { readBackup(t.files[0]); t.value = ''; }
});
// Typing in the "something else" boxes saves without redrawing the page, so the cursor stays put.
document.addEventListener('input', function (e) {
  var t = e.target, act = t.getAttribute('data-action');
  if (act === 'setmark') {
    var sr = setRec(t.getAttribute('data-set')), x = sr.q[t.getAttribute('data-q')] = sr.q[t.getAttribute('data-q')] || {};
    if (t.value === '') delete x.mk; else x.mk = Math.max(0, Math.min(999, Math.round(+t.value * 2) / 2));
    save(); return;
  }
  if (act !== 'otherfield' && act !== 'mark') return;
  var sc = t.getAttribute('data-scope'), k = t.getAttribute('data-k'), sel = getSel(sc, k), f = t.getAttribute('data-f');
  if (!sel) return;
  var num = t.value === '' ? '' : Math.max(0, Math.min(999, Math.round(+t.value * 2) / 2));
  if (act === 'mark') {
    var ref = t.getAttribute('data-ref'); sel.marks = sel.marks || {};
    var m = sel.marks[ref] = sel.marks[ref] || { s: '', of: refOf(sel.id, ref) || '' };
    m[f] = num;
  } else {
    if (!sel.other) return;
    if (f === 'n') { var v = Math.round(+t.value); if (!v) return; sel.other.n = Math.min(50, Math.max(1, v)); }
    else if (f === 'mk' || f === 'of') sel.other[f] = num;
    else sel.other[f] = f === 'text' ? t.value.slice(0, 140) : t.value;
  }
  if (sc !== 'log') save();
  if (act === 'mark' || f === 'mk' || f === 'of') refreshSuggest((sc === 'card' ? 'card-' : 'log-') + k, sel);
});
document.addEventListener('submit', function (e) {
  var f = e.target, kind = f.getAttribute('data-form');
  if (kind === 'since') {
    e.preventDefault();
    var d = f.elements.since.value;
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) state.teacherSince = d; else delete state.teacherSince;
    save(); render(); return;
  }
  if (kind === 'exam') {
    e.preventDefault();
    var xd = f.elements.exd.value, ce = classExam();
    if (/^\d{4}-\d{2}-\d{2}$/.test(xd) && !(ce && ce.date === xd)) state.examDate = xd; else delete state.examDate;
    ui.pickExam = false; save(); render(); return;
  }
  if (kind === 'class') {
    e.preventDefault();
    var c = (f.elements.cls || f.elements.cls0).value; if (!c) return;
    var on = setClass(c === 'none' ? '' : c); ui.pickClass = false;
    var k = myClass();
    ui.msg = k ? 'Class saved: ' + (k.name || k.id) + '.' + (on.length ? ' ' + plural(on.length, 'skill') + ' your class has been taught ' + (on.length === 1 ? 'is' : 'are') + ' now switched on.' : '') : 'No class chosen. Switch skills on yourself in All skills as you’re taught them.';
    render(); return;
  }
  if (kind !== 'setup') return;
  e.preventDefault();
  var nm = f.elements.nm.value.trim(); if (!nm) return;
  state = newState(nm);
  if (f.elements.cl) setClass(f.elements.cl.value === 'none' ? '' : f.elements.cl.value);
  save(); ui.view = ui.setId ? 'set' : 'today'; ui.msg = ''; render();
});

/* Hook for testing in the browser console. */
window.RetrievalTracker = { get state() { return state; }, course: COURSE, classes: CLASSES, aiPrompt: aiPrompt, markTotals: markTotals, weakReason: weakReason, goingWell: goingWell, slipCounts: slipCounts, setClass: setClass, applyClass: applyClass, upcoming: upcoming, config: CFG, buildSession: buildSession, nextItem: nextItem, finishSession: finishSession, addCard: addCard, setTaught: setTaught, setTaughtMany: setTaughtMany, logPractice: logPractice, allRows: allRows, getSel: getSel, summaryText: summaryText, render: render, showRecent: showRecent, visibleRefs: visibleRefs };

render();
}

boot();
})();
