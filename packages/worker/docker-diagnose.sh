#!/bin/sh
# docker run --rm [--gpus all] [--device /dev/dri …] ghcr.io/postpin-io/postpin-worker diagnose
# What the worker finds on this machine, and a test encode with every encoder that works
exec node --enable-source-maps /app/packages/worker/dist/headless.cjs --diagnose "$@"
