import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { loadList, readLock, scan } from '../src/index.js'

const made = []
after(() => made.forEach((d) => rmSync(d, { recursive: true, force: true, maxRetries: 5 })))
const list = { date: '2026-04-10', npm: { bad: [['1.0.1'], 'MAL-1', '2026-03-31'], evil: ['*', 'MAL-2', '2026-03-31'] }, pypi: { 'bad-py': [['2.0.0'], 'MAL-3', '2026-03-31'] } }
const names = (path, text) => readLock(path, text).map((p) => `${p.name}@${p.version}`)

let clock = Date.parse('2026-03-30T00:00:00Z') / 1000
function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'pastlock-'))
  made.push(dir)
  const git = (...args) => {
    const date = `${(clock += 3600)} +0000`
    const r = spawnSync('git', ['-C', dir, '-c', 'user.name=Ann', '-c', 'user.email=a@b.c', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } })
    assert.equal(r.status, 0, r.stderr)
    return r.stdout
  }
  git('init', '-q', '-b', 'main')
  const save = (files, message = 'change') => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true })
      writeFileSync(join(dir, path), text)
    }
    git('add', '-A')
    git('commit', '-qm', message, '--allow-empty')
  }
  return { dir, git, save }
}
const lock = (packages, from = 'https://registry.npmjs.org') => JSON.stringify({ lockfileVersion: 3, packages: Object.fromEntries([['', {}], ...Object.entries(packages).map(([n, version]) => [`node_modules/${n}`, { version, resolved: `${from}/${n}/-/${n}-${version}.tgz` }])]) })

test('reads package-lock.json, new and old, with aliases and nested packages', () => {
  assert.deepEqual(names('package-lock.json', '{"packages":{"":{"version":"1.0.0"},"node_modules/a":{"version":"1.0.0"},"node_modules/a/node_modules/@s/b":{"version":"2.0.0"},"node_modules/alias":{"name":"real","version":"3.0.0"},"packages/own":{"version":"9.9.9"},"node_modules/own":{"link":true}}}'), ['a@1.0.0', '@s/b@2.0.0', 'real@3.0.0'])
  assert.deepEqual(names('x/package-lock.json', '{"dependencies":{"a":{"version":"1.0.0","dependencies":{"b":{"version":"2.0.0"}}},"c":{"version":"npm:real@3.0.0"},"g":{"version":"git+ssh://x"}}}'), ['a@1.0.0', 'b@2.0.0', 'real@3.0.0'])
})

test('reads yarn.lock, version 1 and Berry', () => {
  assert.deepEqual(names('yarn.lock', '# yarn lockfile v1\n\n\n"@s/a@^1.0.0", "@s/a@~1.0.0":\n  version "1.0.1"\n  resolved "https://registry.yarnpkg.com/x"\n\nb@^2.0.0:\n  version "2.0.0"\n\n"c@npm:real@^3.0.0":\n  version "3.0.0"\n'), ['@s/a@1.0.1', 'b@2.0.0', 'real@3.0.0'])
  assert.deepEqual(names('yarn.lock', '__metadata:\n  version: 8\n\n"a@npm:^1.0.0":\n  version: 1.0.1\n  resolution: "a@npm:1.0.1"\n\n"c@npm:real@^3.0.0":\n  version: 3.0.0\n  resolution: "real@npm:3.0.0"\n\n"own@workspace:.":\n  version: 0.0.0-use.local\n  resolution: "own@workspace:."\n'), ['a@1.0.1', 'real@3.0.0'])
})

