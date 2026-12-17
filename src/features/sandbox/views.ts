import type { KnownBlock, ModalView, PlainTextOption } from "@slack/types";
import {
  ACTION_LABELS,
  ACTIONS,
  type CatalogItem,
  type SandboxAction,
} from "./catalog";
import { clip } from "./summary";

export const PICKER_CALLBACK_ID = "sandbox_picker";
export const CONFIRM_DESTROY_CALLBACK_ID = "sandbox_confirm_destroy";
/** Prefix of the status-list buttons' action_ids; the suffix is the action. */
export const BUTTON_ACTION_PREFIX = "sandbox_action_";

/** What a button or a modal carries between Slack round trips. */
export type ActionRequest = {
  action: SandboxAction;
  branch: string;
  name: string;
  channel: string;
};

/** The picker's feature select; choosing one shows its details. */
export const PICKER_ITEM_BLOCK_ID = "item";
export const PICKER_ITEM_ACTION_ID = "branch";

/** Slack caps plain_text in options at 75 chars. */
const MAX_OPTION_TEXT = 75;

/** PR text can hold anything; these three characters are special in mrkdwn. */
const escapeMrkdwn = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const hhmmUtc = (d: Date) =>
  `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")} UTC`;

/** Plain text, for select option descriptions. */
export function describeState(item: CatalogItem): string {
  const s = item.sandbox;
  if (!s) return "No sandbox yet";
  if (s.state === "paused") return "Paused";
  return `Running · pauses ${hhmmUtc(s.endAt)}`;
}

/** mrkdwn, shown in each viewer's own time zone. */
function describeStateMrkdwn(item: CatalogItem): string {
  const s = item.sandbox;
  if (!s) return ":white_circle: No sandbox yet";
  if (s.state === "paused") return ":double_vertical_bar: Paused";
  const unix = Math.floor(s.endAt.getTime() / 1000);
  return `:large_green_circle: Running · pauses <!date^${unix}^{time}|${hhmmUtc(s.endAt)}>`;
}

export function itemTitle(item: Pick<CatalogItem, "name" | "prUrl">): string {
  const name = escapeMrkdwn(item.name);
  return item.prUrl ? `*<${item.prUrl}|${name}>*` : `*${name}*`;
}

/** What the feature is and who made it, as mrkdwn lines. Empty when there's no PR. */
export function describePr(item: CatalogItem): string[] {
  if (item.prNumber === undefined) return [];
  const { intro, highlights = [] } = item.summary ?? {};
  return [
    ...(intro ? [escapeMrkdwn(intro)] : []),
    ...highlights.map((h) => `• ${escapeMrkdwn(h)}`),
    `${item.prAuthor ? `PR by ${item.prAuthor} · ` : ""}\`${item.branch}\``,
  ];
}

/** PR number first, so it survives clipping. */
function optionText(item: CatalogItem): string {
  const text =
    item.prNumber === undefined
      ? item.name
      : `#${item.prNumber} ${item.name.replace(/ \(#\d+\)$/, "")}`;
  return clip(text, MAX_OPTION_TEXT);
}

function optionDescription(item: CatalogItem): string {
  const about = item.summary?.intro ?? item.summary?.highlights[0];
  return clip(
    [describeState(item), about].filter(Boolean).join(" · "),
    MAX_OPTION_TEXT,
  );
}

function confirmDestroy(name: string) {
  return {
    title: { type: "plain_text" as const, text: "Delete sandbox?" },
    text: {
      type: "mrkdwn" as const,
      // Slack caps confirm text at 300 chars.
      text: `This deletes the sandbox for *${escapeMrkdwn(clip(name, 120))}* and everything entered in it. The next start makes a new one with a new URL and fresh seed data.`,
    },
    confirm: { type: "plain_text" as const, text: "Delete" },
    deny: { type: "plain_text" as const, text: "Cancel" },
    style: "danger" as const,
  };
}

function buttonValue(item: CatalogItem, action: SandboxAction): string {
  return JSON.stringify({ action, branch: item.branch, name: item.name });
}

function actionButtons(item: CatalogItem): KnownBlock {
  const running = item.sandbox?.state === "running";
  const elements = [];
  elements.push({
    type: "button" as const,
    action_id: `${BUTTON_ACTION_PREFIX}up`,
    text: {
      type: "plain_text" as const,
      text: item.sandbox ? (running ? "Update" : "Resume") : "Start",
    },
    style: "primary" as const,
    value: buttonValue(item, "up"),
  });
  if (running) {
    elements.push({
      type: "button" as const,
      action_id: `${BUTTON_ACTION_PREFIX}stop`,
      text: { type: "plain_text" as const, text: "Pause" },
      value: buttonValue(item, "stop"),
    });
  }
  if (item.sandbox) {
    elements.push({
      type: "button" as const,
      action_id: `${BUTTON_ACTION_PREFIX}destroy`,
      text: { type: "plain_text" as const, text: "Delete" },
      style: "danger" as const,
      value: buttonValue(item, "destroy"),
      confirm: confirmDestroy(item.name),
    });
  }
  return { type: "actions", elements };
}

/** Slack rejects messages over 50 blocks; each item takes two, plus header and footers. */
export const MAX_STATUS_ITEMS = 23;

