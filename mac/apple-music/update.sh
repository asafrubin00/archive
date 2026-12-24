#!/bin/zsh
# Sends Apple Music play counts, album details, playlists and covers to Archive, once a day. Reads the Music app; changes nothing on this Mac.
# The code it uses is in the Keychain ("Archive Apple Music") and can only send this, never read.
# Switch off:  launchctl bootout gui/$(id -u)/local.archive.apple-music  then delete the .plist in ~/Library/LaunchAgents
# "./update.sh try" works everything out without saving.
set -u -o pipefail
cd "${0:A:h}"; URL="https://archive-stanfield.vercel.app/api/apple"; TRY=""; [[ "${1:-}" == try ]] && TRY="?try=1"
# One at a time: the first run sends thousands of covers and takes a while
LOCK="${TMPDIR:-/tmp}/archive-apple-music.lock"
if ! mkdir "$LOCK" 2>/dev/null; then OLD=$(cat "$LOCK/pid" 2>/dev/null); [[ -n "$OLD" ]] && kill -0 "$OLD" 2>/dev/null && { echo "already running"; exit 0; }; fi
echo $$ > "$LOCK/pid"
T=$(mktemp -d); trap 'rm -rf "$T" "$LOCK"' EXIT
say() { echo "$(date '+%F %T') $1" | tee ${2:-} last-run.txt; }
CODE=$(security find-generic-password -a archive -s "Archive Apple Music" -w) || { say "no code in the Keychain"; exit 1; }
send() { curl -sS --max-time 280 --retry 3 -H @<(printf 'Authorization: Bearer %s' "$CODE") -H 'Content-Type: application/json' --data-binary "@$1" -o "$T/reply.json" -w '%{http_code}' "$URL$TRY" 2>&1; }
pgrep -xq Music; WAS_OPEN=$?
osascript -l JavaScript read-music.js > "$T/lib.json" 2> "$T/err" || { say "couldn't read Music: $(cat "$T/err")"; exit 1; }
{ printf '{"gz":"'; gzip -9c "$T/lib.json" | base64 | tr -d '\n'; printf '"}'; } > "$T/body.json"
HTTP=$(send "$T/body.json"); say "$(jq -c 'if .want then .want |= length else . end' "$T/reply.json" 2>/dev/null) [$HTTP, $(stat -f %z "$T/body.json") bytes]"
[[ "$HTTP" == 200 ]] || exit 1
[[ -n "$TRY" ]] && exit 0

# Covers Archive doesn't have yet, 20 at a time, made small (600 pixels)
jq -rn --slurpfile l "$T/lib.json" --slurpfile r "$T/reply.json" '($r[0].want // [])[] as [$i, $k] | [$l[0].albums[$i].p[0], $l[0].albums[$i].p[1], $k] | @tsv' > "$T/want.txt"
[[ -s "$T/want.txt" ]] || exit 0
split -l 20 "$T/want.txt" "$T/part."; SENT=0; BAD=0
for P in "$T"/part.*; do
  D="$T/pics"; rm -rf "$D"; mkdir "$D"; osascript covers.applescript "$P" "$D" >/dev/null 2>&1
  for F in "$D"/*.img(N); do sips -s format jpeg -s formatOptions 45 -Z 600 "$F" --out "${F%.img}.jpg" >/dev/null 2>&1; done
  JPGS=("$D"/*.jpg(N)); (( ${#JPGS} )) || continue
  { printf '{"covers":['; S=""; for F in $JPGS; do printf '%s["%s","' "$S" "${F:t:r}"; base64 -i "$F" | tr -d '\n'; printf '"]'; S=","; done; printf ']}'; } > "$T/body.json"
  if [[ "$(send "$T/body.json")" == 200 ]]; then SENT=$((SENT + $(jq .saved "$T/reply.json"))); BAD=0; else BAD=$((BAD + 1)); (( BAD >= 3 )) && break; fi
done
say "covers sent: $SENT of $(wc -l < "$T/want.txt" | tr -d ' ')$( (( BAD >= 3 )) && echo ', stopped after 3 failures, carries on next time')" -a
# Leave Music as it was found, unless something is playing by now
(( WAS_OPEN )) && osascript -e 'if application "Music" is running then tell application "Music" to if player state is not playing then quit' >/dev/null 2>&1
exit 0
