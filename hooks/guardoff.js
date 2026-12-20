// "Guard off" and the last skipped command. Never persisted, like approve-all: every new session
// starts guarded, and a plugin reload does too.

import { approveAll, setApprove } from './approve.js'

export let guardOff = false

// { at, name } of the last command run without a question because its cluster was unreachable
export let lastSkip = null

// Prod and unlisted clusters make you type the cluster name first, unless the API is known to be down
// (then the guard would not ask anyway, so a one-click off costs nothing).
export function needsTypedName(level, apiDown) {
  return (level === 'prod' || level === 'unlisted') && !apiDown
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
