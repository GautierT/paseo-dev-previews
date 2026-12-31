import {
  type PluginComposerPillItemProps,
  type PluginComposerPillPopoverProps,
  type PluginSidebarItemProps,
  type PluginWorkspaceRowBadgeItemProps,
  useTranslation,
  useWorkspace,
} from "@getpaseo/plugin/client";
import {
  ComposerPill,
  SidebarRow,
  WorkspaceRowBadge,
} from "@getpaseo/plugin/client/ui";
import { useCallback } from "react";
import { Text, View } from "react-native";
import {
  getBadgeLabel,
  normalizeDirPath,
  statusToBadgeTone,
} from "../shared/contracts";
import { PreviewPopoverBody } from "./preview-popover";
import { messages } from "./translations";
import { usePreviewsSnapshot } from "./use-previews";

export function createSurfaces(openSettings: () => void) {
  function PreviewWorkspaceBadge({ workspaceId }: PluginWorkspaceRowBadgeItemProps) {
    const { t } = useTranslation(messages);
    const directory = useWorkspace(workspaceId, (ws) => ws.directory);
    const { byPath, settings } = usePreviewsSnapshot();

    if (!settings.showWorkspaceBadge || !directory) return null;
    const preview = byPath.get(normalizeDirPath(directory));
    if (!preview) return null;
    if (preview.status === "stopped" && !settings.showStoppedBadges) return null;

    const label = getBadgeLabel(preview, settings.badgeFormat, {
      running: t("status.running"),
      starting: t("status.starting"),
      degraded: t("status.degraded"),
      stopped: t("status.stopped"),
    });

    return (
      <WorkspaceRowBadge
        icon="Globe"
        label={label}
        tone={statusToBadgeTone(preview.status)}
        accessibilityLabel={`${t("plugin.badgeTitle")}: ${label}`}
      />
    );
  }

  function PreviewComposerPillPopover(props: PluginComposerPillPopoverProps) {
    return (
      <PreviewPopoverBody
        {...props}
        openSettings={openSettings}
      />
    );
  }

  function PreviewComposerPill({
    workspaceId,
    openPopover,
  }: PluginComposerPillItemProps) {
    const { t } = useTranslation(messages);
    const directory = useWorkspace(workspaceId, (ws) => ws.directory);
    const { byPath, controllableSet, settings } = usePreviewsSnapshot();

    const handlePress = useCallback(() => {
      openPopover(PreviewComposerPillPopover);
    }, [openPopover]);

    if (!settings.showComposerPill || !directory) return null;

    const normalized = normalizeDirPath(directory);
    const preview = byPath.get(normalized);
    const controllable = controllableSet.has(normalized);

    if (!preview || preview.status === "stopped") {
      if (!settings.composerPillShowWhenStopped || (!preview && !controllable)) {
        return null;
      }
      return (
        <ComposerPill
          icon="Play"
          label={t("status.startPill")}
          title={t("plugin.pillTitle")}
          onPress={handlePress}
        />
      );
    }

    let label = t("status.running");
    if (preview.status === "starting") {
      label = t("status.starting");
    } else if (preview.status === "degraded") {
      label = t("status.degraded");
    } else if (preview.summary.totalActiveServices > 0) {
      label = `${t("status.running")} · ${preview.summary.runningServices}/${preview.summary.totalActiveServices}`;
    }

    return (
      <ComposerPill
        icon={preview.status === "degraded" ? "AlertTriangle" : "Globe"}
        label={label}
        title={preview.slug}
        onPress={handlePress}
      />
    );
  }

  function PreviewSidebarFooterItem({
    theme,
    currentScreen,
    openScreen,
  }: PluginSidebarItemProps) {
    const { t } = useTranslation(messages);
    const { activeCount, settings } = usePreviewsSnapshot();

    if (!settings.showSidebarFooter) return null;

    return (
      <SidebarRow
        icon="Globe"
        label={t("plugin.sidebarTitle")}
        active={currentScreen?.screenId === "previews"}
        onPress={() => openScreen({ screenId: "previews" })}
        trailing={
          activeCount > 0 ? (
            <View
              style={{
                paddingHorizontal: 7,
                paddingVertical: 2,
                borderRadius: 999,
                backgroundColor: theme.colors.surface2,
              }}
            >
              <Text
                style={{
                  color: theme.colors.statusSuccess,
                  fontSize: (theme.fontSize?.sm ?? 12) - 1,
                  fontWeight: "600",
                }}
              >
                {activeCount}
              </Text>
            </View>
          ) : null
        }
      />
    );
  }

  return {
    PreviewWorkspaceBadge,
    PreviewComposerPill,
    PreviewSidebarFooterItem,
  };
}
