#!/usr/bin/env bash
# Append one row to a show-me-your-work decision log (TSV).
# Usage: log.sh <logfile> <phase> <decision> <why> <evidence> <result>
set -euo pipefail

if [ "$#" -ne 6 ]; then
  echo "usage: $0 <logfile> <phase> <decision> <why> <evidence> <result>" >&2
  exit 2
fi

logfile=$1
shift

clean() {
  local cell=${1//$'\t'/ }
  cell=${cell//$'\r'/ }
  cell=${cell//$'\n'/ }
  case $cell in
    [=+\-@]*) cell="'$cell" ;;
  esac
  printf '%s' "$cell"
}

mkdir -p "$(dirname "$logfile")"
if [ ! -s "$logfile" ]; then
  printf 'ts\tphase\tdecision\twhy\tevidence\tresult\n' >"$logfile"
fi

row=$(date -u +%Y-%m-%dT%H:%M:%SZ)
for cell in "$@"; do
  row+=$'\t'"$(clean "$cell")"
done
printf '%s\n' "$row" >>"$logfile"
