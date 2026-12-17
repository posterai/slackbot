import type { App } from "@slack/bolt";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { registerSandbox } from "./handlers";
import { PICKER_CALLBACK_ID } from "./views";

const createWorkflowDispatch = vi.hoisted(() => vi.fn());
vi.mock("./config", async () => {
  const { config } = await import("./fixtures");
  return { sandboxConfig: () => config };
});
vi.mock("@/lib/github", () => ({
  splitRepo: () => ({ owner: "posterai", repo: "pcaicode" }),
  getOctokit: () => ({ rest: { actions: { createWorkflowDispatch } } }),
}));

describe("picker submit", () => {
  beforeEach(() => {
    createWorkflowDispatch.mockReset().mockRejectedValue(new Error("nope"));
  });

  async function submit(postMessage: ReturnType<typeof vi.fn>) {
    const views = new Map<unknown, (args: unknown) => Promise<void>>();
    registerSandbox({
      command: vi.fn(),
      action: vi.fn(),
      view: (id: unknown, fn: (args: unknown) => Promise<void>) =>
        views.set(id, fn),
    } as unknown as App);
    const ack = vi.fn();
    await views.get(PICKER_CALLBACK_ID)?.({
      ack,
      body: { user: { id: "U1" } },
      client: { chat: { postMessage, update: vi.fn() } },
      logger: { error: vi.fn(), warn: vi.fn() },
      view: {
        private_metadata: JSON.stringify({ channel: "C_SANDBOX" }),
        state: {
          values: {
            item: {
              branch: {
                selected_option: { value: "b", text: { text: "Feature" } },
              },
            },
            action: { action: { selected_option: { value: "up" } } },
          },
        },
      },
    });
    return ack;
  }

  it("shows the invite hint in the dialog when it can't post", async () => {
    const ack = await submit(
      vi.fn().mockRejectedValue(
        Object.assign(new Error("An API error occurred: channel_not_found"), {
          data: { error: "channel_not_found" },
        }),
      ),
    );
    expect(ack).toHaveBeenCalledTimes(1);
    expect(ack.mock.calls[0][0].response_action).toBe("update");
    expect(JSON.stringify(ack.mock.calls[0][0].view)).toContain(
      "/invite @PosterChild",
    );
    expect(createWorkflowDispatch).not.toHaveBeenCalled();
  });

  it("closes the dialog once posted, before calling GitHub", async () => {
    const ack = await submit(vi.fn().mockResolvedValue({ ts: "1.1" }));
    expect(ack.mock.calls).toEqual([[]]);
    expect(ack.mock.invocationCallOrder[0]).toBeLessThan(
      createWorkflowDispatch.mock.invocationCallOrder[0],
    );
  });
});
