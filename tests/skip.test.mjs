// node tests/skip.test.mjs
import { offWord } from '../hooks/guardoff.js'
import { unreachableSkip } from '../hooks/skip.js'

let failed = 0
const check = (name, cond) => { if (!cond) { failed++; console.log('FAIL', name) } }
const base = { readOk: true, server: 'https://api.x.example.com:6443', retarget: false, proxy: false, up: false }

check('connect failed: skip', unreachableSkip(base) === true)
check('connect worked: ask', unreachableSkip({ ...base, up: true }) === false)
check('connect could not be tried (no nc): ask', unreachableSkip({ ...base, up: null }) === false)
check('kubeconfig read fine but no cluster in it: skip', unreachableSkip({ ...base, server: '', up: null }) === true)
check('oc failed: ask, even with no server and a failed connect', unreachableSkip({ ...base, readOk: false, server: '' }) === false && unreachableSkip({ ...base, readOk: false }) === false)
check('proxy set: ask', unreachableSkip({ ...base, proxy: true }) === false && unreachableSkip({ ...base, proxy: true, server: '' }) === false)
check('retarget: ask', unreachableSkip({ ...base, retarget: true }) === false && unreachableSkip({ ...base, retarget: true, server: '' }) === false)

// what has to be typed to turn the guard off
check('non-prod: one press', offWord('nonprod', 'sandbox', false, false) === '')
check('prod: the name', offWord('prod', 'prod-eu', false, false) === 'prod-eu')
check('unlisted: the name', offWord('unlisted', 'finance', false, false) === 'finance')
check('prod, API down: one press', offWord('prod', 'prod-eu', true, false) === '')
check('prod, API down but a proxy is set: the name', offWord('prod', 'prod-eu', true, true) === 'prod-eu')
check('unreadable cluster: the word off', offWord('strict', '', false, false) === 'off')

if (failed) {
  console.log(failed + ' failed')
  process.exit(1)
}
console.log('skip: all passed')
