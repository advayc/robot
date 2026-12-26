#!/bin/zsh
set -eu
cd "${0:A:h}"
if [[ ! -f dist/index.html ]]; then
  if [[ ! -f package-lock.json ]]; then
    echo 'The simulator files are missing. Extract the entire Robot folder and try again.' >&2
    exit 1
  fi
  if [[ ! -x node_modules/.bin/vite ]]; then
    npm ci
  fi
  npm run build
fi
exec python3 -B scripts/serve.py "$@"
