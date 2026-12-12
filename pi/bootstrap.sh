#!/usr/bin/env bash
# Link this checkout's Pi configuration into $HOME/.pi on a machine that does not use stow.
# Idempotent: an existing link to this checkout is left alone. Refuses to replace anything else.
set -euo pipefail

pi_source="$(cd "$(dirname "${BASH_SOURCE[0]}")/.pi" && pwd -P)"
checkout="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
pi_home="${HOME:?HOME must be set}/.pi"
pi_bin="${PI_BIN:-pi}"

fail() {
  echo "bootstrap: $*" >&2
  exit 1
}

[[ -f "$checkout/ai/.config/ai/AGENTS.md" ]] \
  || fail "shared guidance missing: expected $checkout/ai/.config/ai (keep the ai/ tree next to pi/)"

command -v node >/dev/null 2>&1 || fail "Node.js 22.19 or later is required on PATH"
node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 19) ? 0 : 1)' \
  || fail "Node.js $(node --version) is too old; Pi requires 22.19 or later"

if command -v "$pi_bin" >/dev/null 2>&1; then
  echo "pi: $("$pi_bin" --version </dev/null 2>/dev/null | tail -1) (tested with 1.6.1)"
else
  fail "pi not found (install pi-coding-agent 1.6.1 or set PI_BIN to its executable)"
fi

if [[ -L "$pi_home" && "$(cd "$pi_home" 2>/dev/null && pwd -P)" == "$pi_source" ]]; then
  echo "link: $pi_home already points at $pi_source"
elif [[ -e "$pi_home" || -L "$pi_home" ]]; then
  fail "$pi_home exists and is not a link to $pi_source; move it aside and rerun"
else
  ln -s "$pi_source" "$pi_home"
  echo "link: $pi_home -> $pi_source"
fi

# Both providers are literal URLs; a host fixed in only one file fails only at the first model call.
node -e '
const read = (file) => new URL(JSON.parse(require("fs").readFileSync(file, "utf8")).providers.litellm.baseUrl).host;
const [main, judge] = process.argv.slice(1).map(read);
if (main !== judge) console.log(`warning: models.json uses ${main} but pi-system-one.json uses ${judge}`);
' "$pi_source/agent/models.json" "$pi_source/agent/pi-system-one.json" || true
if [[ ! -r "$HOME/.config/sops-nix/secrets/litellm-pi-api-key" ]]; then
  echo "warning: no key file at ~/.config/sops-nix/secrets/litellm-pi-api-key; System One advice fails without it"
fi

cat <<EOF

Next:
  - Model access: set LITELLM_API_KEY, or put the key in ~/.config/sops-nix/secrets/litellm-pi-api-key.
    System One (pi-system-one.json) reads only that key file, so create it even when LITELLM_API_KEY is set.
    Endpoints are literal values and differ today: edit providers.litellm.baseUrl in $pi_source/agent/models.json
    and the baseUrl in $pi_source/agent/pi-system-one.json to your LiteLLM host.
  - First run needs network: pi installs the pinned packages from settings.json into ~/.pi/agent/npm.
    Start pi once (or run pi install) before verifying.
  - Verify: node --test $checkout/pi/tests/portability-smoke.test.mjs
    A skipped test means "not verified", not a pass. It needs a Git checkout.
EOF
