#!/bin/sh
# Builds keystore.node with the compilers alone: no node-gyp, no npm package (the prototype's script,
# `k-enclave/addon/build.sh`). `build.sh [folder]` leaves it in `folder`, `desktop/out/native` by default.
# The headers are Node-API's, pinned to version 8 below: stable across Node versions, so the Node found
# here builds what Electron loads. Both compilers target macOS 13, the floor of Electron 45's own binary
# (`LSMinimumSystemVersion` in its Info.plist, 13.0, and "Ventura and up" in its README, read 2026-12-07),
# so that the addon never asks of the Mac more than the app already does.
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
swiftc -O -target "$TARGET" -parse-as-library -module-name KeyStore -emit-object "$HERE/keystore.swift" -o keystore.o \
  -emit-objc-header -emit-objc-header-path keystore-Swift.h
clang++ -c -target "$TARGET" -DNAPI_VERSION=8 -fobjc-arc -std=c++17 -I"$NODEINC" -I. "$HERE/bridge.mm" -o bridge.o
swiftc -target "$TARGET" -emit-library keystore.o bridge.o -Xlinker -undefined -Xlinker dynamic_lookup -o keystore.node
codesign --force -s - keystore.node
rm -f keystore.o bridge.o keystore-Swift.h
