# Exam prep

Retrieval practice trackers for Mr Sawyer's senior maths classes (IB AI SL first, then AA HL, IGCSE 0606 and 0607). Live at https://mr-sawyer-maths.github.io/exam-prep/ (GitHub Pages, from `main`, root folder).

This README is the technical map. The project's rules and plan live in Matt's teaching hub (`exam-prep/rules.md`, `exam-prep/plan.md`).

## What's here

| Path | What it is |
| --- | --- |
| `index.html` | Landing page: the courses and how it works |
| `ai-sl/index.html` | The AI SL tracker page. Every course page is the same few lines, pointing at its course file |
| `assets/tracker.js`, `assets/tracker.css` | The engine: one for every course |
| `courses/<course>.json` | One course: topics, skills, question references, settings |
| `classes/index.json` | Every class file, by course |
| `classes/<class>.json` | One class: taught skills and dates. No student names, ever |
| `downloads/` | Single-file versions for anyone who can't use the site (made by the build) |
| `tools/build.py` | Stamps the engine version on every page and builds `downloads/` |
| `tools/simulate.js` | 100-session schedule simulation |

## Public site: what may go here

Skill lists, question codes (e.g. `N23 P1 TZ0 Q5`) with marks and our own one-line paraphrase, links to free sources, our own prompts, and questions we wrote that Matt has approved.

Never: IB question text, question images, markschemes or subject report text, or any student name or data. Held-back questions aren't put here at all, not even hidden.

## Storage: never lose a student's progress

- Progress lives in each student's browser under `retrieval-tracker:<course id>` (and `retrieval-tracker:<course id>:view` in sessionStorage for the open tab). Nothing is sent anywhere.
- **Never rename a course id or a skill id.** Adding skills is fine.
- The engine also keeps the last good copy of each data file under `exam-prep:cache:<url>`, so the page still opens if a file fails to load.
- This site shares its web address, and so its storage, with the Years 7–9 site (keys starting `maths…`, see its README). **Never call `localStorage.clear()`**, and only ever remove our own keys.
- If saved data changes shape, bump `state.v` and convert old data in `reconcile()`. Bump `ENGINE_VERSION`, `VERSION_LABEL` and `WHATS_NEW` for any change students should hear about.
- **Moving from a tracker file to the site:** the student clicks Download backup in the file, then Restore from backup on the site (browsers keep files' and sites' storage apart). Tested 30 Nov 2026 with the AA HL file: everything carried over, including an open session.

## Course file

As in the tracker design doc (hub: `backups/projects/student-retrieval-tracker/2026-11-18/aahl/project-docs/retrieval-tracker-principles.md`, section 5), plus:

- `draft`: `true` or a sentence. Shows a "Preview only" banner, and the build doesn't make a download. Drafts use a different course id (e.g. `ib-aisl-preview`) so no real progress is ever kept under a throwaway skill list.

## Class file (feature 1)

```json
{ "id": "aisl-2026-28", "course": "ib-aisl", "name": "Year 12 AI SL (exams May 2028)",
  "taught": ["skill-id", "..."], "taughtTopics": ["topic-id"],
  "dates": [{ "date": "2027-01-20", "kind": "topic-test", "label": "Topic test: Statistics", "topics": ["sta"] },
            { "date": "2027-06-01", "kind": "end-of-year", "label": "End-of-Year-12 test" },
            { "date": "2027-05-01", "kind": "checkpoint", "label": "1 month before the end-of-Year-12 test" },
            { "date": "2028-05-01", "kind": "exam", "label": "IB exams" }] }
```

- Students pick their class once (setup, or a prompt for anyone who arrives by restoring a backup). They can change it from the footer; progress is kept.
- Skills in `taught` (or in a `taughtTopics` topic) switch on automatically, once each. A skill the student switches off stays off. A brand-new student gets exactly the class's taught skills; anyone with progress only ever gains skills.
- Several new skills at once join the queue; a few join as "just taught" (they come up next session). Students see a banner naming them.
- `dates` show as "Coming up for your class" (tests and exams in the next 10 weeks). Checkpoints and topics feed later features (test focus, Show my teacher).
- To teach a new topic: add it to the class file and push. Students get it next time they open the page.

## Features 2–5 (30 Nov 2026)

