import type { App } from "@slack/bolt";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildCatalog } from "./catalog";
import { candidate } from "./fixtures";
import { registerSandbox } from "./handlers";
import { PICKER_CALLBACK_ID, pickerModal } from "./views";

const { createWorkflowDispatch, listWorkflowRuns, listPulls, getCatalog } =
  vi.hoisted(() => ({
    createWorkflowDispatch: vi.fn(),
    listWorkflowRuns: vi.fn(),
    listPulls: vi.fn(),
    getCatalog: vi.fn(),
  }));
vi.mock("./catalog", async (original) => ({
  ...(await original<typeof import("./catalog")>()),
  getCatalog,
}));
vi.mock("./config", async () => {
  const { config } = await import("./fixtures");
  return { sandboxConfig: () => config };
});
vi.mock("@/lib/github", () => ({
  splitRepo: () => ({ owner: "posterai", repo: "pcaicode" }),
  getOctokit: () => ({
    rest: {
      actions: { createWorkflowDispatch, listWorkflowRuns },
      pulls: { list: listPulls },
    },
  }),
}));

describe("picker submit", () => {
  beforeEach(() => {
    createWorkflowDispatch.mockReset().mockRejectedValue(new Error("nope"));
    listPulls.mockReset().mockResolvedValue({ data: [] });
  });

  async function submit(
    postMessage: ReturnType<typeof vi.fn>,
    update = vi.fn(),
  ) {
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
      client: { chat: { postMessage, update } },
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

  describe("once started", () => {
    const pr = {
      number: 917,
      title: "Impact site wizard",
      html_url: "https://gh/pull/917",
      user: { login: "octocat" },
      body: "Build a site in a few steps.",
    };
    const finalText = (update: ReturnType<typeof vi.fn>) =>
      update.mock.calls.at(-1)?.[0].text as string;
    beforeEach(() => {
      createWorkflowDispatch.mockResolvedValue({ status: 204 });
      listWorkflowRuns.mockReset().mockResolvedValue({
        data: {
          workflow_runs: [
            { display_title: "(1.1)", html_url: "https://gh/run" },
          ],
        },
      });
    });

    it("describes the PR in the channel message", async () => {
      listPulls.mockResolvedValue({ data: [pr] });
      const update = vi.fn();
      await submit(vi.fn().mockResolvedValue({ ts: "1.1" }), update);
      expect(listPulls.mock.calls[0][0].head).toBe("posterai:b");
      const text = finalText(update);
      expect(text).toContain("<https://gh/pull/917|Impact site wizard (#917)>");
      expect(text).toContain("Build a site in a few steps.\nPR by octocat");
      expect(text).toContain("<https://gh/run|Progress>");
    });

    it("still starts when the PR lookup fails", async () => {
      listPulls.mockRejectedValue(new Error("rate limited"));
      const update = vi.fn();
      await submit(vi.fn().mockResolvedValue({ ts: "1.1" }), update);
      expect(finalText(update)).toContain("*Feature*: start / resume");
    });
  });
});

it("shows the chosen feature's details in the picker", async () => {
  const items = buildCatalog([candidate()], []);
  getCatalog.mockResolvedValue(items);
  let select: ((args: unknown) => Promise<void>) | undefined;
  registerSandbox({
    command: vi.fn(),
    view: vi.fn(),
    action: (id: { block_id?: string }, fn: typeof select) => {
      if (id.block_id) select = fn;
    },
  } as unknown as App);
  const update = vi.fn();
  await select?.({
    ack: vi.fn(),
    action: { selected_option: { value: "feat/impact-site" } },
    body: {
      view: { id: "V1", private_metadata: JSON.stringify({ channel: "C" }) },
    },
    client: { views: { update } },
    logger: { warn: vi.fn() },
  });
  expect(update).toHaveBeenCalledWith({
    view_id: "V1",
    view: pickerModal(items, "C", items[0]),
  });
});
