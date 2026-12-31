import {
  openExternalUrl,
  type PluginHostNavigationActions,
  type PluginOpenScreenInput,
  type PluginSurfaceProps,
  useRpc,
  useTranslation,
  useWorkspace,
} from "@getpaseo/plugin/client";
import { copyText, Icon, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  formatBytesShort,
  formatDurationShort,
  normalizeDirPath,
  serviceLogsRpc,
  type PreviewLink,
  type PreviewService,
  type PreviewStatus,
} from "../shared/contracts";
import { messages } from "./translations";
import { usePreviewMutations, usePreviewsSnapshot } from "./use-previews";

export interface PreviewPopoverBodyProps extends PluginSurfaceProps {
  workspaceId: string;
  close(): void;
  openScreen?: (input: PluginOpenScreenInput) => void;
  openSettings?: () => void;
}

function statusColor(
  status: PreviewStatus,
  colors: PluginSurfaceProps["theme"]["colors"],
): string {
  switch (status) {
    case "running":
      return colors.statusSuccess;
    case "starting":
      return colors.statusWarning;
    case "degraded":
      return colors.statusDanger;
    case "stopped":
      return colors.foregroundMuted;
  }
}

export function PreviewPopoverBody({
  workspaceId,
  theme,
  layout,
  host,
  navigation,
  close,
  openScreen,
  openSettings,
}: PreviewPopoverBodyProps) {
  const { t } = useTranslation(messages);
  const toast = useToast();
  const workspace = useWorkspace(workspaceId, (ws) => ({
    id: ws.id,
    name: ws.name,
    directory: ws.directory,
    branch: ws.branch,
  }));

  const { snapshot, byPath, controllableSet, settings } = usePreviewsSnapshot();
  const { refresh, stackAction, serviceAction } = usePreviewMutations();
  const fetchLogs = useRpc(serviceLogsRpc);

  const [selectedLogsService, setSelectedLogsService] = useState<string | null>(null);
  const [logLines, setLogLines] = useState<string[]>([]);
  const [logError, setLogError] = useState<string | null>(null);

  const logsMutation = useMutation({
    mutationFn: (input: { path: string; serviceName: string }) =>
      fetchLogs({ path: input.path, serviceName: input.serviceName, lines: 45 }),
    onSuccess: (res, vars) => {
      setSelectedLogsService(vars.serviceName);
      if (res.ok) {
        setLogLines(res.lines);
        setLogError(null);
      } else {
        setLogLines([]);
        setLogError(res.message ?? "Unable to load logs");
      }
    },
    onError: (err: unknown) => {
      setLogLines([]);
      setLogError(err instanceof Error ? err.message : String(err));
    },
  });

  const normalizedDir = workspace?.directory ? normalizeDirPath(workspace.directory) : "";
  const preview = normalizedDir ? byPath.get(normalizedDir) ?? null : null;
  const isControllable = normalizedDir ? controllableSet.has(normalizedDir) : false;

  const canOpenInApp = typeof navigation?.openBrowser === "function";

  const openUrl = async (url: string, forceInApp?: boolean) => {
    const useInApp = forceInApp ?? (settings.preferInAppBrowser && canOpenInApp);
    if (useInApp && navigation?.openBrowser) {
      navigation.openBrowser({ url, workspaceId, serverId: host.id });
      close();
      return;
    }
    await openExternalUrl(url);
  };

  const handleCopy = async (url: string) => {
    try {
      await copyText(url);
      toast.show(t("popover.copied", { url }), { variant: "success" });
    } catch {
      toast.error(t("popover.copyFailed"));
    }
  };

  const handleStackAction = (action: "start" | "stop") => {
    if (!normalizedDir) return;
    stackAction.mutate(
      { workspaceId, path: normalizedDir, action },
      {
        onSuccess: (res) => {
          toast.show(
            action === "start"
              ? t("popover.stackStarted", { method: res.method })
              : t("popover.stackStopped", { method: res.method }),
            { variant: "success" },
          );
        },
        onError: (err: unknown) => {
          const error = err instanceof Error ? err.message : String(err);
          toast.error(t("popover.actionFailed", { error }));
        },
      },
    );
  };

  const handleServiceAction = (serviceName: string, action: "restart" | "start" | "stop") => {
    if (!normalizedDir) return;
    serviceAction.mutate(
      { path: normalizedDir, serviceName, action },
      {
        onSuccess: () => {
          const key =
            action === "restart"
              ? "popover.serviceRestarted"
              : action === "start"
                ? "popover.serviceStarted"
                : "popover.serviceStopped";
          toast.show(t(key, { name: serviceName }), { variant: "success" });
        },
        onError: (err: unknown) => {
          const error = err instanceof Error ? err.message : String(err);
          toast.error(t("popover.actionFailed", { error }));
        },
      },
    );
  };

  const activeServices = useMemo(
    () => (preview?.services ?? []).filter((s) => s.status !== "Disabled"),
    [preview],
  );
  const optionalServices = useMemo(
    () =>
      settings.showOptionalServices
        ? (preview?.services ?? []).filter((s) => s.status === "Disabled")
        : [],
    [preview, settings.showOptionalServices],
  );

  const statusText = (s: PreviewStatus): string => {
    switch (s) {
      case "running":
        return t("status.runningLabel");
      case "starting":
        return t("status.startingLabel");
      case "degraded":
        return t("status.degradedLabel");
      case "stopped":
        return t("status.stoppedLabel");
    }
  };

  const styles = useMemo(
    () => ({
      root: {
        flex: 1,
        minHeight: 0,
        backgroundColor: theme.colors.surface0,
      },
      header: {
        paddingHorizontal: 14,
        paddingTop: 12,
        paddingBottom: 10,
        borderBottomWidth: 1,
        borderBottomColor: theme.colors.border,
        gap: 4,
      },
      headerTop: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        justifyContent: "space-between" as const,
        gap: 8,
      },
      titleGroup: {
        flex: 1,
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 8,
        minWidth: 0,
      },
      title: {
        color: theme.colors.foreground,
        fontSize: theme.fontSize?.base ?? 15,
        fontWeight: "600" as const,
        flexShrink: 1,
      },
      statusBadge: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 5,
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 999,
        backgroundColor: theme.colors.surface1,
        borderWidth: 1,
        borderColor: theme.colors.border,
      },
      dot: {
        width: 7,
        height: 7,
        borderRadius: 4,
      },
      statusLabel: {
        fontSize: theme.fontSize?.sm ?? 12,
        fontWeight: "600" as const,
      },
      meta: {
        color: theme.colors.foregroundMuted,
        fontSize: theme.fontSize?.sm ?? 12,
      },
      iconBtn: {
        padding: 6,
        borderRadius: 8,
        backgroundColor: theme.colors.surface1,
        borderWidth: 1,
        borderColor: theme.colors.border,
      },
      body: {
        flex: 1,
      },
      bodyContent: {
        padding: 14,
        gap: 14,
      },
      sectionTitle: {
        color: theme.colors.foregroundMuted,
        fontSize: theme.fontSize?.sm ?? 12,
        fontWeight: "600" as const,
        textTransform: "uppercase" as const,
        letterSpacing: 0.4,
        marginBottom: 6,
      },
      cardList: {
        gap: 8,
      },
      linkRow: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 8,
        padding: 10,
        borderRadius: 10,
        backgroundColor: theme.colors.surface1,
        borderWidth: 1,
        borderColor: theme.colors.border,
      },
      linkRowPrimary: {
        borderColor: theme.colors.accent,
      },
      linkMain: {
        flex: 1,
        minWidth: 0,
        gap: 2,
      },
      linkTitleRow: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 6,
      },
      linkLabel: {
        color: theme.colors.foreground,
        fontSize: theme.fontSize?.base ?? 14,
        fontWeight: "600" as const,
      },
      linkUrl: {
        color: theme.colors.foregroundMuted,
        fontSize: theme.fontSize?.sm ?? 12,
      },
      smallActionBtn: {
        paddingHorizontal: 8,
        paddingVertical: 6,
        borderRadius: 8,
        backgroundColor: theme.colors.surface2,
        borderWidth: 1,
        borderColor: theme.colors.border,
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 4,
      },
      smallActionText: {
        color: theme.colors.foreground,
        fontSize: theme.fontSize?.sm ?? 12,
        fontWeight: "500" as const,
      },
      primaryActionBtn: {
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 8,
        backgroundColor: theme.colors.accent,
        flexDirection: "row" as const,
        alignItems: "center" as const,
        justifyContent: "center" as const,
        gap: 6,
      },
      primaryActionText: {
        color: theme.colors.accentForeground,
        fontSize: theme.fontSize?.sm ?? 13,
        fontWeight: "600" as const,
      },
      dangerBtn: {
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 8,
        backgroundColor: theme.colors.surface1,
        borderWidth: 1,
        borderColor: theme.colors.statusDanger,
        flexDirection: "row" as const,
        alignItems: "center" as const,
        justifyContent: "center" as const,
        gap: 6,
      },
      dangerBtnText: {
        color: theme.colors.statusDanger,
        fontSize: theme.fontSize?.sm ?? 13,
        fontWeight: "600" as const,
      },
      serviceRow: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        justifyContent: "space-between" as const,
        gap: 8,
        paddingHorizontal: 10,
        paddingVertical: 8,
        borderRadius: 8,
        backgroundColor: theme.colors.surface1,
        borderWidth: 1,
        borderColor: theme.colors.border,
      },
      serviceLeft: {
        flex: 1,
        minWidth: 0,
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 8,
      },
      serviceName: {
        color: theme.colors.foreground,
        fontSize: theme.fontSize?.sm ?? 13,
        fontWeight: "500" as const,
      },
      serviceMeta: {
        color: theme.colors.foregroundMuted,
        fontSize: (theme.fontSize?.sm ?? 12) - 1,
      },
      serviceActions: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 6,
      },
      logsBox: {
        padding: 10,
        borderRadius: 8,
        backgroundColor: theme.colors.surface1,
        borderWidth: 1,
        borderColor: theme.colors.border,
        gap: 6,
      },
      logsHeader: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        justifyContent: "space-between" as const,
      },
      logsText: {
        color: theme.colors.foreground,
        fontSize: Math.max(11, (theme.fontSize?.code ?? 12) - 1),
        fontFamily: "monospace",
      },
      emptyBox: {
        padding: 14,
        borderRadius: 10,
        backgroundColor: theme.colors.surface1,
        borderWidth: 1,
        borderColor: theme.colors.border,
        gap: 6,
      },
      noteBox: {
        padding: 10,
        borderRadius: 8,
        backgroundColor: theme.colors.surface1,
        borderWidth: 1,
        borderColor: theme.colors.border,
        gap: 2,
      },
      warnBox: {
        padding: 10,
        borderRadius: 8,
        backgroundColor: theme.colors.surface1,
        borderWidth: 1,
        borderColor: theme.colors.statusWarning,
      },
      footer: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        justifyContent: "space-between" as const,
        gap: 8,
        paddingHorizontal: 14,
        paddingVertical: 10,
        borderTopWidth: 1,
        borderTopColor: theme.colors.border,
        backgroundColor: theme.colors.surface0,
      },
      footerGroup: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 8,
      },
      disabled: {
        opacity: 0.5,
      },
    }),
    [theme],
  );

  const renderLinkRow = (link: PreviewLink) => {
    const dotColor = link.up ? theme.colors.statusSuccess : theme.colors.foregroundMuted;
    return (
      <View
        key={link.id}
        style={[styles.linkRow, link.primary && styles.linkRowPrimary]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Open ${link.label}`}
          onPress={() => void openUrl(link.url)}
          style={styles.linkMain}
        >
          <View style={styles.linkTitleRow}>
            <View style={[styles.dot, { backgroundColor: dotColor }]} />
            <Text style={styles.linkLabel} numberOfLines={1}>
              {link.label}
            </Text>
          </View>
          <Text style={styles.linkUrl} numberOfLines={1}>
            {link.url.replace(/^https?:\/\//, "")}
          </Text>
        </Pressable>

        {canOpenInApp && !settings.preferInAppBrowser ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("popover.openInApp")}
            onPress={() => void openUrl(link.url, true)}
            style={styles.smallActionBtn}
          >
            <Icon name="Globe" size={14} color={theme.colors.foreground} />
          </Pressable>
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Copy ${link.label} URL`}
          onPress={() => void handleCopy(link.url)}
          style={styles.smallActionBtn}
        >
          <Icon name="Copy" size={14} color={theme.colors.foreground} />
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${t("popover.openExternal")} ${link.label}`}
          onPress={() => void openUrl(link.url)}
          style={link.primary ? styles.primaryActionBtn : styles.smallActionBtn}
        >
          <Icon
            name="ExternalLink"
            size={14}
            color={link.primary ? theme.colors.accentForeground : theme.colors.foreground}
          />
          {!layout.compact && link.primary ? (
            <Text style={styles.primaryActionText}>{t("popover.openExternal")}</Text>
          ) : null}
        </Pressable>
      </View>
    );
  };

  const renderServiceRow = (svc: PreviewService, isOptional = false) => {
    const failed = svc.status === "Error" || svc.status === "Completed" || svc.status === "Skipped";
    const dotColor = failed
      ? theme.colors.statusDanger
      : svc.running && (!svc.hasReadyProbe || svc.ready)
        ? theme.colors.statusSuccess
        : svc.running
          ? theme.colors.statusWarning
          : theme.colors.foregroundMuted;

    const metaParts: string[] = [];
    if (svc.ageMs > 0) metaParts.push(formatDurationShort(svc.ageMs));
    if (settings.showMemoryUsage && svc.memBytes > 0) {
      metaParts.push(formatBytesShort(svc.memBytes));
    }
    if (svc.restarts > 0) metaParts.push(t("popover.restarts", { count: svc.restarts }));
    if (svc.hasReadyProbe && svc.running && !svc.ready) metaParts.push("probe…");
    if (failed) metaParts.push(svc.status);

    return (
      <View key={svc.name} style={styles.serviceRow}>
        <View style={styles.serviceLeft}>
          <View style={[styles.dot, { backgroundColor: dotColor }]} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.serviceName} numberOfLines={1}>
              {svc.name}
            </Text>
            {metaParts.length > 0 ? (
              <Text style={styles.serviceMeta} numberOfLines={1}>
                {metaParts.join(" · ")}
              </Text>
            ) : null}
          </View>
        </View>

        {settings.enableStackControls && preview?.supervisorUp ? (
          <View style={styles.serviceActions}>
            {!isOptional ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${t("common.logs")} ${svc.name}`}
                disabled={logsMutation.isPending}
                onPress={() => logsMutation.mutate({ path: normalizedDir, serviceName: svc.name })}
                style={styles.smallActionBtn}
              >
                <Icon name="Terminal" size={13} color={theme.colors.foreground} />
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${isOptional ? t("common.start") : t("common.restart")} ${svc.name}`}
              disabled={serviceAction.isPending}
              onPress={() =>
                handleServiceAction(svc.name, isOptional ? "start" : "restart")
              }
              style={[styles.smallActionBtn, serviceAction.isPending && styles.disabled]}
            >
              <Icon
                name={isOptional ? "Play" : "RotateCw"}
                size={13}
                color={theme.colors.foreground}
              />
            </Pressable>
          </View>
        ) : null}
      </View>
    );
  };

  const currentStatus: PreviewStatus = preview?.status ?? "stopped";
  const badgeColor = statusColor(currentStatus, theme.colors);
  const titleText = preview?.slug ?? workspace?.name ?? t("plugin.title");
  const metaParts: string[] = [];
  if (preview?.branch ?? workspace?.branch) {
    metaParts.push(preview?.branch ?? workspace?.branch ?? "");
  }
  if (preview?.portOffset !== null && preview?.portOffset !== undefined) {
    metaParts.push(t("popover.offsetMeta", { offset: String(preview.portOffset) }));
  }
  if (settings.showMemoryUsage && preview && preview.summary.totalMemBytes > 0) {
    metaParts.push(formatBytesShort(preview.summary.totalMemBytes));
  }

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <View style={styles.headerTop}>
          <View style={styles.titleGroup}>
            <Text style={styles.title} numberOfLines={1}>
              {titleText}
            </Text>
            <View style={styles.statusBadge}>
              <View style={[styles.dot, { backgroundColor: badgeColor }]} />
              <Text style={[styles.statusLabel, { color: badgeColor }]}>
                {statusText(currentStatus)}
              </Text>
            </View>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("popover.refresh")}
            disabled={refresh.isPending}
            onPress={() => refresh.mutate()}
            style={[styles.iconBtn, refresh.isPending && styles.disabled]}
          >
            <Icon name="RefreshCw" size={14} color={theme.colors.foreground} />
          </Pressable>
        </View>
        {metaParts.length > 0 ? (
          <Text style={styles.meta} numberOfLines={1}>
            {metaParts.join(" · ")}
          </Text>
        ) : null}
      </View>

      <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent}>
        {snapshot?.routerConfigured && !snapshot.routerOk && snapshot.routerError ? (
          <View style={styles.warnBox}>
            <Text style={{ color: theme.colors.statusWarning, fontSize: theme.fontSize?.sm ?? 12 }}>
              {t("popover.routerOffline", { error: snapshot.routerError })}
            </Text>
          </View>
        ) : null}

        {preview && preview.links.length > 0 ? (
          <View>
            <Text style={styles.sectionTitle}>{t("popover.linksSection")}</Text>
            <View style={styles.cardList}>{preview.links.map(renderLinkRow)}</View>
          </View>
        ) : (
          <View style={styles.emptyBox}>
            <Text style={styles.linkLabel}>{t("popover.noStackTitle")}</Text>
            <Text style={styles.meta}>
              {isControllable ? t("popover.startStackHint") : t("popover.noStackHint")}
            </Text>
          </View>
        )}

        {activeServices.length > 0 ? (
          <View>
            <Text style={styles.sectionTitle}>
              {t("popover.servicesSection", {
                running: String(preview?.summary.runningServices ?? 0),
                total: String(preview?.summary.totalActiveServices ?? activeServices.length),
              })}
            </Text>
            <View style={styles.cardList}>{activeServices.map((s) => renderServiceRow(s, false))}</View>
          </View>
        ) : null}

        {selectedLogsService ? (
          <View style={styles.logsBox}>
            <View style={styles.logsHeader}>
              <Text style={styles.serviceName}>
                {t("popover.logsTitle", { name: selectedLogsService })}
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setSelectedLogsService(null);
                  setLogLines([]);
                  setLogError(null);
                }}
              >
                <Text style={styles.meta}>{t("popover.closeLogs")}</Text>
              </Pressable>
            </View>
            {logsMutation.isPending ? (
              <Text style={styles.meta}>{t("popover.logsLoading")}</Text>
            ) : logError ? (
              <Text style={{ color: theme.colors.statusDanger, fontSize: theme.fontSize?.sm ?? 12 }}>
                {logError}
              </Text>
            ) : logLines.length === 0 ? (
              <Text style={styles.meta}>{t("popover.logsEmpty")}</Text>
            ) : (
              <Text style={styles.logsText} selectable>
                {logLines.slice(-30).join("\n")}
              </Text>
            )}
          </View>
        ) : null}

        {optionalServices.length > 0 ? (
          <View>
            <Text style={styles.sectionTitle}>{t("popover.optionalSection")}</Text>
            <View style={styles.cardList}>
              {optionalServices.map((s) => renderServiceRow(s, true))}
            </View>
          </View>
        ) : null}

        {settings.enableStackControls && (preview || isControllable) ? (
          <View style={{ flexDirection: "row", gap: 8 }}>
            {currentStatus === "stopped" ? (
              <Pressable
                accessibilityRole="button"
                disabled={stackAction.isPending}
                onPress={() => handleStackAction("start")}
                style={[styles.primaryActionBtn, { flex: 1 }, stackAction.isPending && styles.disabled]}
              >
                <Icon name="Play" size={14} color={theme.colors.accentForeground} />
                <Text style={styles.primaryActionText}>
                  {stackAction.isPending ? t("popover.startingStack") : t("popover.startStack")}
                </Text>
              </Pressable>
            ) : (
              <Pressable
                accessibilityRole="button"
                disabled={stackAction.isPending}
                onPress={() => handleStackAction("stop")}
                style={[styles.dangerBtn, { flex: 1 }, stackAction.isPending && styles.disabled]}
              >
                <Icon name="Square" size={13} color={theme.colors.statusDanger} />
                <Text style={styles.dangerBtnText}>
                  {stackAction.isPending ? t("popover.stoppingStack") : t("popover.stopStack")}
                </Text>
              </Pressable>
            )}
          </View>
        ) : null}

        {settings.quickNote.trim().length > 0 ? (
          <View style={styles.noteBox}>
            <Text style={styles.serviceMeta}>{t("popover.quickNoteTitle")}</Text>
            <Text style={styles.meta} selectable>
              {settings.quickNote.trim()}
            </Text>
          </View>
        ) : null}
      </ScrollView>

      <View style={styles.footer}>
        <View style={styles.footerGroup}>
          {openScreen ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                close();
                openScreen({ screenId: "previews" });
              }}
              style={styles.smallActionBtn}
            >
              <Icon name="Layers" size={13} color={theme.colors.foreground} />
              <Text style={styles.smallActionText}>{t("popover.allPreviews")}</Text>
            </Pressable>
          ) : null}
          {snapshot?.hubUrl ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => void openUrl(snapshot.hubUrl!)}
              style={styles.smallActionBtn}
            >
              <Icon name="Globe" size={13} color={theme.colors.foreground} />
              <Text style={styles.smallActionText}>{t("popover.openHub")}</Text>
            </Pressable>
          ) : null}
        </View>

        {openSettings ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("popover.settings")}
            onPress={() => {
              close();
              openSettings();
            }}
            style={styles.smallActionBtn}
          >
            <Icon name="Settings" size={14} color={theme.colors.foreground} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

export type NavigationWithBrowser = PluginHostNavigationActions & {
  openBrowser?: (input: { url: string; workspaceId: string; serverId?: string }) => void;
};
