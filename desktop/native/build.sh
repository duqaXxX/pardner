#!/bin/sh
# Builds keystore.node, the link's key store, and qrcode.node, the main process's QR code, with the
# compilers alone: no node-gyp, no npm package (the prototype's script, `k-enclave/addon/build.sh`).
# `build.sh [folder]` leaves them in `folder`, `desktop/out/native` by default.
# The headers are Node-API's, pinned to version 8 below: stable across Node versions, so the Node found
# here builds what Electron loads. Both compilers target macOS 13, the floor of Electron 45's own binary
# (`LSMinimumSystemVersion` in its Info.plist, 13.0, and "Ventura and up" in its README, read 2026-12-07),
# so that an addon never asks of the Mac more than the app already does.
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="${1:-$HERE/../out/native}"
FLOOR=13.0
TARGET="$(uname -m)-apple-macos$FLOOR"
NODE="$(command -v node)" || {
  echo "build.sh: no node on PATH; its Node-API headers are needed" >&2
  exit 1
}
NODEINC="$(dirname "$(dirname "$NODE")")/include/node"
if [ ! -f "$NODEINC/node_api.h" ]; then
  echo "build.sh: $NODEINC/node_api.h is missing; use a Node release that ships its headers" >&2
  exit 1
fi
mkdir -p "$OUT"
cd "$OUT"
# addon <name> <Swift module> <bridge>: <name>.node of <name>.swift and its bridge.
addon() {
  swiftc -O -target "$TARGET" -parse-as-library -module-name "$2" -emit-object "$HERE/$1.swift" -o "$1.o" \
    -emit-objc-header -emit-objc-header-path "$1-Swift.h"
  clang++ -c -target "$TARGET" -DNAPI_VERSION=8 -fobjc-arc -std=c++17 -I"$NODEINC" -I. "$HERE/$3" -o "$1-bridge.o"
  swiftc -target "$TARGET" -emit-library "$1.o" "$1-bridge.o" -Xlinker -undefined -Xlinker dynamic_lookup -o "$1.node"
  codesign --force -s - "$1.node"
  rm -f "$1.o" "$1-bridge.o" "$1-Swift.h"
}
addon keystore KeyStore bridge.mm
addon qrcode QRCode qrcode-bridge.mm
