#!/bin/sh
# Logflare startup (mirrors what `supabase start` runs): migrate, then serve,
# with SIGTERM forwarded so `docker compose down` stops it cleanly.
./logflare eval Logflare.Release.migrate || exit $?
./logflare start --sname logflare &
BEAM_PID=$!
trap 'kill -TERM "$BEAM_PID" 2>/dev/null; n=0; while [ "$n" -lt 3 ] && kill -0 "$BEAM_PID" 2>/dev/null; do n=$((n+1)); sleep 1; done; kill -KILL "$BEAM_PID" 2>/dev/null' TERM
wait "$BEAM_PID"
code=$?
if [ "$code" -gt 128 ]; then wait "$BEAM_PID" 2>/dev/null; code2=$?; [ "$code2" -ne 127 ] && code=$code2; fi
exit "$code"
