#!/usr/bin/env node
import { existsSync } from 'node:fs'
import { parseArgs, styleText } from 'node:util'
import { loadList, scan } from './index.js'

const HELP = `pastlock looks for malicious packages in the whole git history of your lockfiles

  pastlock [folder]

  --json         print everything as JSON
  --list file    use a malware list you built yourself, see scripts/build-data.py
  --help

Nothing is installed, run or sent anywhere.
Exit code 1 means that a malicious version was found.`

const fail = (message) => {
  console.error(message)
  process.exit(2)
}
let args
try {
  args = parseArgs({ allowPositionals: true, options: { json: { type: 'boolean' }, list: { type: 'string' }, help: { type: 'boolean', short: 'h' } } })
} catch (e) {
  fail(e.message)
}
const { values, positionals } = args
if (values.help) {
  console.log(HELP)
  process.exit(0)
}
const folder = positionals[0] ?? '.'
if (!existsSync(folder)) fail(`There is no folder ${folder}`)
if (values.list && !existsSync(values.list)) fail(`There is no file ${values.list}`)

const paint = (style, text) => (process.stdout.isTTY || process.env.FORCE_COLOR ? styleText(style, text) : text)
const day = (ms) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ')
const count = (n, word) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`
const span = (ms) => (ms < 7200000 ? count(Math.max(1, Math.round(ms / 60000)), 'minute') : ms < 172800000 ? count(Math.round(ms / 3600000), 'hour') : count(Math.round(ms / 86400000), 'day'))
const who = (c) => `${day(c.time)}  ${c.commit.slice(0, 9)}  ${c.author}: ${c.subject.length > 60 ? `${c.subject.slice(0, 57)}...` : c.subject}`

const list = loadList(values.list)
const r = await scan(folder, list, {
  onProgress: process.stderr.isTTY ? (n, all) => (n % 25 === 0 || n === all) && process.stderr.write(n === all ? '\r\x1b[K' : `\rReading lockfile versions ${n}/${all}`) : undefined
}).catch((e) => fail(e.message))
const sure = r.findings.filter((f) => !f.unsure)
const unsure = r.findings.filter((f) => f.unsure)

if (values.json) console.log(JSON.stringify({ list: list.date, ...r }, null, 2))
else {
  console.log(`${count(r.versions, 'version')} of ${count(r.files, 'lockfile')} in ${count(r.commits, 'commit')}. Malware list of ${list.date}.\n`)
  const show = (f) => {
    const [first] = f.in
    const last = f.out.at(-1)
    console.log(`${paint(['bold', f.unsure ? 'yellow' : 'red'], `${f.name}@${f.version}`)}  ${f.id}  ${f.path}`)
    if (first) console.log(`  in    ${who(first)}`)
    if (f.today) console.log(paint('red', '  still in your lockfile today'))
    else if (last) console.log(`  out   ${who(last)}${first && last.time > first.time ? `  (${span(last.time - first.time)})` : ''}`)
    const refs = f.refs.filter((x, i, a) => a.indexOf(x) === i)
    if (!f.today && refs.length) console.log(paint('yellow', `  still on ${refs.slice(0, 3).join(', ')}${refs.length > 3 ? ` and ${refs.length - 3} more` : ''}`))
    if (f.unsure === 'private') console.log('  came from a private registry, so it may be a different package with the same name')
    if (f.unsure === 'early') console.log(`  was listed on ${f.date}, long after you removed it, so it may have been harmless then`)
    console.log(`  https://osv.dev/vulnerability/${f.id}\n`)
  }
  sure.forEach(show)
  if (unsure.length) {
    console.log(paint('bold', 'Check these yourself\n'))
    unsure.forEach(show)
  }
  if (sure.length) console.log('A version in the lockfile was not always installed. If it was, on a laptop or in CI,\ntreat every password, key and token on that machine as stolen.')
  else console.log(paint('green', 'No known malicious version was ever committed.'))
  if (r.shallow) console.log('\nThis is a shallow clone, so most of the history is not here. Run git fetch --unshallow first.')
  if (r.unread) console.log(`\n${count(r.unread, 'lockfile version')} could not be read, for example because of merge conflicts.`)
  if (!r.files) console.log('\nThere is no lockfile in this history, so there was nothing to check.')
  if (Date.now() - Date.parse(list.date) > 30 * 86400000) console.log('\nThe malware list is more than a month old. Update pastlock to get a new one.')
}
process.exitCode = sure.length ? 1 : 0
