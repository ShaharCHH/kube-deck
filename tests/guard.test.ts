import { expect, mock, test as baseTest } from 'claude-code/testing'

// Every test answers $.ui.toast, so a failing test's output is not buried in "no implementation
// for ui.toast" lines.
let toasts: string[] = []
const test: typeof baseTest = ((name: string, body: any) =>
  baseTest(name, ($: any, on: any) => {
    toasts = []
    on('ui.toast', (_$: any, e: any) => {
      toasts.push(JSON.stringify(e))
      return { value: undefined }
    })
    return body($, on)
  })) as any

const KUBECONFIG_JSON = JSON.stringify({
  clusters: [{ name: 'api-x', cluster: { server: 'https://api.x.example.com:6443' } }],
  contexts: [{ context: { namespace: 'payments' } }],
})
const SECRET_YAML = 'apiVersion: v1\ndata:\n  password: c3VwZXJzZWNyZXQ=\nkind: Secret\nmetadata:\n  name: demo\n'

// Sets up the world beneath the plugin and returns what the plugin did to it.
// nc: what a TCP connect to the API does ('up' by default); oc: what `oc config view` gives; env: extra variables
function world(on: any, opts: { kubeconfig: string; answer?: string; nc?: 'up' | 'down'; oc?: 'ok' | 'fail' | 'nocluster'; env?: Record<string, string>; server?: string }) {
  const clock = mock.clock(on, { now: 1_700_000_000_000 })
  mock.store(on)
  // changeable while a test runs: process.run and the env can only be mocked once per test
  const ctl = { nc: opts.nc ?? 'up', server: opts.server ?? 'https://api.x.example.com:6443', ncThrows: false, noG: false, usage: false }
  const env: Record<string, string> = { KUBECONFIG: opts.kubeconfig, HOME: '/home/t', ...(opts.env ?? {}) }
  mock.env(on, env)
  const seen = { asks: [] as string[], ran: [] as string[], audit: [] as any[], modes: [] as string[], nc: [] as string[], env, ctl }

  on('session.root', () => ({ value: '/work/my-repo' }))
  on('process.run', (_$: any, e: any) => {
    const argv: string[] = e.argv
    if (argv[0] === 'oc') {
      if (opts.oc === 'fail') return { value: { exitCode: 1, stdout: '', stderr: 'oc: not found' } }
      if (opts.oc === 'nocluster') return { value: { exitCode: 0, stdout: JSON.stringify({ clusters: null, contexts: null }), stderr: '' } }
      return { value: { exitCode: 0, stdout: KUBECONFIG_JSON.replace('https://api.x.example.com:6443', ctl.server), stderr: '' } }
    }
    if (argv[0] === 'nc') {
      if (ctl.ncThrows) throw new Error('boom')
      seen.nc.push(argv.slice(1).join(' '))
      // a netcat without -G (or one that only prints usage) exits 1 with a usage message, not "down"
      if (ctl.usage || (ctl.noG && argv.includes('-G'))) return { value: { exitCode: 1, stdout: '', stderr: 'nc: invalid option -- G\nusage: nc [-options] host port' } }
      return { value: { exitCode: ctl.nc === 'down' ? 1 : 0, stdout: '', stderr: '' } }
    }
    if (argv[0] === 'chmod') seen.modes.push(argv[1] + ' ' + argv[2])
    if (argv[0] === 'sh' && /umask 077/.test(argv[2] ?? '') && /tee -a/.test(argv[2])) seen.audit.push(JSON.parse(String(e.init?.stdin).trim()))
    return { value: { exitCode: 0, stdout: '', stderr: '' } }
  })
  // $.ui.ask is a tool.call of AskUserQuestion: answer it as the person would
  on('tool.call', { tool: 'AskUserQuestion' } as any, (_$: any, e: any) => {
    const q = e.questions[0].question
    seen.asks.push(q)
    return { result: { questions: e.questions, answers: { [q]: opts.answer ?? 'Run it' } } }
  })
  // the engine's own Bash: records the command and prints a secret for `get secret`
  on('tool.call', { tool: 'Bash' } as any, (_$: any, e: any) => {
    seen.ran.push(e.command)
    const stdout = /get secret/.test(e.command) ? SECRET_YAML : 'ok'
    return { result: { stdout, stderr: '', interrupted: false } }
  })
  return { clock, seen, ctl }
}