export function statusBlocks(
  items: CatalogItem[],
  opts: { buttons: boolean; label: string },
): KnownBlock[] {
  if (items.length === 0) {
    return [
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: `No sandboxes yet. Add the \`${opts.label}\` label to a pcaicode PR to make it available here.`,
        },
      },
    ];
  }
  const blocks: KnownBlock[] = [
    {
      type: "header",
      text: { type: "plain_text", text: "Review sandboxes" },
    },
  ];
  // When there are too many, drop paused sandboxes without a labeled PR first.
  const isPriority = (i: CatalogItem) =>
    i.sandbox?.state === "running" || i.prNumber !== undefined;
  const shown =
    items.length > MAX_STATUS_ITEMS
      ? [
          ...items.filter(isPriority),
          ...items.filter((i) => !isPriority(i)),
        ].slice(0, MAX_STATUS_ITEMS)
      : items;
  for (const item of shown) {
    const lines = [itemTitle(item), describeStateMrkdwn(item)];
    const about = item.summary?.intro ?? item.summary?.highlights[0];
    if (about) lines.push(escapeMrkdwn(clip(about, 200)));
    const s = item.sandbox;
    if (s) {
      lines.push(`<${s.appUrl}|Open app>`);
      if (s.password) {
        lines.push(`Site login: \`${s.basicAuthUser}\` / \`${s.password}\``);
      }
    }
    blocks.push({
      type: "section",
      text: { type: "mrkdwn", text: lines.join("\n") },
    });
    if (opts.buttons) blocks.push(actionButtons(item));
  }
  const hidden = items.length - shown.length;
  if (hidden > 0) {
    blocks.push({
      type: "context",
      elements: [
        {
          type: "mrkdwn",
          text: `…and ${hidden} more. Run \`/sandbox\` to pick from the full list.`,
        },
      ],
    });
  }
  blocks.push({
    type: "context",
    elements: [
      {
        type: "mrkdwn",
        text: `Sandboxes pause about an hour after they're started or updated; "Resume" brings one back with the latest commits. Missing one? Label its PR \`${opts.label}\`.`,
      },
    ],
  });
  return blocks;
}

export function loadingModal(): ModalView {
  return {
    type: "modal",
    callback_id: PICKER_CALLBACK_ID,
    title: { type: "plain_text", text: "Review sandbox" },
    blocks: [
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: ":hourglass_flowing_sand: Loading sandboxes…",
        },
      },
    ],
  };
}

export function messageModal(text: string): ModalView {
  return {
    type: "modal",
    title: { type: "plain_text", text: "Review sandbox" },
    close: { type: "plain_text", text: "Close" },
    blocks: [{ type: "section", text: { type: "mrkdwn", text } }],
  };
}

function detailsBlock(item: CatalogItem): KnownBlock {
  return {
    type: "section",
    text: {
      type: "mrkdwn",
      text: [
        itemTitle(item),
        describeStateMrkdwn(item),
        ...describePr(item),
      ].join("\n"),
    },
  };
}

/** Slack allows at most 100 options in a static select. */
const MAX_OPTIONS = 100;

export function pickerModal(
  items: CatalogItem[],
  channel: string,
  selected?: CatalogItem,
): ModalView {
  const options: PlainTextOption[] = items
    .slice(0, MAX_OPTIONS)
    .map((item) => ({
      text: { type: "plain_text", text: optionText(item) },
      description: { type: "plain_text", text: optionDescription(item) },
      value: item.branch,
    }));
  return {
    type: "modal",
    callback_id: PICKER_CALLBACK_ID,
    private_metadata: JSON.stringify({ channel }),
    title: { type: "plain_text", text: "Review sandbox" },
    submit: { type: "plain_text", text: "Go" },
    close: { type: "plain_text", text: "Cancel" },
    blocks: [
      {
        type: "input",
        block_id: PICKER_ITEM_BLOCK_ID,
        dispatch_action: true,
        label: { type: "plain_text", text: "Sandbox" },
        element: {
          type: "static_select",
          action_id: PICKER_ITEM_ACTION_ID,
          placeholder: { type: "plain_text", text: "Pick a feature" },
          options,
        },
      },
      ...(selected ? [detailsBlock(selected)] : []),
      {
        type: "input",
        block_id: "action",
        label: { type: "plain_text", text: "Action" },
        element: {
          type: "radio_buttons",
          action_id: "action",
          initial_option: {
            text: { type: "plain_text", text: ACTION_LABELS.up },
            value: "up",
          },
          options: ACTIONS.map((a) => ({
            text: { type: "plain_text" as const, text: ACTION_LABELS[a] },
            value: a,
          })),
        },
      },
      {
        type: "context",
        elements: [
          {
            type: "mrkdwn",
            text: "Progress, the link and the password are posted in a thread in this channel.",
          },
        ],
      },
    ],
  };
}

export function confirmDestroyModal(request: ActionRequest): ModalView {
  return {
    type: "modal",
    callback_id: CONFIRM_DESTROY_CALLBACK_ID,
    private_metadata: JSON.stringify(request),
    title: { type: "plain_text", text: "Delete sandbox?" },
    submit: { type: "plain_text", text: "Delete" },
    close: { type: "plain_text", text: "Back" },
    blocks: [
      {
        type: "section",
        text: confirmDestroy(request.name).text,
      },
    ],
  };
}

export const USAGE = [
  "*Review sandboxes*",
  "• `/sandbox`: pick a sandbox and an action",
  "• `/sandbox status`: every sandbox, its state, link and password",
  "• `/sandbox up|stop|destroy <#PR or name>`: e.g. `/sandbox up #917`",
].join("\n");

/** Ephemeral prompt for `/sandbox destroy <x>`: the button's confirm dialog is the check. */
export function destroyPromptBlocks(item: CatalogItem): KnownBlock[] {
  return [
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: `Delete the sandbox for ${itemTitle(item)}?`,
      },
    },
    {
      type: "actions",
      elements: [
        {
          type: "button",
          action_id: `${BUTTON_ACTION_PREFIX}destroy`,
          text: { type: "plain_text", text: "Delete" },
          style: "danger",
          value: buttonValue(item, "destroy"),
          confirm: confirmDestroy(item.name),
        },
      ],
    },
  ];
}