test('reads pnpm-lock.yaml in all its shapes, and bun.lock', () => {
  assert.deepEqual(names('pnpm-lock.yaml', "lockfileVersion: '9.0'\n\npackages:\n\n  '@s/a@1.0.0':\n    resolution: {integrity: x}\n\n  b@2.0.0:\n    resolution: {integrity: x}\n\nsnapshots:\n\n  c@9.0.0: {}\n"), ['@s/a@1.0.0', 'b@2.0.0'])
  assert.deepEqual(names('pnpm-lock.yaml', 'lockfileVersion: 5.4\npackages:\n\n  /@s/a/1.0.0:\n    dev: true\n\n  /b/2.0.0_react@18.0.0:\n    dev: true\n'), ['@s/a@1.0.0', 'b@2.0.0'])
  assert.deepEqual(names('pnpm-lock.yaml', "lockfileVersion: '6.0'\npackages:\n\n  /@s/a@1.0.0(react@18.0.0):\n    dev: true\n"), ['@s/a@1.0.0'])
  assert.deepEqual(names('pnpm-lock.yaml', "---\nlockfileVersion: '9.0'\npackages:\n\n  a@1.0.0:\n    resolution: {integrity: x}\n\n---\nlockfileVersion: '9.0'\npackages:\n\n  b@2.0.0:\n    resolution: {integrity: x}\n"), ['a@1.0.0', 'b@2.0.0'])
  assert.deepEqual(names('bun.lock', '{\n "packages": {\n  "@s/a": ["@s/a@1.0.0", "", {}, "sha"],\n  "own": ["own@workspace:x"],\n },\n}'), ['@s/a@1.0.0'])
})

test('reads the lockfiles of Python', () => {
  const toml = 'version = 1\n\n[[package]]\nname = "Bad_Py"\nversion = "2.0.0"\nsource = { registry = "https://pypi.org/simple" }\n\n[package.dependencies]\nname = "x"\n'
  for (const f of ['uv.lock', 'poetry.lock']) assert.deepEqual(names(f, toml), ['bad-py@2.0.0'])
  assert.deepEqual(names('Pipfile.lock', '{"default":{"a":{"version":"==1.0"}},"develop":{}}'), ['a@1.0'])
  assert.deepEqual(names('requirements-dev.txt', 'Bad.Py[x]==2.0.0 ; python_version > "3"\nb>=1\n# c==1.0\n  d==1.2 --hash=sha256:x\n'), ['bad-py@2.0.0', 'd@1.2'])
})

test('finds a version that came and went, with both commits', async () => {
  const { dir, save } = repo()
  save({ 'app/package-lock.json': lock({ bad: '1.0.0' }) })
  save({ 'app/package-lock.json': lock({ bad: '1.0.1' }) }, 'update everything')
  save({ 'app/package-lock.json': lock({ bad: '1.0.1', other: '1.0.0' }) })
  save({ 'app/package-lock.json': lock({ bad: '1.0.2' }) }, 'update again')
  const { findings } = await scan(dir, list)
  assert.equal(findings.length, 1)
  const [f] = findings
  assert.deepEqual([f.name, f.version, f.path, f.today, f.refs, f.unsure], ['bad', '1.0.1', 'app/package-lock.json', false, [], undefined])
  assert.deepEqual([f.in.map((c) => c.subject), f.out.map((c) => c.subject)], [['update everything'], ['update again']])
})

test('finds it on a branch that was never merged, and in a deleted file', async () => {
  const { dir, git, save } = repo()
  save({ 'package-lock.json': lock({ a: '1.0.0' }) })
  git('checkout', '-qb', 'old-work')
  save({ 'package-lock.json': lock({ evil: '7.0.0' }) })
  git('checkout', '-q', 'main')
  save({ 'sub/yarn.lock': 'bad@^1.0.0:\n  version "1.0.1"\n' })
  git('rm', '-q', 'sub/yarn.lock')
  save({}, 'drop yarn')
  const { findings } = await scan(dir, list)
  assert.deepEqual(findings.map((f) => [f.name, f.today, f.refs, f.out.length]).sort(), [['bad', false, [], 1], ['evil', false, ['old-work'], 0]])
})