test('prod: a refused change is denied and audited, a read passes', async ($, on) => {
  const { seen } = world(on, { kubeconfig: '/k/prod-east.kubeconfig', answer: 'Refuse' })
  const denied: any = await $.tool.call({ tool: 'Bash', command: 'oc delete pod x' } as any)
  expect(String(denied.deny)).toContain('declined')
  expect(seen.ran).toEqual([])
  expect(seen.audit.at(-1).outcome).toBe('refused')
  expect(seen.audit.at(-1).prod).toBe(true)
  // audit log holds full command lines: private dir and file
  expect(seen.modes).toContain('700 /home/t/.kube-deck')
  expect(seen.modes).toContain('600 /home/t/.kube-deck/audit.jsonl')

  const read: any = await $.tool.call({ tool: 'Bash', command: 'oc get pods' } as any)
  expect(read.deny).toBeUndefined()
  expect(seen.asks.length).toBe(1)
})

test('prod: an approved change runs and is audited', async ($, on) => {
  const { seen } = world(on, { kubeconfig: '/k/prod-east.kubeconfig', answer: 'Run it' })
  await $.tool.call({ tool: 'Bash', command: 'oc scale deploy/x --replicas=0' } as any)
  expect(seen.ran).toEqual(['oc scale deploy/x --replicas=0'])
  expect(seen.audit.at(-1).outcome).toBe('approved')
})

test('non-prod: changes run without a question', async ($, on) => {
  const { seen } = world(on, { kubeconfig: '/k/sandbox.kubeconfig' })
  await $.tool.call({ tool: 'Bash', command: 'oc delete pod x' } as any)
  expect(seen.asks.length).toBe(0)
  expect(seen.audit.at(-1).outcome).toBe('non-prod')
})

// Only a name on the NONPROD list is trusted. A cluster nobody called "prod" is "unlisted" and asked.
test('a cluster whose name is on neither list is asked, like prod', async ($, on) => {
  const { seen } = world(on, { kubeconfig: '/k/finance-east.kubeconfig', answer: 'Refuse' })
  const denied: any = await $.tool.call({ tool: 'Bash', command: 'oc delete pod x' } as any)
  expect(String(denied.deny)).toContain('declined')
  expect(seen.asks[0]).toContain('not marked non-prod')
  await $.tool.call({ tool: 'Bash', command: 'oc get pods' } as any) // a read still passes
  expect(seen.ran).toEqual(['oc get pods'])
})

test('the folder never marks a cluster non-prod (a home directory called devops)', async ($, on) => {
  const { seen } = world(on, { kubeconfig: '/home/devops/.kube/finance-east.kubeconfig', answer: 'Refuse' })
  await $.tool.call({ tool: 'Bash', command: 'oc delete pod x' } as any)
  expect(seen.asks.length).toBe(1)
})

test('prod wins over the non-prod list (sandbox-prod is asked)', async ($, on) => {
  const a = world(on, { kubeconfig: '/k/sandbox-prod.kubeconfig', answer: 'Refuse' })
  await $.tool.call({ tool: 'Bash', command: 'oc delete pod x' } as any)
  expect(a.seen.asks.length).toBe(1)
})

test('a name on the non-prod list is trusted (digits and dashes around it are fine)', async ($, on) => {
  const { seen } = world(on, { kubeconfig: '/k/sno-sandbox1234-opentlc-com.kubeconfig' })
  await $.tool.call({ tool: 'Bash', command: 'oc delete pod x' } as any)
  expect(seen.asks.length).toBe(0)
  expect(seen.audit.at(-1).outcome).toBe('non-prod')
})

