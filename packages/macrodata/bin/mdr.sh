#!/bin/bash
#
# Runs an `mdr` command for the Claude Code plugin.
#
# Claude Code installs the plugin from git, which has no build output and no
# dependencies. Use the local build when there is one, else the npm package at
# this plugin's version. npx downloads it once and keeps it.
#

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MDR="$ROOT/dist/bin/mdr.js"

if [ ! -f "$MDR" ]; then
    VERSION=$(sed -n 's/^  "version": "\(.*\)",$/\1/p' "$ROOT/package.json")
    # Ask npx only for the path, so no npm process stays behind the command.
    MDR=$(npx --prefer-offline -y -p "@geoql/mdr@$VERSION" -c 'command -v mdr' | tail -n 1)
    if [ -z "$MDR" ]; then
        echo "mdr: could not download @geoql/mdr@$VERSION" >&2
        exit 1
    fi
fi

exec node "$MDR" "$@"
