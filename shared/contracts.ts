import { defineRpc, defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const previewStatusSchema = z.enum(["running", "starting", "degraded", "stopped"]);
export type PreviewStatus = z.infer<typeof previewStatusSchema>;

export const badgeFormatSchema = z.enum(["status", "slug", "services", "memory"]);
export type BadgeFormat = z.infer<typeof badgeFormatSchema>;

export const refreshIntervalSchema = z.enum(["5", "10", "15", "30", "60"]);
export type RefreshIntervalSetting = z.infer<typeof refreshIntervalSchema>;

export const previewLinkSchema = z.object({
  id: z.string(),
  label: z.string(),
  url: z.string(),
  localUrl: z.string().nullable(),
  up: z.boolean(),
  primary: z.boolean(),
});
export type PreviewLink = z.infer<typeof previewLinkSchema>;

export const previewServiceSchema = z.object({
  name: z.string(),
  namespace: z.string(),
  status: z.string(),
  ready: z.boolean(),
  hasReadyProbe: z.boolean(),
  restarts: z.number(),
  exitCode: z.number().nullable(),
  ageMs: z.number(),
  memBytes: z.number(),
  running: z.boolean(),
});
export type PreviewService = z.infer<typeof previewServiceSchema>;

export const previewSummarySchema = z.object({
  runningServices: z.number(),
  totalActiveServices: z.number(),
  failedServices: z.number(),
  totalMemBytes: z.number().default(0),
  webUp: z.boolean(),
  apiUp: z.boolean(),
});
export type PreviewSummary = z.infer<typeof previewSummarySchema>;

export const previewLinkedAgentSchema = z.object({
  id: z.string(),
  workspaceId: z.string().nullable(),
  title: z.string(),
  status: z.string(),
  updatedAt: z.string().nullable(),
});
export type PreviewLinkedAgent = z.infer<typeof previewLinkedAgentSchema>;

export const previewItemSchema = z.object({
  id: z.string(),
  slug: z.string(),
  path: z.string(),
  branch: z.string().nullable(),
  isPrimary: z.boolean(),
  portOffset: z.number().nullable(),
  startedAt: z.string().nullable(),
  processComposePort: z.number().nullable(),
  supervisorUp: z.boolean(),
  status: previewStatusSchema,
  source: z.enum(["router", "local", "merged"]),
  primaryUrl: z.string().nullable(),
  links: z.array(previewLinkSchema),
  services: z.array(previewServiceSchema),
  summary: previewSummarySchema,
  canStart: z.boolean(),
  canStop: z.boolean(),
  workspaceId: z.string().nullable().optional(),
  workspaceName: z.string().nullable().optional(),
  agents: z.array(previewLinkedAgentSchema).default([]),
});
export type PreviewItem = z.infer<typeof previewItemSchema>;

export const previewsSnapshotSchema = z.object({
  generatedAt: z.string(),
  routerConfigured: z.boolean(),
  routerOk: z.boolean(),
  routerError: z.string().nullable(),
  hubUrl: z.string().nullable(),
  previews: z.array(previewItemSchema),
  controllablePaths: z.array(z.string()),
});
export type PreviewsSnapshot = z.infer<typeof previewsSnapshotSchema>;

export const devPreviewsSettings = defineSettings({
  id: "dev-previews",
  scope: "host",
  version: 1,
  schema: z.object({
    // Discovery & data source
    routerUrl: z.string().default(""),
    hubUrlOverride: z.string().default(""),
    localFallbackEnabled: z.boolean().default(true),
    stackFileRelativePath: z.string().default(".dev/stack.json"),
    refreshIntervalSeconds: refreshIntervalSchema.default("10"),

    // UI surfaces (all toggleable live)
    showWorkspaceBadge: z.boolean().default(true),
    badgeFormat: badgeFormatSchema.default("status"),
    showStoppedBadges: z.boolean().default(false),
    showComposerPill: z.boolean().default(true),
    composerPillShowWhenStopped: z.boolean().default(true),
    showHeaderButton: z.boolean().default(true),
    showSidebarFooter: z.boolean().default(true),
    showMemoryUsage: z.boolean().default(true),

    // Stack & service controls
    enableStackControls: z.boolean().default(true),
    showOptionalServices: z.boolean().default(false),
    preferInAppBrowser: z.boolean().default(false),
    startScriptName: z.string().default("dev:up"),
    stopScriptName: z.string().default("dev:down"),
    startFallbackCommand: z.string().default("bun run dev:up"),
    stopFallbackCommand: z.string().default("bun run dev:down"),
    quickNote: z.string().default(""),
  }),
});

export type DevPreviewsSettingsValues = z.infer<typeof devPreviewsSettings.schema>;

export const listPreviewsRpc = defineRpc({
  name: "previews.list",
  permissions: ["workspace.read"],
  input: z.object({
    forceFresh: z.boolean().optional(),
  }),
  output: previewsSnapshotSchema,
});

export const testRouterRpc = defineRpc({
  name: "previews.test_router",
  permissions: ["workspace.read"],
  input: z.object({
    routerUrl: z.string().trim().min(1),
  }),
  output: z.object({
    ok: z.boolean(),
    status: z.number(),
    previewCount: z.number(),
    hubUrl: z.string().nullable(),
    durationMs: z.number(),
    message: z.string(),
  }),
});

export const stackActionRpc = defineRpc({
  name: "previews.stack_action",
  permissions: ["workspace.write"],
  input: z.object({
    workspaceId: z.string().optional(),
    path: z.string().min(1),
    action: z.enum(["start", "stop"]),
  }),
  output: z.object({
    ok: z.boolean(),
    method: z.enum(["workspace_script", "command"]),
    message: z.string(),
  }),
});

export const serviceActionRpc = defineRpc({
  name: "previews.service_action",
  permissions: ["workspace.write"],
  input: z.object({
    path: z.string().min(1),
    serviceName: z.string().min(1).max(100),
    action: z.enum(["restart", "start", "stop"]),
  }),
  output: z.object({
    ok: z.boolean(),
    message: z.string(),
  }),
});

export const serviceLogsRpc = defineRpc({
  name: "previews.service_logs",
  permissions: ["workspace.read"],
  input: z.object({
    path: z.string().min(1),
    serviceName: z.string().min(1).max(100),
    lines: z.number().int().min(1).max(200).optional(),
  }),
  output: z.object({
    ok: z.boolean(),
    lines: z.array(z.string()),
    message: z.string().nullable(),
  }),
});

// --- Pure helpers shared between client & server ----------------------------

export function normalizeDirPath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed === "/") return "/";
  return trimmed.replace(/\/+$/, "");
}