test('devops is not dev', async ($, on) => {
  const { seen } = world(on, { kubeconfig: '/k/devops-east.kubeconfig', answer: 'Refuse' })
  await $.tool.call({ tool: 'Bash', command: 'oc delete pod x' } as any)
  expect(seen.asks.length).toBe(1)
})

test('approve-all skips the question, then expires after 15 minutes', async ($, on) => {
  const { clock, seen } = world(on, { kubeconfig: '/k/prod-east.kubeconfig', answer: 'Run it' })
  await $.command.run({ command: 'approve-all', args: '' })
  await $.tool.call({ tool: 'Bash', command: 'oc delete pod a' } as any)
  expect(seen.asks.length).toBe(0)
  expect(seen.audit.at(-1).outcome).toBe('auto')

  await clock.advance(16 * 60 * 1000)
  await $.tool.call({ tool: 'Bash', command: 'oc delete pod b' } as any)
  expect(seen.asks.length).toBe(1)
  expect(seen.audit.at(-1).outcome).toBe('approved')
})

test('secrets typed into a command are masked in the audit log, but the command runs as written', async ($, on) => {
  const { seen } = world(on, { kubeconfig: '/k/sandbox.kubeconfig' })
  const cmd = 'oc create secret generic db --from-literal=password=hunter2 --from-literal=user=bob'
  await $.tool.call({ tool: 'Bash', command: cmd } as any)
  expect(seen.ran).toEqual([cmd]) // unchanged: only the log copy is masked
  const logged = JSON.stringify(seen.audit.at(-1))
  expect(logged).not.toContain('hunter2')
  expect(logged).toContain('--from-literal=user=')

  await $.tool.call({ tool: 'Bash', command: 'oc login -u admin -p s3cretpw https://api.x.example.com:6443' } as any)
  expect(JSON.stringify(seen.audit.at(-1))).not.toContain('s3cretpw')
})

test('secret values never reach the model', async ($, on) => {
  world(on, { kubeconfig: '/k/sandbox.kubeconfig' })
  const r: any = await $.tool.call({ tool: 'Bash', command: 'oc get secret demo -o yaml' } as any)
  expect(JSON.stringify(r)).not.toContain('c3VwZXJzZWNyZXQ')
  expect(String(r.result.stdout)).toContain('<redacted>')
})

test('the question names what the classifier matched, and "not a cluster command" runs it and is logged', async ($, on) => {
  const { seen } = world(on, { kubeconfig: '/k/prod-east.kubeconfig', answer: 'Not a cluster command (run it, report it)' })
  await $.tool.call({ tool: 'Bash', command: 'oc -n x delete pod y && oc scale deploy/z --replicas=0' } as any)
  expect(seen.asks[0]).toContain('Matched: oc delete pod, oc scale deploy/z')
  expect(seen.ran.length).toBe(1)
  expect(seen.audit.at(-1).outcome).toBe('false-positive')
  expect(seen.audit.at(-1).matched).toEqual(['oc delete pod', 'oc scale deploy/z'])
})

// ---- unreachable cluster: a dead kubeconfig must not ask on every command
test('prod, API does not answer: the change runs without a question, audited as unreachable', async ($, on) => {
  const { seen } = world(on, { kubeconfig: '/k/sno.kubeconfig', nc: 'down' })
  await $.tool.call({ tool: 'Bash', command: 'oc delete pod x' } as any)
  expect(seen.asks.length).toBe(0)
  expect(seen.ran).toEqual(['oc delete pod x'])
  expect(seen.audit.at(-1).outcome).toBe('unreachable')
  expect(seen.nc.at(-1)).toBe('-z -G 1 -w 1 api.x.example.com 6443') // a fresh, short connect to the API
})

test('prod, API answers: still asked', async ($, on) => {
  const { seen } = world(on, { kubeconfig: '/k/sno.kubeconfig', nc: 'up', answer: 'Refuse' })
  await $.tool.call({ tool: 'Bash', command: 'oc delete pod x' } as any)
  expect(seen.asks.length).toBe(1)
})

