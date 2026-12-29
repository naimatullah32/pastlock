"""Builds data/malware.json.gz from a checkout of github.com/ossf/malicious-packages.

    python3 scripts/build-data.py path/to/malicious-packages
"""
import datetime, gzip, json, pathlib, re, subprocess, sys

root = pathlib.Path(sys.argv[1])
out = {'npm': {}, 'pypi': {}}
for eco in out:
    for path in (root / 'osv/malicious' / eco).rglob('*.json'):
        if not path.is_file():
            continue
        report = json.loads(path.read_text(encoding='utf-8'))
        if report.get('withdrawn'):
            continue
        for a in report.get('affected', []):
            if a['package']['ecosystem'].lower() != eco:
                continue
            name = a['package']['name']
            if eco == 'pypi':
                name = re.sub(r'[-_.]+', '-', name).lower()
            ranges = [e for r in a.get('ranges', []) for e in r.get('events', [])]
            versions = a.get('versions', [])
            # "Introduced in 0" and never fixed: every version of this package is malicious.
            whole = any(e.get('introduced') == '0' for e in ranges) and not any('fixed' in e or 'last_affected' in e for e in ranges)
            old = out[eco].get(name, [[], report['id'], report.get('published', report['modified'])[:10]])
            if whole or old[0] == '*':
                old[0] = '*'
            else:
                old[0] = sorted(set(old[0]) | set(versions))
            old[2] = min(old[2], report.get('published', report['modified'])[:10])
            if old[0]:
                out[eco][name] = old
date = subprocess.run(['git', '-C', str(root), 'log', '-1', '--format=%cs'], capture_output=True, text=True).stdout.strip()
target = pathlib.Path(__file__).parent.parent / 'data/malware.json.gz'
with open(target, 'wb') as f, gzip.GzipFile(fileobj=f, mode='wb', mtime=0, compresslevel=9) as z:
    z.write(json.dumps({'date': date or str(datetime.date.today()), **out}, separators=(',', ':'), sort_keys=True, ensure_ascii=False).encode())
print(date, {k: len(v) for k, v in out.items()}, 'with single versions', {k: sum(v[0] != '*' for v in x.values()) for k, x in out.items()}, target.stat().st_size, 'bytes')
