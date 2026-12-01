"""Exam prep site build. Run from the repo root after changing the engine or a course file:

    python3 -I tools/build.py

1. Stamps every page's links to assets/tracker.js and tracker.css with a version (?v=...), so browsers
   fetch the new engine instead of a cached one.
2. Writes downloads/<course id>-tracker.html for every course file that isn't a draft: one HTML file with the
   engine, the course and its classes inside, for anyone who can't use the site. Same storage key as the site
   page only within one browser and address, so students move with Download backup, then Restore.

Optional: --single COURSE_JSON OUT.html builds one single file (used by the simulation for testing drafts).
"""
import hashlib, json, pathlib, re, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT / 'assets/tracker.js').read_text(encoding='utf-8')
CSS = (ROOT / 'assets/tracker.css').read_text(encoding='utf-8')
VER = re.search(r"ENGINE_VERSION = '([^']+)'", JS).group(1) + '-' + hashlib.sha1((JS + CSS).encode()).hexdigest()[:7]

HEAD = '''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Atkinson+Hyperlegible:ital,wght@0,400;0,700;1,400&display=swap">
<style>
{css}
</style>
</head>
<body>
<div class="wrap" id="app"></div>
<noscript><p style="padding:16px">This tracker needs JavaScript. Open the file in Chrome, Edge, Firefox or Safari on a laptop.</p></noscript>
<input type="file" id="restore-file" accept=".json,application/json" hidden>
<script type="application/json" id="course">{course}</script>
<script type="application/json" id="classes">{classes}</script>
<script>
{js}
</script>
</body>
</html>
'''


def blob(x):
    return json.dumps(x, ensure_ascii=False, separators=(',', ':')).replace('</', '<\\/')


def classes_for(cid):
    idx = json.loads((ROOT / 'classes/index.json').read_text(encoding='utf-8'))
    out = []
    for k in idx.get('classes', []):
        if k.get('course') == cid:
            d = json.loads((ROOT / 'classes' / k['file']).read_text(encoding='utf-8'))
            d.setdefault('id', k['id'])
            d.pop('_note', None)
            out.append(d)
    return out


def single(course_path, out_path):
    c = json.loads(pathlib.Path(course_path).read_text(encoding='utf-8'))
    html = HEAD.format(title=c.get('appTitle', 'Retrieval practice'), css=CSS, js=JS,
                       course=blob(c), classes=blob(classes_for(c['id'])))
    pathlib.Path(out_path).parent.mkdir(parents=True, exist_ok=True)
    pathlib.Path(out_path).write_text(html, encoding='utf-8')
    return out_path


def main():
    if len(sys.argv) == 4 and sys.argv[1] == '--single':
        print(single(sys.argv[2], sys.argv[3]))
        return
    for page in [ROOT / 'index.html', *ROOT.glob('*/index.html')]:
        t = page.read_text(encoding='utf-8')
        t2 = re.sub(r'(assets/tracker\.(?:js|css))\?v=[\w.-]+', r'\1?v=' + VER, t)
        if t2 != t:
            page.write_text(t2, encoding='utf-8')
            print('stamped', page.relative_to(ROOT))
    for cf in sorted((ROOT / 'courses').glob('*.json')):
        c = json.loads(cf.read_text(encoding='utf-8'))
        if c.get('draft'):
            print('skipped draft', cf.name)
            continue
        print('built', single(cf, ROOT / 'downloads' / (c['id'] + '-tracker.html')).relative_to(ROOT))
    print('engine', VER)


if __name__ == '__main__':
    main()
