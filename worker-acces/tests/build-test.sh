#!/bin/sh
# Assemble le Worker pour les tests locaux (jamais déployé).
cd "$(dirname "$0")/.." && ${ESBUILD:-npx esbuild} index.js --bundle --format=esm --loader:.html=text --outfile=tests/dist/worker.js --log-level=warning
