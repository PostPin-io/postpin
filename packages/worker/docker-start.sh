#!/bin/sh
# The worker image runs in one of two modes:
#  - the server's worker (DATABASE_URL, Redis, bucket), the default in deploy/compose.yml
#  - a remote worker when POSTPIN_WORKER_KEY is set: it only talks to POSTPIN_URL's runner API
set -e
if [ -n "${POSTPIN_WORKER_KEY:-}" ]; then
	exec node --enable-source-maps /app/packages/worker/dist/headless.cjs "$@"
fi
exec node --enable-source-maps /app/packages/worker/dist/index.mjs "$@"
