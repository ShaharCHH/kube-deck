// Pure logic, no `$`: may the guard skip its question because the cluster cannot be reached? (see tests/skip.test.mjs)
// Only ever called for a command the guard would ask about. Every doubt answers false, so the question is still asked.
//   readOk   `oc config view` ran and gave a kubeconfig (false = oc missing or failing)
//   server   the API URL in that kubeconfig ('' = no cluster in it)
//   retarget the command sets its own cluster (--server, --context, --kubeconfig, KUBECONFIG=)
//   proxy    HTTPS_PROXY / https_proxy is set, so oc may get through where a direct connect fails
//   up       the fresh TCP connect: true, false, or null (could not be tried: no nc, no usable address)
export function unreachableSkip({ readOk, server, retarget, proxy, up }) {
  if (retarget || proxy || !readOk) return false
  if (!server) return true // a readable kubeconfig with no cluster in it: there is nothing to run against
  return up === false
}
