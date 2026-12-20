// "Guard off" and the last skipped command. Never persisted, like approve-all: every new session
// starts guarded, and a plugin reload does too.

import { approveAll, setApprove } from './approve.js'

export let guardOff = false

// { at, name } of the last command run without a question because its cluster was unreachable
export let lastSkip = null

// What has to be typed to turn the guard off ('' = nothing, one press). Prod and unlisted: the cluster name,
// unless the API is known to be down and no proxy is set (then the guard would not ask anyway). A cluster
// that could not be read has no name to type, so it is the word "off".
export function offWord(level, name, apiDown, proxy) {
  if (level === 'strict') return 'off'
  if (level === 'prod' || level === 'unlisted') return apiDown && !proxy ? '' : name
  return ''
}

// A proxy in the environment means oc may get through where a direct connect to the API fails.
export async function proxySet($) {
  return Boolean(((await $.env.get('HTTPS_PROXY')) ?? '') || ((await $.env.get('https_proxy')) ?? ''))
}

export async function setGuardOff($, on) {
  if (guardOff === on) return
  guardOff = on
  if (on) {
    // an approve-all must not stay armed behind a switched-off guard
    if (approveAll) await setApprove($, false)
    $.ui.toast('kube-deck guard OFF. Still on: secret redaction, audit log')
  }
  $.ui.invalidate('ui.render')
}

// Back on by itself because the situation changed (no timer: only an event puts it back).
export async function rearmGuard($, reason) {
  if (!guardOff) return
  guardOff = false
  $.ui.toast('kube-deck guard back on: ' + reason)
  $.ui.invalidate('ui.render')
}

export function setLastSkip($, at, name) {
  lastSkip = { at, name }
  $.ui.invalidate('ui.render')
}
