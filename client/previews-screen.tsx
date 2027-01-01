import {
  openExternalUrl,
  type PluginScreenProps,
  useRpc,
  useTranslation,
} from "@getpaseo/plugin/client";
import { copyText, Icon, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  formatBytesShort,
  formatDurationShort,
  serviceLogsRpc,
  type PreviewItem,
  type PreviewStatus,
} from "../shared/contracts";
import { messages } from "./translations";
import { usePreviewMutations, usePreviewsSnapshot } from "./use-previews";

export interface PreviewsOverviewScreenProps extends PluginScreenProps {
  openSettings: () => void;
}

function statusColor(
  status: PreviewStatus,
  colors: PluginScreenProps["theme"]["colors"],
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

export function PreviewsOverviewScreen({
  theme,
  layout,
  host,
  navigation,
  openSettings,
}: PreviewsOverviewScreenProps) {
  const { t } = useTranslation(messages);
  const toast = useToast();
  const { snapshot, query, settings } = usePreviewsSnapshot();
  const { refresh, stackAction, serviceAction } = usePreviewMutations();
  const fetchLogs = useRpc(serviceLogsRpc);

  const [filter, setFilter] = useState<"active" | "all">("active");
  const [expandedPaths, setExpandedPaths] = useState<Record<string, boolean>>({});
  const [activeLogs, setActiveLogs] = useState<{
    path: string;
    serviceName: string;
    lines: string[];
    error: string | null;
  } | null>(null);

  const logsMutation = useMutation({
    mutationFn: (input: { path: string; serviceName: string }) =>
      fetchLogs({ path: input.path, serviceName: input.serviceName, lines: 50 }),
    onSuccess: (res, vars) => {
      setActiveLogs({
        path: vars.path,
        serviceName: vars.serviceName,
        lines: res.ok ? res.lines : [],
        error: res.ok ? null : (res.message ?? "Failed to load logs"),
      });
    },
    onError: (err: unknown, vars) => {
      setActiveLogs({
        path: vars.path,
        serviceName: vars.serviceName,
        lines: [],
        error: err instanceof Error ? err.message : String(err),
      });
    },
  });

  const previews = snapshot?.previews ?? [];
  const activePreviews = useMemo(
    () => previews.filter((p) => p.status !== "stopped"),
    [previews],
  );
  const totalRamBytes = useMemo(
    () => activePreviews.reduce((sum, p) => sum + (p.summary.totalMemBytes || 0), 0),
    [activePreviews],
  );
  const displayed = filter === "active" ? activePreviews : previews;

  const canOpenInApp = typeof navigation?.openBrowser === "function";

  const openUrl = async (url: string, workspaceId?: string, forceInApp?: boolean) => {
    const useInApp = forceInApp ?? (settings.preferInAppBrowser && canOpenInApp);
    if (useInApp && workspaceId && navigation?.openBrowser) {
      navigation.openBrowser({ url, workspaceId, serverId: host.id });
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

  const sourceLabel = (source: PreviewItem["source"]): string => {
    if (source === "router") return t("screen.sourceRouter");
    if (source === "merged") return t("screen.sourceMerged");
    return t("screen.sourceLocal");
  };

  const statusLabel = (s: PreviewStatus): string => {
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
        backgroundColor: theme.colors.surface0,
      },
      content: {
        padding: layout.compact ? 14 : 24,
        gap: 16,
        maxWidth: 920,
        width: "100%" as const,
        alignSelf: "center" as const,
      },
      topBar: {
        flexDirection: layout.compact ? ("column" as const) : ("row" as const),
        alignItems: layout.compact ? ("stretch" as const) : ("center" as const),
        justifyContent: "space-between" as const,
        gap: 12,
      },
      heading: {
        color: theme.colors.foreground,
        fontSize: theme.fontSize?.xl ?? 22,
        fontWeight: "700" as const,
      },
      subtitle: {
        color: theme.colors.foregroundMuted,
        fontSize: theme.fontSize?.sm ?? 13,
      },
      actionsRow: {
        flexDirection: "row" as const,
        flexWrap: "wrap" as const,
        alignItems: "center" as const,
        gap: 8,
      },
      filterRow: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 8,
      },
      chip: {
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
      },
      chipActive: {
        backgroundColor: theme.colors.accent,
        borderColor: theme.colors.accent,
      },
      chipText: {
        color: theme.colors.foreground,
        fontSize: theme.fontSize?.sm ?? 13,
        fontWeight: "600" as const,
      },
      chipTextActive: {
        color: theme.colors.accentForeground,
      },
      btn: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 6,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
      },
      btnPrimary: {
        backgroundColor: theme.colors.accent,
        borderColor: theme.colors.accent,
      },
      btnDanger: {
        borderColor: theme.colors.statusDanger,
      },
      btnText: {
        color: theme.colors.foreground,
        fontSize: theme.fontSize?.sm ?? 13,
        fontWeight: "600" as const,
      },
      btnPrimaryText: {
        color: theme.colors.accentForeground,
        fontSize: theme.fontSize?.sm ?? 13,
        fontWeight: "600" as const,
      },
      card: {
        padding: layout.compact ? 14 : 16,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
        gap: 12,
      },
      cardHeader: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        justifyContent: "space-between" as const,
        gap: 10,
      },
      slug: {
        color: theme.colors.foreground,
        fontSize: theme.fontSize?.lg ?? 16,
        fontWeight: "700" as const,
      },
      meta: {
        color: theme.colors.foregroundMuted,
        fontSize: theme.fontSize?.sm ?? 12,
      },
      badge: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 6,
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface0,
      },
      dot: {
        width: 8,
        height: 8,
        borderRadius: 4,
      },
      linksWrap: {
        flexDirection: "row" as const,
        flexWrap: "wrap" as const,
        gap: 8,
      },
      linkChip: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 6,
        paddingHorizontal: 10,
        paddingVertical: 8,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface0,
      },
      linkChipPrimary: {
        borderColor: theme.colors.accent,
      },
      convChip: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 6,
        paddingHorizontal: 10,
        paddingVertical: 7,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface0,
        maxWidth: "100%" as const,
      },
      convLabel: {
        color: theme.colors.foreground,
        fontSize: theme.fontSize?.sm ?? 13,
        fontWeight: "500" as const,
        flexShrink: 1,
      },
      serviceRow: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        justifyContent: "space-between" as const,
        paddingHorizontal: 10,
        paddingVertical: 7,
        borderRadius: 8,
        backgroundColor: theme.colors.surface0,
        borderWidth: 1,
        borderColor: theme.colors.border,
      },
      logsBox: {
        padding: 10,
        borderRadius: 8,
        backgroundColor: theme.colors.surface0,
        borderWidth: 1,
        borderColor: theme.colors.border,
        gap: 6,
      },
      logsText: {
        color: theme.colors.foreground,
        fontSize: Math.max(11, (theme.fontSize?.code ?? 12) - 1),
        fontFamily: "monospace",
      },
      emptyCard: {
        padding: 20,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
        gap: 10,
      },
      warnBox: {
        padding: 12,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: theme.colors.statusWarning,
        backgroundColor: theme.colors.surface1,
      },
      disabled: {
        opacity: 0.5,
      },
    }),
    [theme, layout.compact],
  );

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <View style={styles.topBar}>
        <View style={{ gap: 2 }}>
          <Text style={styles.heading}>{t("plugin.screenTitle")}</Text>
          <Text style={styles.subtitle}>{t("screen.subtitle")}</Text>
        </View>
        <View style={styles.actionsRow}>
          {snapshot?.hubUrl ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => void openUrl(snapshot.hubUrl!)}
              style={[styles.btn, styles.btnPrimary]}
            >
              <Icon name="Globe" size={14} color={theme.colors.accentForeground} />
              <Text style={styles.btnPrimaryText}>{t("screen.openHubBtn")}</Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            disabled={refresh.isPending}
            onPress={() => refresh.mutate()}
            style={[styles.btn, refresh.isPending && styles.disabled]}
          >
            <Icon name="RefreshCw" size={14} color={theme.colors.foreground} />
            <Text style={styles.btnText}>{t("screen.refreshBtn")}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={openSettings}
            style={styles.btn}
          >
            <Icon name="Settings" size={14} color={theme.colors.foreground} />
          </Pressable>
        </View>
      </View>

      <View style={styles.filterRow}>
        <Pressable
          accessibilityRole="button"
          onPress={() => setFilter("active")}
          style={[styles.chip, filter === "active" && styles.chipActive]}
        >
          <Text style={[styles.chipText, filter === "active" && styles.chipTextActive]}>
            {t("screen.filterActive", { count: activePreviews.length })}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => setFilter("all")}
          style={[styles.chip, filter === "all" && styles.chipActive]}
        >
          <Text style={[styles.chipText, filter === "all" && styles.chipTextActive]}>
            {t("screen.filterAll", { count: previews.length })}
          </Text>
        </Pressable>
        {settings.showMemoryUsage && totalRamBytes > 0 ? (
          <View style={styles.chip}>
            <Text style={styles.meta}>
              {t("screen.totalRam", { ram: formatBytesShort(totalRamBytes) })}
            </Text>
          </View>
        ) : null}
      </View>

      {snapshot?.routerConfigured && !snapshot.routerOk && snapshot.routerError ? (
        <View style={styles.warnBox}>
          <Text style={{ color: theme.colors.statusWarning, fontSize: theme.fontSize?.sm ?? 13 }}>
            {t("popover.routerOffline", { error: snapshot.routerError })}
          </Text>
        </View>
      ) : null}

      {query.isLoading && !snapshot ? (
        <View style={styles.emptyCard}>
          <Text style={styles.meta}>{t("screen.loading")}</Text>
        </View>
      ) : displayed.length === 0 ? (
        <View style={styles.emptyCard}>
          <Text style={styles.slug}>
            {filter === "active" ? t("screen.emptyActive") : t("screen.emptyAll")}
          </Text>
          <Text style={styles.meta}>{t("screen.emptyHint")}</Text>
          <View style={styles.actionsRow}>
            <Pressable accessibilityRole="button" onPress={openSettings} style={[styles.btn, styles.btnPrimary]}>
              <Icon name="Settings" size={14} color={theme.colors.accentForeground} />
              <Text style={styles.btnPrimaryText}>{t("screen.openSettingsBtn")}</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        displayed.map((item) => {
          const matchedWsId = item.workspaceId ?? undefined;
          const matchedWsName = item.workspaceName ?? null;
          const color = statusColor(item.status, theme.colors);
          const isExpanded = Boolean(expandedPaths[item.path]);
          const activeServices = item.services.filter((s) => s.status !== "Disabled");
          const optionalServices = settings.showOptionalServices
            ? item.services.filter((s) => s.status === "Disabled")
            : [];

          return (
            <View key={item.path} style={styles.card}>
              <View style={styles.cardHeader}>
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text style={styles.slug} numberOfLines={1}>
                    {matchedWsName ? `${matchedWsName} · ${item.slug}` : item.slug}
                  </Text>
                  <Text style={styles.meta} numberOfLines={1}>
                    {[
                      item.branch,
                      item.portOffset !== null
                        ? t("popover.offsetMeta", { offset: String(item.portOffset) })
                        : null,
                      settings.showMemoryUsage && item.summary.totalMemBytes > 0
                        ? formatBytesShort(item.summary.totalMemBytes)
                        : null,
                      sourceLabel(item.source),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                </View>

                <View style={styles.badge}>
                  <View style={[styles.dot, { backgroundColor: color }]} />
                  <Text style={{ color, fontSize: theme.fontSize?.sm ?? 12, fontWeight: "600" }}>
                    {statusLabel(item.status)}
                  </Text>
                </View>
              </View>

              {item.links.length > 0 ? (
                <View style={styles.linksWrap}>
                  {item.links.map((link) => (
                    <View
                      key={link.id}
                      style={[styles.linkChip, link.primary && styles.linkChipPrimary]}
                    >
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => void openUrl(link.url, matchedWsId)}
                        style={{ flexDirection: "row", alignItems: "center", gap: 6 }}
                      >
                        <View
                          style={[
                            styles.dot,
                            {
                              backgroundColor: link.up
                                ? theme.colors.statusSuccess
                                : theme.colors.foregroundMuted,
                            },
                          ]}
                        />
                        <Text style={styles.btnText}>{link.label}</Text>
                        <Icon name="ExternalLink" size={13} color={theme.colors.foregroundMuted} />
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Copy ${link.label}`}
                        onPress={() => void handleCopy(link.url)}
                        style={{ paddingLeft: 4 }}
                      >
                        <Icon name="Copy" size={13} color={theme.colors.foregroundMuted} />
                      </Pressable>
                    </View>
                  ))}
                </View>
              ) : null}

              {item.agents && item.agents.length > 0 && navigation?.openAgent ? (
                <View style={{ gap: 6 }}>
                  <Text style={styles.meta}>{t("screen.conversationsLabel")}</Text>
                  <View style={styles.linksWrap}>
                    {item.agents.map((agent) => {
                      const agentDot =
                        agent.status === "running"
                          ? theme.colors.statusSuccess
                          : agent.status === "error"
                            ? theme.colors.statusDanger
                            : agent.status === "initializing"
                              ? theme.colors.statusWarning
                              : theme.colors.foregroundMuted;
                      return (
                        <Pressable
                          key={agent.id}
                          accessibilityRole="button"
                          accessibilityLabel={`${t("screen.openConversation")}: ${agent.title}`}
                          onPress={() =>
                            navigation.openAgent({
                              agentId: agent.id,
                              serverId: host.id,
                              ...(navigation.supportsFocusHost ? { focusHost: true } : {}),
                            })
                          }
                          style={styles.convChip}
                        >
                          <View style={[styles.dot, { backgroundColor: agentDot }]} />
                          <Icon name="MessageSquare" size={13} color={theme.colors.foregroundMuted} />
                          <Text style={styles.convLabel} numberOfLines={1}>
                            {agent.title}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}

              <View style={styles.actionsRow}>
                {matchedWsId && navigation?.openWorkspace ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() =>
                      navigation.openWorkspace({
                        workspaceId: matchedWsId,
                        serverId: host.id,
                        ...(navigation.supportsFocusHost ? { focusHost: true } : {}),
                      })
                    }
                    style={styles.btn}
                  >
                    <Icon name="FolderOpen" size={13} color={theme.colors.foreground} />
                    <Text style={styles.btnText}>{t("screen.openWorkspaceBtn")}</Text>
                  </Pressable>
                ) : null}

                {activeServices.length > 0 ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() =>
                      setExpandedPaths((prev) => ({ ...prev, [item.path]: !prev[item.path] }))
                    }
                    style={styles.btn}
                  >
                    <Icon
                      name={isExpanded ? "ChevronDown" : "ChevronRight"}
                      size={14}
                      color={theme.colors.foreground}
                    />
                    <Text style={styles.btnText}>
                      {isExpanded
                        ? t("screen.hideServices")
                        : t("screen.showServices", {
                            running: String(item.summary.runningServices),
                            total: String(item.summary.totalActiveServices),
                          })}
                    </Text>
                  </Pressable>
                ) : null}

                {settings.enableStackControls ? (
                  item.status === "stopped" ? (
                    <Pressable
                      accessibilityRole="button"
                      disabled={stackAction.isPending}
                      onPress={() =>
                        stackAction.mutate(
                          { workspaceId: matchedWsId, path: item.path, action: "start" },
                          {
                            onSuccess: (res) =>
                              toast.show(t("popover.stackStarted", { method: res.method }), {
                                variant: "success",
                              }),
                            onError: (err: unknown) =>
                              toast.error(
                                t("popover.actionFailed", {
                                  error: err instanceof Error ? err.message : String(err),
                                }),
                              ),
                          },
                        )
                      }
                      style={[styles.btn, styles.btnPrimary, stackAction.isPending && styles.disabled]}
                    >
                      <Icon name="Play" size={13} color={theme.colors.accentForeground} />
                      <Text style={styles.btnPrimaryText}>{t("popover.startStack")}</Text>
                    </Pressable>
                  ) : (
                    <Pressable
                      accessibilityRole="button"
                      disabled={stackAction.isPending}
                      onPress={() =>
                        stackAction.mutate(
                          { workspaceId: matchedWsId, path: item.path, action: "stop" },
                          {
                            onSuccess: (res) =>
                              toast.show(t("popover.stackStopped", { method: res.method }), {
                                variant: "success",
                              }),
                            onError: (err: unknown) =>
                              toast.error(
                                t("popover.actionFailed", {
                                  error: err instanceof Error ? err.message : String(err),
                                }),
                              ),
                          },
                        )
                      }
                      style={[styles.btn, styles.btnDanger, stackAction.isPending && styles.disabled]}
                    >
                      <Icon name="Square" size={12} color={theme.colors.statusDanger} />
                      <Text
                        style={{
                          color: theme.colors.statusDanger,
                          fontSize: theme.fontSize?.sm ?? 13,
                          fontWeight: "600",
                        }}
                      >
                        {t("popover.stopStack")}
                      </Text>
                    </Pressable>
                  )
                ) : null}
              </View>

              {isExpanded ? (
                <View style={{ gap: 6 }}>
                  {[...activeServices, ...optionalServices].map((svc) => {
                    const isOptional = svc.status === "Disabled";
                    const failed =
                      svc.status === "Error" ||
                      svc.status === "Completed" ||
                      svc.status === "Skipped";
                    const svcDot = failed
                      ? theme.colors.statusDanger
                      : svc.running && (!svc.hasReadyProbe || svc.ready)
                        ? theme.colors.statusSuccess
                        : svc.running
                          ? theme.colors.statusWarning
                          : theme.colors.foregroundMuted;
                    return (
                      <View key={svc.name} style={styles.serviceRow}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
                          <View style={[styles.dot, { backgroundColor: svcDot }]} />
                          <Text style={styles.btnText}>{svc.name}</Text>
                          <Text style={styles.meta}>
                            {[
                              svc.namespace,
                              svc.ageMs > 0 ? formatDurationShort(svc.ageMs) : null,
                              settings.showMemoryUsage && svc.memBytes > 0
                                ? formatBytesShort(svc.memBytes)
                                : null,
                              svc.restarts > 0 ? `${svc.restarts}×` : null,
                              isOptional ? "optional" : null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </Text>
                        </View>
                        {settings.enableStackControls && item.supervisorUp ? (
                          <View style={{ flexDirection: "row", gap: 6 }}>
                            {!isOptional ? (
                              <Pressable
                                accessibilityRole="button"
                                onPress={() =>
                                  logsMutation.mutate({ path: item.path, serviceName: svc.name })
                                }
                                style={styles.btn}
                              >
                                <Icon name="Terminal" size={13} color={theme.colors.foreground} />
                              </Pressable>
                            ) : null}
                            <Pressable
                              accessibilityRole="button"
                              disabled={serviceAction.isPending}
                              onPress={() =>
                                serviceAction.mutate(
                                  {
                                    path: item.path,
                                    serviceName: svc.name,
                                    action: isOptional ? "start" : "restart",
                                  },
                                  {
                                    onSuccess: () =>
                                      toast.show(
                                        t(
                                          isOptional
                                            ? "popover.serviceStarted"
                                            : "popover.serviceRestarted",
                                          { name: svc.name },
                                        ),
                                        { variant: "success" },
                                      ),
                                    onError: (err: unknown) =>
                                      toast.error(
                                        t("popover.actionFailed", {
                                          error: err instanceof Error ? err.message : String(err),
                                        }),
                                      ),
                                  },
                                )
                              }
                              style={styles.btn}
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
                  })}

                  {activeLogs && activeLogs.path === item.path ? (
                    <View style={styles.logsBox}>
                      <View
                        style={{
                          flexDirection: "row",
                          justifyContent: "space-between",
                          alignItems: "center",
                        }}
                      >
                        <Text style={styles.btnText}>
                          {t("popover.logsTitle", { name: activeLogs.serviceName })}
                        </Text>
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => setActiveLogs(null)}
                        >
                          <Text style={styles.meta}>{t("popover.closeLogs")}</Text>
                        </Pressable>
                      </View>
                      {activeLogs.error ? (
                        <Text style={{ color: theme.colors.statusDanger, fontSize: 12 }}>
                          {activeLogs.error}
                        </Text>
                      ) : activeLogs.lines.length === 0 ? (
                        <Text style={styles.meta}>{t("popover.logsEmpty")}</Text>
                      ) : (
                        <Text style={styles.logsText} selectable>
                          {activeLogs.lines.slice(-35).join("\n")}
                        </Text>
                      )}
                    </View>
                  ) : null}
                </View>
              ) : null}
            </View>
          );
        })
      )}

      {settings.quickNote.trim().length > 0 ? (
        <View style={styles.card}>
          <Text style={styles.meta}>{t("popover.quickNoteTitle")}</Text>
          <Text style={{ color: theme.colors.foreground, fontSize: theme.fontSize?.sm ?? 13 }} selectable>
            {settings.quickNote.trim()}
          </Text>
        </View>
      ) : null}
    </ScrollView>
  );
}