test('a readable kubeconfig with no cluster in it: nothing to reach, no question', async ($, on) => {
  const { seen } = world(on, { kubeconfig: '/k/sno.kubeconfig', oc: 'nocluster' })
  await $.tool.call({ tool: 'Bash', command: 'oc delete pod x' } as any)
  expect(seen.asks.length).toBe(0)
  expect(seen.audit.at(-1).outcome).toBe('unreachable')
})

test('HTTPS_PROXY set: a failed direct connect proves nothing, still asked', async ($, on) => {
  const { seen } = world(on, { kubeconfig: '/k/sno.kubeconfig', nc: 'down', env: { HTTPS_PROXY: 'http://proxy:3128' }, answer: 'Refuse' })
  await $.tool.call({ tool: 'Bash', command: 'oc delete pod x' } as any)
  expect(seen.asks.length).toBe(1)
})

test('lower-case https_proxy counts too', async ($, on) => {
  const { seen } = world(on, { kubeconfig: '/k/sno.kubeconfig', nc: 'down', env: { https_proxy: 'http://proxy:3128' }, answer: 'Refuse' })
  await $.tool.call({ tool: 'Bash', command: 'oc delete pod x' } as any)
  expect(seen.asks.length).toBe(1)
})

test('oc itself failing is not "unreachable": still asked', async ($, on) => {
  const { seen } = world(on, { kubeconfig: '/k/sno.kubeconfig', oc: 'fail', nc: 'down', answer: 'Refuse' })
  await $.tool.call({ tool: 'Bash', command: 'oc delete pod x' } as any)
  expect(seen.asks.length).toBe(1)
})

test('a command that picks its own cluster is asked even when the active one is dead', async ($, on) => {
  const { seen } = world(on, { kubeconfig: '/k/sno.kubeconfig', nc: 'down', answer: 'Refuse' })
  await $.tool.call({ tool: 'Bash', command: 'oc login --server https://api.other.example.com:6443' } as any)
  await $.tool.call({ tool: 'Bash', command: 'oc --context other delete pod x' } as any)
  expect(seen.asks.length).toBe(2)
})

test('the reach check failing unexpectedly asks as usual', async ($, on) => {
  const { seen, ctl } = world(on, { kubeconfig: '/k/sno.kubeconfig', answer: 'Refuse' })
  ctl.ncThrows = true
  await $.tool.call({ tool: 'Bash', command: 'oc delete pod x' } as any)
  expect(seen.asks.length).toBe(1)
})

// ---- guard off
test('guard off: no question on prod, audited as guard-off, output still redacted, approve-all cleared', async ($, on) => {
  const { seen } = world(on, { kubeconfig: '/k/prod-east.kubeconfig', answer: 'Refuse' })
  await $.command.run({ command: 'approve-all', args: '' })
  const wrong: any = await $.command.run({ command: 'guard', args: 'off' })
  expect(String(wrong.text)).toContain('prod-east') // prod: the name must be typed
  await $.command.run({ command: 'guard', args: 'off nope' })
  await $.tool.call({ tool: 'Bash', command: 'oc delete pod a' } as any)
  expect(seen.audit.at(-1).outcome).toBe('auto') // a wrong name leaves everything as it was: approve-all still armed

  await $.command.run({ command: 'guard', args: 'off prod-east' })
  expect(toasts.join('|')).toContain('kube-deck guard OFF. Still on: secret redaction, audit log')
  await $.tool.call({ tool: 'Bash', command: 'oc delete pod b' } as any)
  expect(seen.asks.length).toBe(0)
  expect(seen.audit.at(-1).outcome).toBe('guard-off')
  // approve-all was switched off with it, and cannot be turned on while the guard is off
  const aa: any = await $.command.run({ command: 'approve-all', args: '' })
  expect(String(aa.text)).toContain('guard is off')
  // a retarget is not asked either
  await $.tool.call({ tool: 'Bash', command: 'oc --context other delete pod c' } as any)
  expect(seen.asks.length).toBe(0)
  const r: any = await $.tool.call({ tool: 'Bash', command: 'oc get secret demo -o yaml' } as any)
  expect(JSON.stringify(r)).not.toContain('c3VwZXJzZWNyZXQ')

  await $.command.run({ command: 'guard', args: 'on' })
  await $.tool.call({ tool: 'Bash', command: 'oc delete pod d' } as any)
  expect(seen.asks.length).toBe(1) // asked: the approve-all from before was cleared
})

