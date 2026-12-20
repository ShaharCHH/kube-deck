import { classify } from './classify.js'
import { approveActive, setApprove } from './approve.js'
import { audit, describeVerdict, matchedHits, record, redactResult } from './audit.js'
import { aws, awsSource } from './aws.js'
import { cluster, refreshCluster } from './cluster.js'
import { APPROVE_LABEL, FALSE_POSITIVE_LABEL, GUARD_REACH_TIMEOUT_MS } from './config.js'
import { guardOff, setLastSkip } from './guardoff.js'
import { exportPrefix, getPicked, syncEnvFile } from './picked.js'
import { probe } from './reach.js'
import { unreachableSkip } from './skip.js'
import { apiTarget } from './targets.js'

// What Claude's shell must be given so it matches the panel: everything picked, plus the AWS
// profile on show when it did not come from AWS_PROFILE (.aws-profile, or the only profile).
export async function shellExports($) {
  return { ...(aws.profile && awsSource !== 'env' ? { AWS_PROFILE: aws.profile } : {}), ...(await getPicked($)) }
}

// A proxy in the environment means oc may get through where a direct connect to the API fails.
async function proxySet($) {
  return Boolean(((await $.env.get('HTTPS_PROXY')) ?? '') || ((await $.env.get('https_proxy')) ?? ''))
}

// Called only when the guard would ask. A fresh TCP connect to the API (not the panel's 10 s old
// value) decides whether the cluster is dead; any error here means "ask as usual".
async function clusterUnreachable($, verdict) {
  try {
    if (verdict.retarget || !cluster.readOk) return false
    const proxy = await proxySet($)
    const target = cluster.server ? apiTarget(cluster.server) : null
    const up = !proxy && target ? await probe($, target.host, target.port, GUARD_REACH_TIMEOUT_MS) : null
    return unreachableSkip({ readOk: cluster.readOk, server: cluster.server, retarget: verdict.retarget, proxy, up })
  } catch {
    return false
  }
}

export function registerGuard(on) {
  // ---- the guard: ask on prod, redact secrets from the output, write the audit log
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const verdict = classify(e.command)
    // The picked AWS profile / kubeconfig reach the shell through the session's env file, so the
    // command runs as written. Only without that file are they put in front of the command.
    // The checks below look at the original command, so they are not fooled by a prefix.
    const vars = await shellExports($)
    const prefix = (await syncEnvFile($, vars)) ? '' : exportPrefix(vars)
    const go = (ev) => next(prefix ? { ...ev, command: prefix + ev.command } : ev)
    if (!verdict.touches) return go(e)

    // the kubeconfig or the project may have changed since the last call
    await refreshCluster($)

    const at = await $.clock.now()
    const auto = await approveActive($)
    const wouldAsk = verdict.mutating && (cluster.isProd || verdict.retarget)
    // guard off never asks; a dead cluster (prod or unlisted, no retarget) is not worth asking about either
    const unreachable = wouldAsk && !auto && !guardOff && (await clusterUnreachable($, verdict))
    const needsApproval = wouldAsk && !auto && !guardOff && !unreachable
    const matched = matchedHits(verdict)
    let falsePositive = false
    if (needsApproval) {
      let answer = 'Refuse' // a dismissed question must refuse
      try {
        answer = await $.ui.ask(describeVerdict(verdict, e.command), ['Run it', APPROVE_LABEL, FALSE_POSITIVE_LABEL, 'Refuse'])
      } catch {}
      if (answer === APPROVE_LABEL) {
        await setApprove($, true)
      } else if (answer === FALSE_POSITIVE_LABEL) {
        falsePositive = true
      } else if (answer !== 'Run it') {
        record(at, e.command, 'refused')
        await audit($, at, e.command, 'refused', verdict.retarget, matched)
        $.ui.invalidate('ui.render')
        return { deny: 'The user declined this cluster command. Do not retry it; ask what they want instead.' }
      }
    }
    if (verdict.mutating) {
      const outcome = guardOff
        ? 'guard-off'
        : unreachable
          ? 'unreachable'
          : falsePositive
            ? 'false-positive'
            : needsApproval
              ? 'approved'
              : wouldAsk
                ? 'auto'
                : 'non-prod'
      if (unreachable) setLastSkip($, at, cluster.name || '?')
      record(at, e.command, outcome)
      await audit($, at, e.command, outcome, verdict.retarget, matched)
      $.ui.invalidate('ui.render')
    }

    const result = await go(e)
    await refreshCluster($) // e.g. `oc project foo` just changed the namespace
    return await redactResult($, e.command, result)
  }).catch(async ($, e, next) => ({
    deny: next.called
      ? 'kube-deck failed after the command ran (' + next.error.kind + '), so its output was withheld as a precaution. Tell the user.'
      : 'The kube-deck guard failed (' + next.error.kind + '), so this command was not run. Tell the user.',
  }))
}
