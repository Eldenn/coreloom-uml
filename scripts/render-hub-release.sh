#!/bin/sh
# Writes the two files Coreloom Hub needs to install one version. Images come with their fingerprint.
# Usage: render-hub-release.sh <version> <api> <web> <postgres> <redis> <folder>
set -eu
version=$1 api=$2 web=$3 postgres=$4 redis=$5 out=$6

cd "$(dirname "$0")/.."
mkdir -p "$out"
sed "s|__VERSION__|$version|" hub/coreloom.yaml >"$out/coreloom.yaml"
sed "s|__API_IMAGE__|$api|; s|__WEB_IMAGE__|$web|; s|__POSTGRES_IMAGE__|$postgres|
  s|__REDIS_IMAGE__|$redis|" hub/compose.yaml >"$out/compose.yaml"
if grep -n '__[A-Z_]*__' "$out/coreloom.yaml" "$out/compose.yaml"; then
  echo "A placeholder is left in the release." >&2
  exit 1
fi
