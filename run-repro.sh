#!/usr/bin/env bash
# In-container control runs. Demonstrates that WITHOUT the VS Code forwarder
# (hitting 127.0.0.1 directly inside the container) the full body always arrives,
# even at the same slow read rate that truncates through the forwarder on the host.
#
# Start the server first (node server.js) in another terminal, then run this.
set -u
URL_BASE="http://127.0.0.1:8080"
EXPECTED=10485760

run() {
    local label="$1" url="$2" rate="${3:-}"
    local args=(-s -o /dev/null -w "size=%{size_download} exit=%{exitcode} time=%{time_total}s")
    [ -n "$rate" ] && args+=(--limit-rate "$rate")
    printf '%-28s ' "$label"
    curl "${args[@]}" "$url"
    echo
}

echo "=== in-container, no forwarder (expect full ${EXPECTED} bytes, exit=0) ==="
run "chunked / slow 300k:" "$URL_BASE/?mode=chunked" 300k
run "chunked / full speed:" "$URL_BASE/?mode=chunked"
run "content-length / slow 300k:" "$URL_BASE/?mode=cl" 300k
