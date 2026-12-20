// Pausing the AWS and cluster cards: the panel stops its background work for that card (the AWS login
// check, the reach polling, the kubeconfig re-read per prompt). It is about the panel, not safety:
// the guard never looks at this, and the AWS profile picked still reaches Claude's shell.
// Kept per project folder in $.store, like the todo list, so it survives a restart.

import { checkAws } from './aws.js'
import { refreshCluster } from './cluster.js'
import { guardOff } from './guardoff.js'
import { checkReach } from './reach.js'
import { repoKey } from './todos.js'

// both running by default
export let paused = { aws: false, cluster: false }

// The AWS login checks (startup, interval) stand still while the AWS card is paused.
export function awsPaused() {
  return paused.aws
}

// Reach polling stands still while the cluster card is paused, EXCEPT while the guard is off: the guard
// switches itself back on when the API goes DOWN -> UP, and that is only seen by polling.
export function reachPaused() {
  return paused.cluster && !guardOff
}

// Read this project's pause state. Called after loadTodos, so the project root is current.
export async function loadPause($) {
  const stored = await $.store.get(repoKey('pause'))
  paused = { aws: stored?.aws === true, cluster: stored?.cluster === true }
  $.ui.invalidate('ui.render')
}

// Pause or resume one card ('aws' | 'cluster'). Resuming refreshes at once, so nothing acts on a stale
// "signed in" or "up" from before the pause.
export async function setPaused($, which, on) {
  if (which !== 'aws' && which !== 'cluster') return
  if (paused[which] === on) return
  paused = { ...paused, [which]: on }
  await $.store.set(repoKey('pause'), paused)
  $.ui.invalidate('ui.render')
  if (on) return
  if (which === 'aws') {
    await checkAws($, true)
  } else {
    await refreshCluster($)
    await checkReach($)
  }
}
