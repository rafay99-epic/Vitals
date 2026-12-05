#!/bin/bash
# Vendors Mole (https://github.com/tw93/Mole, GPL-3.0) at an exact tag into
# Resources/Mole: the `mole` entry script, bin/, lib/ and LICENSE, plus VERSION
# and MANIFEST.sha256. No Go sources or helper binaries (only `status` and
# `analyze` use them, and Vitals runs neither), no tests, docs or plugins.
#
#   Scripts/vendor-mole.sh V1.75.0
#
# The manifest lists the sha256 of every vendored file (relative paths, sorted,
# MANIFEST.sha256 itself excluded). VitalsMole's MoleManifest refuses to run a
# copy that differs from it in any way.
set -euo pipefail

tag="${1:-}"
if [[ -z "$tag" ]]; then
    echo "usage: $0 <tag>   (for example V1.75.0)" >&2
    exit 1
fi

desktop="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
dest="$desktop/Resources/Mole"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

git -c advice.detachedHead=false clone --quiet --depth 1 --branch "$tag" \
    https://github.com/tw93/Mole "$work/src"
commit="$(git -C "$work/src" rev-parse HEAD)"

# Refuse anything that is not a text file: a binary in bin/ or lib/ would be a
# compiled helper, which is exactly what this copy must not carry.
while IFS= read -r -d '' file; do
    if ! file -b --mime-encoding "$file" | grep -qE '^(us-ascii|utf-8)$'; then
        echo "refusing non-text file in upstream tree: ${file#"$work/src/"}" >&2
        exit 1
    fi
done < <(find "$work/src/mole" "$work/src/bin" "$work/src/lib" -type f -print0)

rm -rf "$dest"
mkdir -p "$dest"
cp -p "$work/src/mole" "$work/src/LICENSE" "$dest/"
cp -Rp "$work/src/bin" "$work/src/lib" "$dest/"
printf '%s\n%s\n' "$tag" "$commit" > "$dest/VERSION"

(
    cd "$dest"
    find . -type f ! -name MANIFEST.sha256 | sed 's|^\./||' | LC_ALL=C sort |
        while IFS= read -r rel; do
            printf '%s  %s\n' "$(shasum -a 256 "$rel" | cut -d' ' -f1)" "$rel"
        done > MANIFEST.sha256
)

echo "Vendored Mole $tag ($commit) into ${dest#"$desktop/"}"
echo "$(wc -l < "$dest/MANIFEST.sha256" | tr -d ' ') files, $(du -sh "$dest" | cut -f1)"