export function isValidHttpUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function formatCompactSlug(slug: string, maxLen = 18): string {
  if (slug.length <= maxLen) return slug;
  return `${slug.slice(0, Math.max(4, maxLen - 1))}…`;
}

export function formatDurationShort(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const sec = Math.floor(ms / 1000);
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m`;
  const hours = Math.floor(min / 60);
  const remMin = min % 60;
  if (hours < 24) return remMin > 0 ? `${hours}h${remMin}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}d`;
}

export function formatBytesShort(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  const mb = bytes / (1024 * 1024);
  if (mb < 1024) return `${Math.round(mb)} MB`;
  return `${(mb / 1024).toFixed(1)} GB`;
}

export function stripAnsi(raw: string): string {
  // Strips standard ANSI CSI / OSC escape sequences for clean React Native rendering.
  return raw.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "").replace(/\u001b\][^\u0007]*\u0007/g, "");
}

export function statusToBadgeTone(
  status: PreviewStatus,
): "success" | "warning" | "danger" | "muted" {
  switch (status) {
    case "running":
      return "success";
    case "starting":
      return "warning";
    case "degraded":
      return "danger";
    case "stopped":
      return "muted";
  }
}

export function getBadgeLabel(
  preview: Pick<PreviewItem, "slug" | "status" | "summary">,
  format: BadgeFormat,
  labels: Record<PreviewStatus, string>,
): string {
  if (format === "slug") {
    return formatCompactSlug(preview.slug, 18);
  }
  if (format === "services") {
    if (preview.summary.totalActiveServices > 0) {
      return `${preview.summary.runningServices}/${preview.summary.totalActiveServices}`;
    }
    return labels[preview.status];
  }
  if (format === "memory") {
    const mem = formatBytesShort(preview.summary.totalMemBytes);
    return mem || labels[preview.status];
  }
  return labels[preview.status];
}
