import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  highestPriorityHealthyModel,
  LiteLlmHealthResolver,
} from "../src/model-health.ts";

const priority = ["litellm/provider/first", "litellm/provider/second"] as const;

describe("LiteLLM model health", () => {
  it("chooses the highest-priority model reported healthy", () => {
    assert.equal(
      highestPriorityHealthyModel(priority, new Set(["provider/second"])),
      priority[1],
    );
    assert.equal(
      highestPriorityHealthyModel(priority, new Set(["provider/first", "provider/second"])),
      priority[0],
    );
    assert.equal(highestPriorityHealthyModel(priority, new Set()), undefined);
  });

  it("honors explicit gateway aliases and does not treat unknown entries as healthy", () => {
    assert.equal(
      highestPriorityHealthyModel(
        priority,
        new Set(["alias-one"]),
        { [priority[0]]: "alias-one" },
      ),
      priority[0],
    );
    assert.equal(
      highestPriorityHealthyModel(priority, new Set(["alias-one"])),
      undefined,
    );
  });

  it("reads a fresh report once, then refreshes it after the local freshness limit", async () => {
    const directory = mkdtempSync(join(tmpdir(), "so-health-"));
    const keyFile = join(directory, "key");
    writeFileSync(keyFile, "test-key\n");
    let now = 100;
    let calls = 0;
    const healthy = new Set(["provider/first"]);
    const resolver = new LiteLlmHealthResolver(
      {
        baseUrl: "https://gateway.example/v1",
        apiKeyFile: keyFile,
        maxAgeMs: 50,
      },
      {
        now: () => now,
        fetcher: async (url, init) => {
          calls++;
          assert.equal(String(url), "https://gateway.example/health");
          assert.equal(new Headers(init?.headers).get("authorization"), "Bearer test-key");
          return new Response(JSON.stringify({
            healthy_endpoints: [...healthy].map((model) => ({ model })),
            unhealthy_endpoints: [],
          }));
        },
      },
    );

    try {
      assert.deepEqual([...await resolver.healthyModels()], ["provider/first"]);
      healthy.clear();
      assert.deepEqual([...await resolver.healthyModels()], ["provider/first"]);
      assert.equal(calls, 1);
      now = 151;
      assert.deepEqual([...await resolver.healthyModels()], []);
      assert.equal(calls, 2);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("coalesces concurrent gateway polls and fails closed on invalid health responses", async () => {
    const directory = mkdtempSync(join(tmpdir(), "so-health-invalid-"));
    const keyFile = join(directory, "key");
    writeFileSync(keyFile, "test-key\n");
    let calls = 0;
    const resolver = new LiteLlmHealthResolver(
      { baseUrl: "https://gateway.example", apiKeyFile: keyFile },
      {
        fetcher: async () => {
          calls++;
          return new Response(JSON.stringify({ healthy_endpoints: [{ model: 4 }] }));
        },
      },
    );
    try {
      const results = await Promise.allSettled([
        resolver.healthyModels(),
        resolver.healthyModels(),
      ]);
      assert.equal(calls, 1);
      assert.ok(results.every((result) => result.status === "rejected"));
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("cancels one caller without cancelling a health poll shared by another", async () => {
    const directory = mkdtempSync(join(tmpdir(), "so-health-abort-"));
    const keyFile = join(directory, "key");
    writeFileSync(keyFile, "test-key\n");
    let startFetch!: () => void;
    let finishFetch!: (response: Response) => void;
    const fetchStarted = new Promise<void>((resolve) => { startFetch = resolve; });
    const fetchResult = new Promise<Response>((resolve) => { finishFetch = resolve; });
    const resolver = new LiteLlmHealthResolver(
      { baseUrl: "https://gateway.example", apiKeyFile: keyFile },
      { fetcher: async () => { startFetch(); return fetchResult; } },
    );
    const controller = new AbortController();
    try {
      const cancelled = resolver.healthyModels(controller.signal);
      const stillWaiting = resolver.healthyModels();
      await fetchStarted;
      controller.abort(new Error("caller cancelled"));
      await assert.rejects(cancelled, /caller cancelled/);
      finishFetch(new Response(JSON.stringify({ healthy_endpoints: [{ model: "provider/first" }] })));
      assert.deepEqual([...await stillWaiting], ["provider/first"]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("reports the gateway status without exposing the response body", async () => {
    const directory = mkdtempSync(join(tmpdir(), "so-health-down-"));
    const keyFile = join(directory, "key");
    writeFileSync(keyFile, "test-key\n");
    const resolver = new LiteLlmHealthResolver(
      { baseUrl: "https://gateway.example", apiKeyFile: keyFile },
      { fetcher: async () => new Response("private response details", { status: 403 }) },
    );
    try {
      await assert.rejects(resolver.healthyModels(), {
        message: "LiteLLM model health is unavailable (HTTP 403).",
      });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
