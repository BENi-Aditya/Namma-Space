#!/bin/bash
set -eu
cd "$(dirname "$0")"
out=/tmp/TerraPowaiDevice/PowaiAR.app
mkdir -p "$out"
sdk=$(xcrun --sdk iphoneos --show-sdk-path)
xcrun --sdk iphoneos swiftc -sdk "$sdk" -target arm64-apple-ios17.0 -module-cache-path /tmp/powai-iphone-cache -module-name PowaiAR -parse-as-library App.swift Preview.swift Route.swift Tracking.swift -o "$out/PowaiAR"
cp -R Resources/* "$out/"
python3 - "$out" <<'PY'
import plistlib,sys
with open(sys.argv[1]+'/Info.plist','wb') as f:
 plistlib.dump(dict(CFBundleExecutable='PowaiAR',CFBundleName='PowaiAR',CFBundleDisplayName='Namma Space',CFBundleIdentifier='in.openbuilder.terraspace.PowaiPilot',CFBundlePackageType='APPL',CFBundleShortVersionString='0.1',CFBundleVersion='1',MinimumOSVersion='17.0',UIDeviceFamily=[1],NSCameraUsageDescription='Recognise Powai landmarks and display walking directions locally.',UISupportedInterfaceOrientations=['UIInterfaceOrientationPortrait'],UILaunchScreen={}),f)
PY
file "$out/PowaiAR"
