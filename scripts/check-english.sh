#!/usr/bin/env bash
# Fails when a tracked text file, or a tracked file name, holds an accented Latin letter: the cheap sign of text that
# is not in English (AGENTS.md, "Working on this repository"). Locale data is allowed line by line, in ALLOW.
# Usage: scripts/check-english.sh
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
# U+00C0 to U+00FF are the UTF-8 bytes C3 80 to C3 BF (97 and B7, the multiplication and division signs, are allowed).
ACCENT=$'\xc3[\x80-\x96\x98-\xb6\xb8-\xbf]'
# The chapter label of a video in Portuguese; the pronunciation lexicons, their tests and the respelling examples of
# docs/voices.md and docs/pitfalls.md; the Portuguese word endings of the foreign-word check in lint.mjs.
ALLOW='^toolkit/compose/build\.mjs:[0-9]+:const chapterLabel = |^toolkit/narrate/lexicon/|^tests/(lint\.test\.mjs|test_narrate\.py):[0-9]+:.*(respell|foreignWords|phrases|known|check|assert)|^docs/(voices|pitfalls)\.md:[0-9]+:.*"|^toolkit/lint\.mjs:[0-9]+:.*aeiou'
hits=$(LC_ALL=C git grep -nI "$ACCENT" -- . | LC_ALL=C grep -vE "$ALLOW" || true)
names=$(git -c core.quotepath=off ls-files | LC_ALL=C grep "$ACCENT" || true)
if [ -n "$hits$names" ]; then
    printf 'not in English:\n%s\n%s\n' "$hits" "$names" >&2
    exit 1
fi
echo "english: ok"
