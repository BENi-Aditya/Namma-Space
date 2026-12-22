#!/bin/bash
set -eu
cd "$(dirname "$0")"
xcodebuild -project PowaiAR.xcodeproj -scheme PowaiAR -destination 'generic/platform=iOS' -derivedDataPath /tmp/TerraPowaiBuild CODE_SIGNING_ALLOWED=NO build
