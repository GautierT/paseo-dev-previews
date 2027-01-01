import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  devPreviewsSettings,
  listPreviewsRpc,
  serviceActionRpc,
  serviceLogsRpc,
  stackActionRpc,
  testRouterRpc,
  type DevPreviewsSettingsValues,
} from "./shared/contracts";
import {
  fetchServiceLogs,
  runServiceAction,
  runStackAction,
} from "./server/controller";
import {
  fetchFromRouter,
  PreviewDiscoveryService,
  writeHubLinksIndex,
} from "./server/discovery";

export default async function contribute(server: PluginServerContext) {
  const settingsHandle = server.registerSettings(devPreviewsSettings);
  const discovery = new PreviewDiscoveryService();

  let currentSettings: DevPreviewsSettingsValues = devPreviewsSettings.schema.parse({});
  const initialState = await settingsHandle.read();
  if (initialState.status === "ready") {
    currentSettings = initialState.values;
  }

  let lastHubWriteAt = 0;
  let hubWriteInflight: Promise<void> | null = null;
  let stopping = false;

  const persistHubLinks = (snapshot: Awaited<ReturnType<PreviewDiscoveryService["getSnapshot"]>>, force = false) => {
    if (stopping) return;
    const now = Date.now();
    if (!force && now - lastHubWriteAt < 5000) return;
    if (hubWriteInflight) return;
    lastHubWriteAt = now;
    hubWriteInflight = writeHubLinksIndex(server.dataDir, server.host.id, snapshot)
      .catch((err: unknown) => {
        console.error("[dev-previews] Failed to update hub-links.json:", err);
      })
      .finally(() => {
        hubWriteInflight = null;
      });
  };

  const refreshHubLinksFromDaemon = (force = false) => {
    if (stopping) return;
    discovery.invalidate();
    void discovery
      .getSnapshot(server.paseo, currentSettings, false)
      .then((snap) => persistHubLinks(snap, force))
      .catch(() => {});
  };

  refreshHubLinksFromDaemon(true);

  const stopHooks = [
    server.addHook("agent.create.after", async () => {
      refreshHubLinksFromDaemon(true);
    }),
    server.addHook("agent.turn.after", async () => {
      refreshHubLinksFromDaemon(false);
    }),
    server.addHook("agent.close.after", async () => {
      refreshHubLinksFromDaemon(true);
    }),
    server.addHook("agent.archive.after", async () => {
      refreshHubLinksFromDaemon(true);
    }),
    server.addHook("workspace.create.after", async () => {
      refreshHubLinksFromDaemon(true);
    }),
    server.addHook("workspace.archive.after", async () => {
      refreshHubLinksFromDaemon(true);
    }),
  ];

  const stopSettingsSub = settingsHandle.subscribe((next) => {
    if (next.status !== "ready") return;
    currentSettings = next.values;
    refreshHubLinksFromDaemon(true);
  });

  server.handle(listPreviewsRpc, async ({ forceFresh }, ctx) => {
    const snap = await discovery.getSnapshot(ctx.paseo, currentSettings, Boolean(forceFresh));
    persistHubLinks(snap, Boolean(forceFresh));
    return snap;
  });

  server.handle(testRouterRpc, async ({ routerUrl }) => {
    const started = Date.now();
    const res = await fetchFromRouter(routerUrl, true);
    const durationMs = Date.now() - started;
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        previewCount: 0,
        hubUrl: null,
        durationMs,
        message: res.error ?? "Unable to reach preview router.",
      };
    }
    return {
      ok: true,
      status: res.status,
      previewCount: res.previews.length,
      hubUrl: res.hubUrl,
      durationMs,
      message: `Connected (${res.previews.length} preview${res.previews.length === 1 ? "" : "s"} in ${durationMs} ms).`,
    };
  });

  server.handle(stackActionRpc, async ({ workspaceId, path, action }, ctx) => {
    return runStackAction({
      paseo: ctx.paseo,
      discovery,
      settings: currentSettings,
      workspaceId,
      targetPath: path,
      action,
    });
  });

  server.handle(serviceActionRpc, async ({ path, serviceName, action }, ctx) => {
    return runServiceAction({
      paseo: ctx.paseo,
      discovery,
      settings: currentSettings,
      targetPath: path,
      serviceName,
      action,
    });
  });

  server.handle(serviceLogsRpc, async ({ path, serviceName, lines }, ctx) => {
    return fetchServiceLogs({
      paseo: ctx.paseo,
      discovery,
      settings: currentSettings,
      targetPath: path,
      serviceName,
      lines,
    });
  });

  console.log("[dev-previews] Server ready.");

  return () => {
    stopping = true;
    for (const stop of stopHooks) stop();
    stopSettingsSub();
    discovery.invalidate();
    console.log("[dev-previews] Server stopped.");
  };
}