test('says when it is still there', async () => {
  const { dir, save } = repo()
  save({ 'requirements.txt': 'bad.py==2.0.0\n' })
  const { findings } = await scan(dir, list)
  assert.deepEqual([findings[0].today, findings[0].refs], [true, ['main']])
})

test('does not claim more than it knows', async () => {
  const { dir, save } = repo()
  save({ 'package-lock.json': lock({ evil: '1.0.0' }, 'https://npm.mycompany.com') })
  assert.equal((await scan(dir, list)).findings[0].unsure, 'private')
  const second = repo()
  second.save({ 'package-lock.json': lock({ evil: '1.0.0' }) })
  second.save({ 'package-lock.json': lock({}) })
  assert.equal((await scan(second.dir, { ...list, npm: { evil: ['*', 'MAL-2', '2027-03-31'] } })).findings[0].unsure, 'early')
  const third = repo()
  third.save({ 'package-lock.json': lock({ evil: '0.0.1-security', bad: '1.0.0', constructor: '1.0.0' }) })
  assert.equal((await scan(third.dir, list)).findings.length, 0)
})

test('a merge that brings the version in counts once', async () => {
  const { dir, git, save } = repo()
  save({ 'package-lock.json': lock({ a: '1.0.0' }), x: '1' })
  git('checkout', '-qb', 'work')
  save({ 'package-lock.json': lock({ bad: '1.0.1' }) }, 'bring it in')
  git('checkout', '-q', 'main')
  save({ x: '2' })
  git('merge', '-q', '--no-edit', 'work')
  const { findings } = await scan(dir, list)
  assert.deepEqual([findings.length, findings[0].in.map((c) => c.subject), findings[0].today], [1, ['bring it in'], true])
})

test('names a lockfile that can not be read, and a shallow clone', async () => {
  const { dir, save } = repo()
  save({ 'package-lock.json': '<<<<<<< HEAD\n{}' })
  save({ 'package-lock.json': lock({ a: '1.0.0' }) })
  assert.equal((await scan(dir, list)).unread, 1)
  const copy = mkdtempSync(join(tmpdir(), 'pastlock-'))
  made.push(copy)
  spawnSync('git', ['clone', '-q', '--depth', '1', `file://${dir.replaceAll('\\', '/').replace(/^(?=[A-Z]:)/i, '/')}`, copy])
  assert.equal((await scan(copy, list)).shallow, true)
})

test('the list knows the big attacks, and leaves good packages alone', () => {
  const { npm, pypi } = loadList()
  assert.ok(npm.axios[0].includes('1.14.1') && npm.axios[0].includes('0.30.4') && !npm.axios[0].includes('1.14.0'))
  assert.equal(npm['plain-crypto-js'][0], '*')
  assert.ok(npm.chalk[0].includes('5.6.1') && pypi.telnyx[0].includes('4.87.1'))
  for (const good of ['react', 'lodash', 'express', 'typescript', 'fsevents', 'esbuild', 'semver']) assert.notEqual(npm[good]?.[0], '*', good)
})

test('the command: 1 for a find, 0 for none, 2 for a wrong folder', () => {
  const { dir, save } = repo()
  const run = (...a) => spawnSync(process.execPath, [fileURLToPath(new URL('../src/cli.js', import.meta.url)), ...a], { encoding: 'utf8' })
  save({ 'package-lock.json': lock({ axios: '1.14.0' }) })
  assert.equal(run(dir).status, 0)
  save({ 'package-lock.json': lock({ axios: '1.14.1' }) })
  const r = run(dir)
  assert.equal(r.status, 1, r.stderr)
  assert.match(r.stdout, /axios@1\.14\.1 {2}MAL-2026-2307/)
  assert.equal(JSON.parse(run(dir, '--json').stdout).findings.length, 1)
  const plain = mkdtempSync(join(tmpdir(), 'pastlock-'))
  made.push(plain)
  assert.equal(run(plain).status, 2)
})