- **Ask my AI (2):** a button on each card copies a prompt for that skill, and one in the session header covers the whole session. The prompt gives the course (`aiCourse` in the course file, else `title`), the skill and its "can" line, our one-line question descriptions with marks and calculator notes, then house rules: exam command terms and marks, new numbers and contexts, questions first, answers and markscheme only when asked. Optional: a skill's `calc` overrides the calculator line; a skill's `prompt` adds a line (this is where the standard prompt for each skill will go); the course's `aiExtra` adds a line to every prompt.
- **Slip ticks (3):** optional chips before rating, on cards and in Log practice. Stored as `slips: [ids]` on each item. A course can replace the list with `slips: [{ id, label, short }]`. Never rename a slip id.
- **Marks (4):** optional. Each ticked question gets "Marks _ out of N" (N from the reference's `marks`); "something else" practice gets marks and out of. Stored as `marks: { questionId: { s, of } }` and `other.mk`, `other.of`. Under half suggests Did poorly, 85% or more Did very well, otherwise Did decently; the student still chooses.
- **Show my teacher at a glance (5):** opens on Going well, Needs more practice (always shown, with a reason: did poorly last time, poorly 2 of the last 3, or under half marks last time) and Slip reminders. A "since" date (kept as `state.teacherSince`) sets the window; default the last 30 days. The detail follows. Slips and marks also show in My practice, the spreadsheet and the copied summary.

None of these changed the shape of saved data in a way that needs a version bump: the new fields are optional and filled in by `normItem()`.

## Sheet questions first (3 Dec 2026)

- A skill's `refs` each have a `kind`: `sheet` (a Nikolaidis sheet question, id like `MAI 1.1 Q3`) or `paper` (a past paper question from the hub catalogue's Reference rows, M21–M24; never held-back papers). No question text, only our own one-line descriptions.
- Sheet refs flagged `starter` (the first 3–8 easier, short ones per skill) come first. Once a student has logged them, past paper questions open up, mixed in turn with the rest of the sheet. Cards show the starters (or, after that, the next three not done); "Show all" lists the rest.
- A student can set their own exam date (footer, under Class) if their exams aren't with the class they picked; `state.examDate` replaces the class's `exam` date.
- Two prompts per card, below the links: "Prompt for AI to tutor me" (one question, step by step, then a similar question) and "Prompt for AI to generate more questions".
- Marks are one box: scored / out of.
- The refs are rebuilt by a script from the sheet mapping and the catalogue (hub: `exam-prep/aisl-taught.md` says where).

## Questions from your teacher: class sets (4 Dec 2026)

- A set is one file, `sets/<class id>/<set id>.json`, listed in the class file under `sets` with `from` and `until` (about two weeks). Only students who picked that class see it (public repo, so hidden, not secret).
- It shows in a "Questions from your teacher" box on Today, and at a direct link: `https://mr-sawyer-maths.github.io/exam-prep/ai-sl/#set=<set id>`. Opening it doesn't touch the student's session.
- Set file: `{ id, title, class, mode: "prepare" | "assess", from, until, answersFrom (assess only), skills, intro, questions: [{ n, text, data: [{label, values}], table: [[row]], image: {src, alt, caption}, parts: [{label, text, marks, answer}] }] }`. `_x_` makes italics; `\n` a new line. Images sit next to the set file.
- Prepare: a part's answers show once the student ticks the question done; then an optional marks box. Assess: the student ticks that they've handed in a photo of their working on Teams; answers show from `answersFrom`.
- Each question has "Prompt for AI to tutor me on this question" (hints only while an assess set's answers are closed). Show my teacher lists each set's progress and marks.
- Our own questions only (Matt's or Claude-made); never IB text.

## Making a change

1. Edit the engine, a course or a class file.
2. `python3 -I tools/build.py` (stamps `?v=` on every page so browsers fetch the new engine, and rebuilds `downloads/`).
3. Check: `python3 -I tools/build.py --single courses/<course>.json /tmp/t.html`, then `node tools/simulate.js /tmp/t.html 100` (Playwright; `CHROME=/path/to/chrome` to use an installed browser). Then a browser check at laptop and phone width, light and dark; every link; an upgrade from the previous version with real-looking progress.
4. Push to `main`. Pages updates within a few minutes.
