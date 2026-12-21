#!/usr/bin/env bash
# Shows Claude subscription quota in the status line and logs each change,
# so quota use can be matched against token cost later.
set -u
input=$(cat)
limits=$(jq -c '.rate_limits // empty' <<<"$input" 2>/dev/null)

if [ -n "$limits" ]; then
  log_dir="${XDG_STATE_HOME:-$HOME/.local/state}/claude-quota"
  log="$log_dir/quota.jsonl"
  last="$log_dir/last.json"
  mkdir -p "$log_dir"
  if [ ! -f "$last" ] || [ "$(cat "$last")" != "$limits" ]; then
    printf '%s\n' "$limits" >"$last"
    jq -c --arg ts "$(date -u +%FT%TZ)" '{ts: $ts, rate_limits: .}' <<<"$limits" >>"$log"
  fi
fi

jq -r '
  def pct(x): if x == null then "-" else "\(x | floor)%" end;
  "\(.model.display_name // "")  5h:\(pct(.rate_limits.five_hour.used_percentage)) 7d:\(pct(.rate_limits.seven_day.used_percentage))"
' <<<"$input"
