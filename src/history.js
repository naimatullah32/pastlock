import { spawn, spawnSync } from 'node:child_process'
import { LOCKFILES, readLock } from './lock.js'

const MAX = 1 << 30
function git(cwd, ...args) {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', maxBuffer: MAX })
  if (r.error) throw new Error(r.error.code === 'ENOENT' ? 'git is not installed' : r.error.message)
  if (r.status) throw new Error(r.stderr.trim().replace(/^fatal: /, ''))
  return r.stdout
}

/** Every change of every lockfile on every branch, oldest first. */
export function changes(cwd) {
  const log = git(cwd, '-c', 'core.quotePath=false', 'log', '--all', '--topo-order', '--reverse', '-m', '--raw', '--no-abbrev', '--no-renames', '--format=%x00%H%x09%ct%x09%an%x09%P%x09%s', '--', ...LOCKFILES)
  const seen = new Map()
  for (const block of log.split('\0').slice(1)) {
    const [head, ...lines] = block.split('\n')
    const [commit, time, author, parents, ...subject] = head.split('\t')
    for (const line of lines) {
      const m = /^:\d+ \d+ ([0-9a-f]+) ([0-9a-f]+) [A-Z]\d*\t(.+)$/.exec(line)
      if (!m) continue
      const [, before, after, path] = m
      const key = `${commit} ${path}`
      // A merge is listed once for each parent. What it leaves behind is the same.
      if (seen.has(key)) seen.get(key).before.push(before)
      else seen.set(key, { commit, time: Number(time) * 1000, author, subject: subject.join('\t'), path, parents: parents.split(' ').length, before: [before], after })
    }
  }
  return [...seen.values()]
}

/** Reads many files out of git in one go, one at a time, so that a long history fits in memory. */
export function blobs(cwd, ids, onBlob) {
  return new Promise((done, fail) => {
    const cat = spawn('git', ['-C', cwd, 'cat-file', '--batch'], { stdio: ['pipe', 'pipe', 'pipe'] })
    let chunks = []
    let size = 0
    let want
    let next = 0
    let problem = ''
    const step = () => {
      for (;;) {
        if (!want) {
          const at = chunks.findIndex((c) => c.includes(10))
          if (at < 0) return
          const all = Buffer.concat(chunks)
          const end = all.indexOf(10)
          const [id, type, length] = all.subarray(0, end).toString().split(' ')
          chunks = [all.subarray(end + 1)]
          size = chunks[0].length
          if (type !== 'blob') {
            onBlob(ids[next++] ?? id, undefined)
            continue
          }
          want = Number(length) + 1
        }
        if (size < want) return
        const all = Buffer.concat(chunks)
        onBlob(ids[next++], all.subarray(0, want - 1).toString('utf8'))
        chunks = [all.subarray(want)]
        size = chunks[0].length
        want = undefined
      }
    }
    cat.stdout.on('data', (c) => {
      chunks.push(c)
      size += c.length
      step()
    })
    cat.stderr.on('data', (c) => (problem += c))
    cat.on('error', fail)
    cat.on('close', (code) => (code ? fail(new Error(problem.trim())) : done()))
    cat.stdin.on('error', () => {})
    cat.stdin.end(ids.join('\n') + '\n')
  })
}

/** npm and Yarn write where a package came from. A private registry can have its own package with the same name. */
const PUBLIC = /^https?:\/\/(registry\.npmjs\.org|registry\.yarnpkg\.com|registry\.npmmirror\.com|pypi\.org|files\.pythonhosted\.org)\//
const isPrivate = (from) => /^https?:/.test(from ?? '') && !PUBLIC.test(from)

