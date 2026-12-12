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
  pi_version="$("$pi_bin" --version </dev/null 2>/dev/null | tail -1)" || fail "$pi_bin --version failed; check the pi install"
  echo "pi: $pi_version (tested with 1.6.1)"
  [[ "$pi_version" == *1.6.1* ]] || echo "warning: pi $pi_version is not the tested 1.6.1; extension APIs may differ"
else
  fail "pi not found (install pi-coding-agent 1.6.1 or set PI_BIN to its executable)"
fi

# The guard extensions and docs assume the agent directory is ~/.pi/agent, so a different one is not supported.
if [[ -n "${PI_CODING_AGENT_DIR:-}" && "${PI_CODING_AGENT_DIR%/}" != "$pi_home/agent" ]]; then
  fail "PI_CODING_AGENT_DIR=$PI_CODING_AGENT_DIR is not supported; unset it so pi uses $pi_home/agent"
fi

if [[ -L "$pi_home" && "$(cd "$pi_home" 2>/dev/null && pwd -P)" == "$pi_source" ]]; then
  echo "link: $pi_home already points at $pi_source"
elif [[ -e "$pi_home" || -L "$pi_home" ]]; then
  fail "$pi_home exists and is not a link to $pi_source; move it aside and rerun"
else
  ln -s "$pi_source" "$pi_home"
  echo "link: $pi_home -> $pi_source"
fi

# pi and System One share one LiteLLM host; LITELLM_BASE_URL replaces the tracked default for both.
node -e '
const read = (file) => new URL(JSON.parse(require("fs").readFileSync(file, "utf8")).providers.litellm.baseUrl).host;
const [main, judge] = process.argv.slice(1).map(read);
if (main !== judge) console.log(`warning: models.json uses ${main} but pi-system-one.json uses ${judge}`);
const override = process.env.LITELLM_BASE_URL?.trim();
// Same rule as extensions/litellm-endpoint.ts and System One: a plain http(s) URL, never credentials.
const plain = (value) => { try { const url = new URL(value); return /^https?:$/.test(url.protocol) && !url.username && !url.password && !url.search && !url.hash; } catch { return false; } };
if (override && !plain(override)) console.log(`warning: LITELLM_BASE_URL is not a plain http(s) URL such as https://host/v1, so pi ignores it and System One advice fails; endpoint: ${main} for pi`);
else console.log(override ? `endpoint: LITELLM_BASE_URL=${override} (used by pi and System One)` : `endpoint: ${main} (tracked default; set LITELLM_BASE_URL to use another LiteLLM host)`);
' "$pi_source/agent/models.json" "$pi_source/agent/pi-system-one.json" || true
# Pinned packages (System One, pi-subagents, web tools) must be installed, or pi starts without them and only warns.
agent_dir="$pi_home/agent"
check_pins() { node "$checkout/pi/tests/package-pins.mjs" "$agent_dir/settings.json" "$agent_dir"; }
if ! problems="$(check_pins)"; then
  echo "packages: not at their pins: ${problems//$'\n'/; }"
  offline="without network, copy ~/.pi/agent/npm and ~/.pi/agent/git from a machine that has them"
  # update moves git packages to their pinned commit but skips pinned npm packages; pi installs missing or
  # off-version pinned packages when it starts, so a start that only lists models finishes the install.
  echo "packages: running $pi_bin update --extensions, then $pi_bin --list-models to install (needs network)"
  "$pi_bin" update --extensions </dev/null || fail "$pi_bin update --extensions failed; $offline"
  "$pi_bin" --list-models </dev/null >/dev/null || fail "$pi_bin --list-models failed while installing packages; $offline"
  problems="$(check_pins)" || fail "packages still not at their pins after install: ${problems//$'\n'/; }"
fi
echo "packages: $problems"

if [[ -z "${LITELLM_API_KEY:-}" && ! -r "$HOME/.config/sops-nix/secrets/litellm-pi-api-key" ]]; then
  echo "warning: no LiteLLM key (LITELLM_API_KEY unset and no ~/.config/sops-nix/secrets/litellm-pi-api-key); model calls and System One advice will fail"
fi

cat <<EOF

Next:
  - Model access: set LITELLM_API_KEY, or put the key in ~/.config/sops-nix/secrets/litellm-pi-api-key.
    Set LITELLM_BASE_URL (for example https://litellm.example/v1) when this machine reaches LiteLLM at another host.
    pi and System One both read these, so no tracked file needs editing. If the judge fails, pi warns once.
  - Verify: node --test $checkout/pi/tests/portability-smoke.test.mjs
    It fails when pi or a pinned package is missing (PI_SKIP_SMOKE=1 allows a skip). It needs a Git checkout.
EOF
