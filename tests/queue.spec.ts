import { describe, expect, it, vi } from "vitest";

import {
  BUILT_IN_SOURCES,
  publishRefreshes,
  refreshMessage,
} from "../functions/server/queue";

function fakeQueue(failFor: string[] = []) {
  const sent: unknown[] = [];
  const queue = {
    send: vi.fn(async (message: unknown) => {
      const source = (message as { source: string }).source;
      if (failFor.includes(source)) throw new Error("queue unavailable");
      sent.push(message);
    }),
  } as unknown as Queue<unknown>;
  return { queue, sent };
}

describe("refreshMessage", () => {
  it("emits the pinned version-1 shape", () => {
    expect(refreshMessage("hackernews", 1700000000000)).toEqual({
      version: 1,
      source: "hackernews",
      runId: 1700000000000,
      weekly: false,
    });
  });
});

describe("publishRefreshes", () => {
  it("publishes one message per source", async () => {
    const { queue, sent } = fakeQueue();
    const result = await publishRefreshes(queue, ["github", "feed:3"], 42);
    expect(result).toEqual({
      published: 2,
      sources: ["github", "feed:3"],
      failedSources: [],
    });
    expect(sent).toEqual([
      { version: 1, source: "github", runId: 42, weekly: false },
      { version: 1, source: "feed:3", runId: 42, weekly: false },
    ]);
  });

  it("reports partial failure instead of throwing", async () => {
    const { queue, sent } = fakeQueue(["feed:9"]);
    const result = await publishRefreshes(
      queue,
      ["github", "feed:9", "hackernews"],
      7,
    );
    expect(result).toEqual({
      published: 2,
      sources: ["github", "hackernews"],
      failedSources: ["feed:9"],
    });
    expect(sent).toHaveLength(2);
  });
});

describe("BUILT_IN_SOURCES", () => {
  it("matches boring-signal's default registry", () => {
    expect([...BUILT_IN_SOURCES]).toEqual([
      "hackernews",
      "github",
      "huggingface",
    ]);
  });
});
