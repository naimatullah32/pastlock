import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
export { scan, match } from './history.js'
export { readLock } from './lock.js'

/** The list that comes with this version, or one you built yourself. */
export const loadList = (file = new URL('../data/malware.json.gz', import.meta.url)) => JSON.parse(gunzipSync(readFileSync(file)))
