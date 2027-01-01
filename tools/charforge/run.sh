#!/bin/bash
# Runs one Blender script for every fighter in parallel. Usage: CHARFORGE_WORK=<dir> run.sh <script.py> [args]
set -u
: "${CHARFORGE_WORK:?set CHARFORGE_WORK to the work folder}"
here="$(cd "$(dirname "$0")" && pwd)"
export BLENDER_USER_RESOURCES="$CHARFORGE_WORK/user"
mkdir -p "$CHARFORGE_WORK/log" "$CHARFORGE_WORK/out"
blender="${BLENDER:-/Applications/Blender.app/Contents/MacOS/Blender}"
s=$1; shift
for n in ${CH:-knight archer priestess ranger druid raider}; do "$blender" -b -P "$here/$s" -- "$@" "$n" > "$CHARFORGE_WORK/log/$n.log" 2>&1 & done; wait
grep -HE "^[A-Za-z]*Error|, line [0-9]+, in" "$CHARFORGE_WORK"/log/*.log | tail -16
