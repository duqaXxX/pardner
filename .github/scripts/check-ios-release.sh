#!/bin/sh
# Fails when the Release build of the iPhone app holds the software key store, whose keys are in files
# (iPhone app design, section 8). The second app is a Debug build for the simulator, which does hold it:
# were its names not found there, the check of the first would say nothing.
#
#   check-ios-release.sh <Release Pardner.app> <Debug Pardner.app>
#
# Exit 0: the Release build holds neither name; 1: it holds one, or the Debug build lacks one; 2: no
# app to read.
set -eu
[ "$#" -eq 2 ] || { echo "usage: check-ios-release.sh <release app> <debug app>" >&2; exit 2; }
release=$1
debug=$2
for app in "$release" "$debug"; do
  [ -n "$(find "$app" -type f 2>/dev/null | head -n 1)" ] || { echo "no app at $app" >&2; exit 2; }
done
status=0
# The type's name, in the symbols and in Swift's records of types, and the mark its blobs start with.
for name in SoftwareEnclave pardner-software-key; do
  if ! grep -rqaF -e "$name" "$debug"; then
    echo "the Debug build does not hold $name: the check sees nothing" >&2
    status=1
  fi
  # 1 is grep's "nowhere": a file it cannot read is no pass.
  found=0
  grep -rlaF -e "$name" "$release" >&2 || found=$?
  if [ "$found" -ne 1 ]; then
    echo "the Release build holds the software key store ($name)" >&2
    status=1
  fi
done
exit "$status"