export function match(packages, list) {
  const hits = new Map()
  for (const p of packages) {
    const [versions, id, date] = (Object.hasOwn(list[p.eco], p.name) && list[p.eco][p.name]) || []
    if (!versions || (versions !== '*' && !versions.includes(p.version)) || /-security(\.\d+)?$/.test(p.version)) continue
    hits.set(`${p.eco} ${p.name}@${p.version}`, { eco: p.eco, name: p.name, version: p.version, id, date, elsewhere: isPrivate(p.from) || undefined })
  }
  return hits
}

/** Looks through all of history. Gives one entry for each malicious version in each lockfile. */
export async function scan(cwd, list, { onProgress } = {}) {
  const root = git(cwd, 'rev-parse', '--show-toplevel').trim()
  const shallow = git(root, 'rev-parse', '--is-shallow-repository').trim() === 'true'
  const all = changes(root)
  if (!all.length) return { findings: [], files: 0, versions: 0, commits: 0, packages: 0, unread: 0, shallow, last: 0 }
  const NONE = /^0+$/
  const wanted = new Map()
  for (const c of all) for (const id of [...c.before, c.after]) if (!NONE.test(id) && !wanted.has(id)) wanted.set(id, c.path)
  const found = new Map()
  let unread = 0
  let packages = 0
  let done = 0
  await blobs(root, [...wanted.keys()], (id, text) => {
    const list_ = text === undefined ? undefined : readLock(wanted.get(id), text)
    if (list_) packages += list_.length
    else unread++
    found.set(id, list_ ? match(list_, list) : new Map())
    onProgress?.(++done, wanted.size)
  })
  const EMPTY = new Map()
  const at = (id) => found.get(id) ?? EMPTY
  const results = new Map()
  const short = ({ commit, time, author, subject }) => ({ commit, time, author, subject })
  for (const c of all) {
    for (const [key, hit] of at(c.after)) {
      const id = `${key} ${c.path}`
      if (!results.has(id)) results.set(id, { ...hit, path: c.path, in: [], out: [] })
      // A merge that has the file from one of its parents brings nothing new.
      if (c.before.length >= c.parents && !c.before.some((b) => at(b).has(key))) results.get(id).in.push(short(c))
    }
    for (const b of c.before) for (const key of at(b).keys()) if (!at(c.after).has(key)) results.get(`${key} ${c.path}`)?.out.push(short(c))
  }
  // Still there today, on this branch or on another?
  const heads = git(root, 'for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes', 'refs/tags').trim().split('\n').filter((r) => r && !r.endsWith('/HEAD'))
  const now = (ref, path) => {
    const r = spawnSync('git', ['-C', root, 'rev-parse', '--verify', '-q', `${ref}:${path}`], { encoding: 'utf8' })
    return r.status ? undefined : r.stdout.trim()
  }
  const findings = [...results.entries()].map(([id, r]) => {
    const key = id.slice(0, id.length - r.path.length - 1)
    const exact = list[r.eco][r.name][0] !== '*'
    const gone = r.out.at(-1)?.time
    // A whole package can be listed years after somebody used it, when its name had changed hands.
    const long = !exact && gone !== undefined && Date.parse(r.date) - gone > 180 * 86400000
    const out = r.out.filter((o, i, a) => a.findIndex((x) => x.commit === o.commit) === i)
    return { ...r, unsure: r.elsewhere ? 'private' : long ? 'early' : undefined, out, today: at(now('HEAD', r.path)).has(key), refs: heads.filter((h) => at(now(h, r.path)).has(key)).map((h) => h.replace(/^refs\/(heads|remotes|tags)\//, '')) }
  })
  findings.sort((a, b) => (a.unsure ? 1 : 0) - (b.unsure ? 1 : 0) || Number(b.today) - Number(a.today) || (b.in[0]?.time ?? 0) - (a.in[0]?.time ?? 0))
  return { findings, files: new Set(all.map((c) => c.path)).size, versions: wanted.size, commits: new Set(all.map((c) => c.commit)).size, packages, unread, shallow, last: all.reduce((n, c) => Math.max(n, c.time), 0) }
}
