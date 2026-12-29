#!/usr/bin/env bash
# Assemble the GitHub Pages site.
#
# Usage: build-site.sh <output-folder>   (must not exist, or must be empty)
#
#   site/                            -> <out>/
#   assets/social/social-preview.png -> <out>/social-preview.png
#   projects/<Name>/site/            -> <out>/<Name>/        (needs index.html)
#   projects/<Name>/docs/media/      -> <out>/<Name>/media/  (if present)
#
# Dotfiles are skipped. Symlinks and name collisions are errors.
# Works with bash 3.2 (macOS) and GNU or BSD tools.
set -euo pipefail

fail() {
  printf 'build-site: error: %s\n' "$*" >&2
  exit 1
}

reject_symlink() {
  if [ -L "$1" ]; then
    fail "symlink not allowed: ${1#"$root"/}"
  fi
}

# copy_tree <source folder> <absolute destination folder>
copy_tree() {
  local src=$1 dest=$2 links
  reject_symlink "$src"
  links=$(find "$src" -mindepth 1 -name '.*' -prune -o -type l -print)
  if [ -n "$links" ]; then
    fail "symlink not allowed: $links"
  fi
  mkdir -p "$dest"
  # shellcheck disable=SC2016 # expanded by the inner bash
  (cd "$src" && find . -mindepth 1 -name '.*' -prune -o -type f -exec bash -c '
    set -euo pipefail
    dest=$1
    shift
    for file in "$@"; do
      mkdir -p "$dest/$(dirname "$file")"
      cp "$file" "$dest/$file"
    done
  ' _ "$dest" {} +)
}

[ "$#" -eq 1 ] && [ -n "$1" ] || fail "usage: build-site.sh <output-folder>"

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)

reject_symlink "$root/site"
[ -f "$root/site/index.html" ] || fail "site/index.html is missing"

if [ -e "$1" ] || [ -L "$1" ]; then
  [ -d "$1" ] || fail "output path is not a folder: $1"
  [ -z "$(ls -A -- "$1")" ] || fail "output folder is not empty: $1"
fi
mkdir -p -- "$1"
out=$(cd -- "$1" && pwd -P)
case "$out/" in
  "$root/site/"* | "$root/projects/"* | "$root/assets/"*)
    fail "output folder must be outside site/, projects/ and assets/: $1" ;;
esac

copy_tree "$root/site" "$out"

preview="$root/assets/social/social-preview.png"
reject_symlink "$root/assets"
reject_symlink "$root/assets/social"
reject_symlink "$preview"
[ -f "$preview" ] || fail "assets/social/social-preview.png is missing"
[ ! -e "$out/social-preview.png" ] || fail "site/social-preview.png collides with assets/social/social-preview.png"
cp "$preview" "$out/social-preview.png"

reject_symlink "$root/projects"
for project in "$root"/projects/*/; do
  project=${project%/}
  name=${project##*/}
  if [ ! -e "$project/site/index.html" ] && [ ! -L "$project/site/index.html" ]; then
    continue
  fi
  reject_symlink "$project"
  [ ! -e "$out/$name" ] || fail "project name \"$name\" collides with a file or folder already in the site root"
  copy_tree "$project/site" "$out/$name"

  reject_symlink "$project/docs"
  if [ -d "$project/docs/media" ]; then
    [ ! -e "$out/$name/media" ] || fail "projects/$name/site/media collides with projects/$name/docs/media"
    copy_tree "$project/docs/media" "$out/$name/media"
  fi
  printf 'build-site: added %s\n' "$name"
done

printf 'build-site: done: %s\n' "$out"
