import {
  openExternalUrl,
  type PluginButtonContentProps,
  type PluginButtonRegistration,
  type PluginClientContext,
  type PluginScreenProps,
  type PluginText,
} from "@getpaseo/plugin/client";
import { copyText } from "@getpaseo/plugin/client/ui";
import { listPreviewsRpc, normalizeDirPath } from "./shared/contracts";
import { PreviewPopoverBody } from "./client/preview-popover";
import { PreviewsOverviewScreen } from "./client/previews-screen";
import { DevPreviewsSettingsScreen } from "./client/settings-screen";
import { createSurfaces } from "./client/surfaces";
import { messages } from "./client/translations";
import {
  getLatestClientSettings,
  subscribeClientSettings,
} from "./client/use-previews";

export default function contribute(client: PluginClientContext) {
  const openSettings = () => client.openSettings("main");

  function OverviewScreen(props: PluginScreenProps) {
    return <PreviewsOverviewScreen {...props} openSettings={openSettings} />;
  }

  function HeaderPopover(props: PluginButtonContentProps) {
    return (
      <PreviewPopoverBody
        theme={props.theme}
        host={props.host}
        layout={props.layout}
        navigation={props.navigation}
        workspaceId={props.workspaceId}
        close={props.close}
        openScreen={(input) => client.openScreen(input)}
        openSettings={openSettings}
      />
    );
  }

  const { PreviewWorkspaceBadge, PreviewComposerPill, PreviewSidebarFooterItem } =
    createSurfaces(openSettings);

  const stopScreen = client.addScreen({
    id: "previews",
    title: messages.message("plugin.screenTitle"),
    Component: OverviewScreen,
  });

  const stopSettings = client.addSettingsScreen({
    id: "main",
    title: messages.message("plugin.title"),
    icon: "Globe",
    Component: DevPreviewsSettingsScreen,
  });

  const stopBadge = client.addWorkspaceRowBadgeItem({
    id: "preview-status",
    title: messages.message("plugin.badgeTitle"),
    icon: "Globe",
    Component: PreviewWorkspaceBadge,
  });

  const stopPill = client.addComposerPillItem({
    id: "preview-pill",
    title: messages.message("plugin.pillTitle"),
    Component: PreviewComposerPill,
  });

  const stopSidebarFooter = client.addSidebarFooterItem({
    id: "previews-overview",
    title: messages.message("plugin.sidebarTitle"),
    Component: PreviewSidebarFooterItem,
  });

  // Imperative workspace header button: tracks live workspaces & reacts to showHeaderButton setting.
  const headerButtons = new Map<string, PluginButtonRegistration<PluginText>>();
  let headerVisible = getLatestClientSettings().showHeaderButton;
  let disposed = false;

  const ensureHeaderButton = (workspaceId: string) => {
    if (disposed || headerButtons.has(workspaceId)) return;
    const reg = client.addHeaderButton({
      id: "dev-preview-header",
      workspaceId,
      button: {
        title: messages.message("plugin.headerTitle"),
        icon: "Globe",
        visible: headerVisible,
        behavior: {
          kind: "popover",
          Content: HeaderPopover,
        },
      },
    });
    headerButtons.set(workspaceId, reg);
  };

  const removeHeaderButton = (workspaceId: string) => {
    const reg = headerButtons.get(workspaceId);
    if (!reg) return;
    reg.remove();
    headerButtons.delete(workspaceId);
  };

  const stopSettingsBridge = subscribeClientSettings((next) => {
    if (next.showHeaderButton === headerVisible) return;
    headerVisible = next.showHeaderButton;
    for (const reg of headerButtons.values()) {
      reg.update({ visible: headerVisible });
    }
  });

  let stopWorkspaceListSub: (() => void) | null = null;
  const stopWorkspaceEvents = client.paseo.workspaces.subscribe((update) => {
    if (disposed) return;
    if (update.kind === "remove") {
      removeHeaderButton(update.id);
    } else if (update.workspace?.id) {
      ensureHeaderButton(update.workspace.id);
    }
  });

  void client.paseo.workspaces
    .list({ subscribe: {} })
    .then((res) => {
      if (disposed) {
        void res.subscription?.release?.();
        return;
      }
      stopWorkspaceListSub = () => {
        void res.subscription?.release?.();
      };
      for (const ws of res.entries ?? []) {
        ensureHeaderButton(ws.id);
      }
    })
    .catch(() => {
      // Fallback: ignore if workspace list is temporarily unavailable
    });

  // Command Center entries
  const stopCmdScreen = client.addCommandCenterItem({
    id: "open-dev-previews",
    title: messages.message("command.openScreen"),
    icon: "Globe",
    keywords: ["preview", "dev", "worktree", "url", "hub"],
    context: "global",
    onSelect({ openScreen }) {
      openScreen({ screenId: "previews" });
    },
  });

  const stopCmdHub = client.addCommandCenterItem({
    id: "open-preview-hub",
    title: messages.message("command.openHub"),
    icon: "ExternalLink",
    keywords: ["preview", "hub", "url"],
    context: "global",
    async onSelect({ rpc, openScreen }) {
      const snap = await rpc(listPreviewsRpc, {});
      if (snap.hubUrl) {
        await openExternalUrl(snap.hubUrl);
      } else {
        openScreen({ screenId: "previews" });
      }
    },
  });

  const stopCmdSettings = client.addCommandCenterItem({
    id: "open-dev-previews-settings",
    title: messages.message("command.openSettings"),
    icon: "Settings",
    keywords: ["preview", "settings", "router"],
    context: "global",
    onSelect({ openSettings: open }) {
      open("main");
    },
  });

  const stopCmdOpenWs = client.addCommandCenterItem({
    id: "open-workspace-preview",
    title: messages.message("command.openWorkspacePreview"),
    icon: "Globe",
    keywords: ["preview", "open", "web"],
    context: "workspace",
    async onSelect({ workspace, rpc, openScreen }) {
      const snap = await rpc(listPreviewsRpc, {});
      const match = snap.previews.find(
        (p) => normalizeDirPath(p.path) === normalizeDirPath(workspace.directory),
      );
      if (match?.primaryUrl) {
        await openExternalUrl(match.primaryUrl);
      } else {
        openScreen({ screenId: "previews" });
      }
    },
  });

  const stopCmdCopyWs = client.addCommandCenterItem({
    id: "copy-workspace-preview",
    title: messages.message("command.copyWorkspacePreview"),
    icon: "Copy",
    keywords: ["preview", "copy", "url"],
    context: "workspace",
    async onSelect({ workspace, rpc }) {
      const snap = await rpc(listPreviewsRpc, {});
      const match = snap.previews.find(
        (p) => normalizeDirPath(p.path) === normalizeDirPath(workspace.directory),
      );
      if (match?.primaryUrl) {
        await copyText(match.primaryUrl);
      }
    },
  });

  const stopSlash = client.addSlashCommand({
    name: "preview",
    description: messages.message("slash.description"),
    argumentHint: messages.message("slash.hint"),
    context: "workspace",
    async onSubmit({ args, workspace, rpc, openScreen }) {
      const arg = args.trim().toLowerCase();
      if (arg === "all" || arg === "list") {
        openScreen({ screenId: "previews" });
        return;
      }
      const snap = await rpc(listPreviewsRpc, {});
      if (arg === "hub") {
        if (snap.hubUrl) {
          await openExternalUrl(snap.hubUrl);
        } else {
          openScreen({ screenId: "previews" });
        }
        return;
      }
      const match = snap.previews.find(
        (p) => normalizeDirPath(p.path) === normalizeDirPath(workspace.directory),
      );
      if (match?.primaryUrl) {
        await openExternalUrl(match.primaryUrl);
      } else {
        openScreen({ screenId: "previews" });
      }
    },
  });

  return () => {
    disposed = true;
    stopSlash();
    stopCmdCopyWs();
    stopCmdOpenWs();
    stopCmdSettings();
    stopCmdHub();
    stopCmdScreen();
    stopSettingsBridge();
    stopWorkspaceEvents();
    stopWorkspaceListSub?.();
    for (const reg of headerButtons.values()) {
      reg.remove();
    }
    headerButtons.clear();
    stopSidebarFooter();
    stopPill();
    stopBadge();
    stopSettings();
    stopScreen();
  };
}
