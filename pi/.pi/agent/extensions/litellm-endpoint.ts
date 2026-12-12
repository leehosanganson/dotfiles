import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// models.json holds a literal host; LITELLM_BASE_URL lets a machine or sandbox point at its own
// LiteLLM without editing tracked files. System One reads the same variable (pi-system-one.json).
export default function (pi: ExtensionAPI, env: NodeJS.ProcessEnv = process.env) {
  const value = env.LITELLM_BASE_URL?.trim();
  if (!value) return;
  let url: URL | undefined;
  try {
    url = new URL(value);
  } catch {
    url = undefined;
  }
  if (!url || (url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password || url.search || url.hash) {
    process.stderr.write("litellm-endpoint: ignoring LITELLM_BASE_URL; it must be a plain http(s) URL such as https://host/v1, with no credentials, query, or fragment\n");
    return;
  }
  pi.registerProvider("litellm", { baseUrl: value });
}