test('guard off on a non-prod cluster takes no typed name', async ($, on) => {
  const { seen } = world(on, { kubeconfig: '/k/sandbox.kubeconfig' })
  await $.command.run({ command: 'guard', args: 'off' })
  await $.tool.call({ tool: 'Bash', command: 'oc delete pod x' } as any)
  expect(seen.audit.at(-1).outcome).toBe('guard-off') // even where nothing would have been asked
})

test('guard off is re-armed when the API server changes', async ($, on) => {
  const { seen, ctl } = world(on, { kubeconfig: '/k/sandbox.kubeconfig' })
  await $.command.run({ command: 'guard', args: 'off' })
  await $.tool.call({ tool: 'Bash', command: 'oc get pods' } as any)
  expect(toasts.join('|')).not.toContain('guard back on')
  ctl.server = 'https://api.y.example.com:6443'
  await $.tool.call({ tool: 'Bash', command: 'oc get pods' } as any)
  expect(toasts.join('|')).toContain('guard back on: cluster changed')
})

// ---- nc quirks
test('a netcat without -G: the usage error is retried without it, and a dead API is still skipped', async ($, on) => {
  const { seen, ctl } = world(on, { kubeconfig: '/k/sno.kubeconfig', nc: 'down' })
  ctl.noG = true
  await $.tool.call({ tool: 'Bash', command: 'oc delete pod x' } as any)
  expect(seen.nc).toEqual(['-z -G 1 -w 1 api.x.example.com 6443', '-z -w 1 api.x.example.com 6443'])
  expect(seen.asks.length).toBe(0)
  await $.tool.call({ tool: 'Bash', command: 'oc delete pod y' } as any)
  expect(seen.nc.at(-1)).toBe('-z -w 1 api.x.example.com 6443') // -G is never tried again
  expect(seen.nc.length).toBe(3)
})

test('a usage error is "could not check", never "down": the guard still asks', async ($, on) => {
  const { seen, ctl } = world(on, { kubeconfig: '/k/sno.kubeconfig', nc: 'down', answer: 'Refuse' })
  ctl.usage = true
  await $.tool.call({ tool: 'Bash', command: 'oc delete pod x' } as any)
  expect(seen.asks.length).toBe(1)
})

// ---- guard off on a cluster that cannot be read: the word "off"
test('guard off with an unreadable cluster needs the word off', async ($, on) => {
  const { seen } = world(on, { kubeconfig: '/k/sno.kubeconfig', oc: 'fail', answer: 'Refuse' })
  const r: any = await $.command.run({ command: 'guard', args: 'off' })
  expect(String(r.text)).toContain('/guard off off')
  await $.tool.call({ tool: 'Bash', command: 'oc delete pod x' } as any)
  expect(seen.asks.length).toBe(1)
  await $.command.run({ command: 'guard', args: 'off off' })
  await $.tool.call({ tool: 'Bash', command: 'oc delete pod y' } as any)
  expect(seen.asks.length).toBe(1)
  expect(seen.audit.at(-1).outcome).toBe('guard-off')
})

test('a paused cluster card does not loosen the guard: a mutating command on prod still asks', async ($, on) => {
  const { seen } = world(on, { kubeconfig: '/k/prod-east.kubeconfig', answer: 'Refuse' })
  await $.command.run({ command: 'deck', args: 'pause cluster' })
  const r: any = await $.tool.call({ tool: 'Bash', command: 'oc delete pod x' } as any)
  expect(seen.asks.length).toBe(1)
  expect(r.deny).toBeDefined()
})
