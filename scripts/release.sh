#!/usr/bin/env bash
set -euo pipefail

# release.sh — cut a release of this plugin (maintainers only; not on any agent's PATH).
#
#   scripts/release.sh [patch|major|X.Y.Z] [--dry-run] <<'EOF'
#   - **First change.** What running agents now do differently.
#   - **Second change.** ...
#   EOF
#
# Stdin is the CHANGELOG entry body (markdown bullets). Default bump is minor. The commit
# summary is the first bullet's bold lead. The script bumps herdr-plugin.toml, puts
# "## X.Y.Z" + the body at the top of CHANGELOG.md, commits "Release X.Y.Z: <summary>",
# tags vX.Y.Z and pushes main with the tag. The tag is what ships: installs move to the
# newest v* tag. Refuses unless on main, clean, and level with origin/main.
#
# A patch may have an empty entry (`scripts/release.sh patch </dev/null`): nothing is added to
# CHANGELOG.md, so installs update without a message to running orchestrators.

usage() { sed -n '4,17p' "$0" | sed 's/^# \{0,1\}//'; exit 1; }

bump=minor; dry=false
for a in "$@"; do
  case "$a" in
    --dry-run) dry=true ;;
    major|minor|patch|[0-9]*.[0-9]*.[0-9]*) bump="$a" ;;
    *) usage ;;
  esac
done

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"
toml=herdr-plugin.toml

body="$(cat)"
silent=false
if [[ -z "${body//[[:space:]]/}" ]]; then
  [[ "$bump" == patch ]] || { echo "error: empty changelog entry on stdin (only a patch may have none)" >&2; exit 1; }
  silent=true
  summary="no agent-facing changes"
else
  # Summary: bold lead of the first bullet, without its trailing period.
  summary="$(printf '%s\n' "$body" | grep -m1 -o '^- \*\*[^*]*\*\*' | sed 's/^- \*\*//; s/\*\*$//; s/\.$//' || true)"
  [[ -n "$summary" ]] || { echo "error: first bullet needs a bold lead (- **Like this.** ...)" >&2; exit 1; }
fi

if ! $dry; then
  [[ "$(git branch --show-current)" == main ]] || { echo "error: not on main" >&2; exit 1; }
  [[ -z "$(git status --porcelain)" ]] || { echo "error: working tree not clean" >&2; exit 1; }
  git fetch -q origin
  [[ "$(git rev-parse HEAD)" == "$(git rev-parse origin/main)" ]] || {
    echo "error: main and origin/main differ — pull or push first" >&2; exit 1; }
fi

cur="$(grep '^version' "$toml" | sed 's/.*"\(.*\)"/\1/')"
IFS=. read -r ma mi pa <<<"$cur"
case "$bump" in
  major) new="$((ma + 1)).0.0" ;;
  minor) new="$ma.$((mi + 1)).0" ;;
  patch) new="$ma.$mi.$((pa + 1))" ;;
  [0-9]*.[0-9]*.[0-9]*) new="$bump" ;;
  *) usage ;;
esac
[[ "$(printf '%s\n%s\n' "$cur" "$new" | sort -V | tail -n1)" == "$new" && "$new" != "$cur" ]] || {
  echo "error: $new is not newer than $cur" >&2; exit 1; }
git rev-parse -q --verify "refs/tags/v$new" >/dev/null && { echo "error: tag v$new exists" >&2; exit 1; }

echo "release: $cur → $new — $summary"
if $dry; then
  if $silent; then printf '\n(no CHANGELOG entry: installs update silently)\n(dry run: nothing changed)\n'
  else printf '\n## %s\n\n%s\n\n(dry run: nothing changed)\n' "$new" "$body"; fi
  exit 0
fi

sed -i.bak "s/^version = \"$cur\"/version = \"$new\"/" "$toml" && rm -f "$toml.bak"
if ! $silent; then
  {
    head -n 2 CHANGELOG.md          # "# Changelog" + blank line
    printf '## %s\n\n%s\n\n' "$new" "$body"
    tail -n +3 CHANGELOG.md
  } > CHANGELOG.md.tmp && mv CHANGELOG.md.tmp CHANGELOG.md
fi

git add "$toml" CHANGELOG.md
git commit -q -m "Release $new: $summary"
git tag "v$new"
git push -q origin main "v$new"
echo "released v$new ($(git rev-parse --short HEAD)), pushed main + tag"
