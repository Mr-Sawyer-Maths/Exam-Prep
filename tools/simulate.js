// Retrieval tracker schedule check.
// Usage: node tools/simulate.js path/to/single-file-tracker.html [sessions=100]
// Build a single file first: python3 -I tools/build.py --single courses/<course>.json /tmp/t.html
// Uses Playwright's Chromium, or set CHROME=/path/to/chrome to use an installed browser.
// Runs the tracker's own engine in headless Chromium under several rating mixes and reports
// how long "did poorly" and "did decently" skills actually wait, how fast the course is covered,
// and whether reviews pile up. Run it after changing any setting or scheduling code.
const { chromium } = require('playwright');
const path = require('path');
const file = 'file://' + path.resolve(process.argv[2] || 'tracker.html');
const SESSIONS = +(process.argv[3] || 100);
const MIXES = [ // [P(did poorly), P(did poorly or decently)]
  [0.15, 0.45], [0.2, 0.6], [0.3, 0.7], [0.35, 0.8]
];
(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  for (const mix of MIXES) {
    const page = await (await browser.newContext()).newPage();
    const errs = []; page.on('pageerror', e => errs.push(e.message));
    await page.goto(file);
    await page.fill('#nm', 'Simulation');
    if (await page.$('#cl')) await page.selectOption('#cl', 'none');   // no class: the course's own switched-off skills
    await page.click('button[type=submit]');
    const r = await page.evaluate(([mix, N]) => {
      const T = window.RetrievalTracker, C = T.course, topicOf = {};
      C.skills.forEach(s => topicOf[s.id] = s.topic);
      const lockedIds = C.skills.filter(s => T.state.skills[s.id].locked).map(s => s.id);
      const unlockId = lockedIds[0], unlockAt = Math.floor(N / 2);
      const o = { again: {}, decent: {}, problems: [], seenBy: {}, clash: 0, unlockedComesUp: null };
      const pending = {}, seen = new Set(), bucket = d => (d > 8 ? '9+' : String(d));
      for (let k = 0; k < N; k++) {
        if (k === unlockAt && unlockId) T.setTaught(unlockId, true);
        T.buildSession();
        const cur = T.state.current, ids = cur.items.map(i => i.id);
        if (new Set(ids).size !== ids.length) o.problems.push('duplicate in session ' + cur.n);
        ids.forEach(id => { if (T.state.skills[id].locked) o.problems.push('locked skill ' + id + ' in session ' + cur.n); seen.add(id); });
        if (new Set(ids.map(id => topicOf[id])).size < ids.length) o.clash++;
        if (k === unlockAt && unlockId) o.unlockedComesUp = ids.includes(unlockId);
        if ([10, 25, 50, 100, 200].includes(k + 1)) o.seenBy[k + 1] = seen.size;
        cur.items.forEach(it => {
          const p = pending[it.id];
          if (p && it.why === 'due') { const t = p.r === 'again' ? o.again : o.decent; const b = bucket(cur.n - p.n); t[b] = (t[b] || 0) + 1; }
          delete pending[it.id];
        });
        cur.items.forEach(it => { const x = Math.random(); it.rating = x < mix[0] ? 'again' : x < mix[1] ? 'soon' : 'good'; });
        const n = cur.n; T.finishSession();
        cur.items.forEach(it => pending[it.id] = { n, r: it.rating });
      }
      const pct = t => { const tot = Object.values(t).reduce((a, b) => a + b, 0) || 1; return Object.fromEntries(Object.entries(t).map(([k, v]) => [k, Math.round(100 * v / tot) + '%'])); };
      o.again = pct(o.again); o.decent = pct(o.decent);
      o.taughtSkills = C.skills.filter(s => !T.state.skills[s.id].locked).length;
      o.backlogAtEnd = C.skills.filter(s => { const x = T.state.skills[s.id]; return !x.locked && x.st === 'review' && x.due <= T.state.session; }).length;
      o.sessionsWithTopicClash = Math.round(100 * o.clash / N) + '%'; delete o.clash;
      return o;
    }, [mix, SESSIONS]);
    console.log(`\nRatings: poorly ${mix[0]}, decently ${(mix[1] - mix[0]).toFixed(2)}, very well ${(1 - mix[1]).toFixed(2)}`);
    console.log('  "Did poorly" came back after (sessions):', JSON.stringify(r.again));
    console.log('  "Did decently" came back after (sessions):', JSON.stringify(r.decent));
    console.log('  Different skills seen by session:', JSON.stringify(r.seenBy), 'of', r.taughtSkills);
    console.log('  Reviews overdue at the end:', r.backlogAtEnd, '| sessions with two skills from one topic:', r.sessionsWithTopicClash);
    if (r.unlockedComesUp !== null) console.log('  Newly switched-on skill came up in the next session:', r.unlockedComesUp);
    if (r.problems.length || errs.length) console.log('  PROBLEMS:', r.problems.slice(0, 5), errs);
  }
  await browser.close();
})();
