#!/usr/bin/env bash
# CI only: run one disposable stock Core stack from the verified digests.
set -euo pipefail
manifest="${1:?manifest path required}"
config="${2:?compose path required}"
compose() {
  KNOTPLANE_ADMIN_BIND=127.0.0.1 KNOTPLANE_ROUTE_BIND=127.0.0.1 \
    KNOTPLANE_ADMIN_PORT=15430 KNOTPLANE_SITES_PORT=15431 KNOTPLANE_HTTP_PORT=15080 \
    KNOTPLANE_HTTPS_PORT=15443 KNOTPLANE_CONSOLE_TUNNEL_PORT=15432 \
    docker compose --project-name knotplane-release-smoke --env-file "$manifest" --file "$config" "$@"
}
cleanup() {
  local result=$?
  if ((result != 0)); then compose logs --tail 40 control agent >&2 || true; fi
  compose down --volumes >/dev/null 2>&1 || true
}
trap cleanup EXIT
compose config --quiet
compose up -d
for ((attempt=1; attempt<=45; attempt++)); do
  if curl -fsS --max-time 2 http://localhost:15430/ >/dev/null &&
    compose exec -T control test -s /data/setup-token &&
    compose exec -T control node -e 'const req=require("node:http").get({socketPath:"/run/knotplane/agent.sock",path:"/health",timeout:2000},res=>{res.resume();if(res.statusCode!==200)process.exitCode=1});req.on("timeout",()=>req.destroy());req.on("error",()=>process.exitCode=1)' ; then
    echo "Verified release: Control and Agent responded on the isolated Docker runner"
    exit 0
  fi
  sleep 2
done
echo "Control or Agent did not become ready" >&2
exit 1
