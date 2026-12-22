#!/bin/bash
set -eu
cd "$(dirname "$0")"
swiftc -module-cache-path /tmp/powai-swift -O Route.swift Tracking.swift Tests/main.swift -o /tmp/powai-check
/tmp/powai-check
