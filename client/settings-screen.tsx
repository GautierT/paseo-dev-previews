import {
  type PluginSurfaceProps,
  useRpc,
  useTranslation,
} from "@getpaseo/plugin/client";
import {
  SettingsAction,
  SettingsCard,
  SettingsInput,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
} from "@getpaseo/plugin/client/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Text, View } from "react-native";
import {
  type BadgeFormat,
  type RefreshIntervalSetting,
  testRouterRpc,
} from "../shared/contracts";
import { messages } from "./translations";
import { PREVIEWS_QUERY_KEY, useDevPreviewsSettings } from "./use-previews";

type FeedbackSection = "source" | "surfaces" | "controls";
type SectionFeedback = { section: FeedbackSection; tone: "good" | "bad"; text: string } | null;

export function DevPreviewsSettingsScreen({ theme, layout }: PluginSurfaceProps) {
  const { t } = useTranslation(messages);
  const queryClient = useQueryClient();
  const { raw: settings } = useDevPreviewsSettings();
  const callTestRouter = useRpc(testRouterRpc);

  const [routerDraft, setRouterDraft] = useState<string | null>(null);
  const [hubDraft, setHubDraft] = useState<string | null>(null);
  const [stackPathDraft, setStackPathDraft] = useState<string | null>(null);
  const [startScriptDraft, setStartScriptDraft] = useState<string | null>(null);
  const [stopScriptDraft, setStopScriptDraft] = useState<string | null>(null);
  const [startCmdDraft, setStartCmdDraft] = useState<string | null>(null);
  const [stopCmdDraft, setStopCmdDraft] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<SectionFeedback>(null);

  useEffect(() => {
    if (settings.status !== "ready") return;
    setRouterDraft((prev) => (prev === null ? settings.values.routerUrl : prev));
    setHubDraft((prev) => (prev === null ? settings.values.hubUrlOverride : prev));
    setStackPathDraft((prev) => (prev === null ? settings.values.stackFileRelativePath : prev));
    setStartScriptDraft((prev) => (prev === null ? settings.values.startScriptName : prev));
    setStopScriptDraft((prev) => (prev === null ? settings.values.stopScriptName : prev));
    setStartCmdDraft((prev) => (prev === null ? settings.values.startFallbackCommand : prev));
    setStopCmdDraft((prev) => (prev === null ? settings.values.stopFallbackCommand : prev));
    setNoteDraft((prev) => (prev === null ? settings.values.quickNote : prev));
  }, [settings]);

  const testRouterMutation = useMutation({
    mutationFn: (routerUrl: string) => callTestRouter({ routerUrl }),
    onSuccess: (res) => {
      setFeedback({
        section: "source",
        tone: res.ok ? "good" : "bad",
        text: res.ok
          ? t("settings.testRouterOk", { message: res.message })
          : t("settings.testRouterFail", { message: res.message }),
      });
    },
    onError: (err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      setFeedback({
        section: "source",
        tone: "bad",
        text: t("settings.testRouterFail", { message }),
      });
    },
  });

  const styles = useMemo(
    () => ({
      container: {
        gap: layout.compact ? 16 : 20,
      },
      muted: {
        color: theme.colors.foregroundMuted,
        fontSize: theme.fontSize?.sm ?? 12,
      },
      feedbackBox: {
        padding: 10,
        borderRadius: 8,
        borderWidth: 1,
        marginTop: 8,
      },
    }),
    [theme, layout.compact],
  );

  const renderFeedback = (section: FeedbackSection) => {
    if (!feedback || feedback.section !== section) return null;
    const color =
      feedback.tone === "good" ? theme.colors.statusSuccess : theme.colors.statusDanger;
    return (
      <View
        style={[
          styles.feedbackBox,
          { borderColor: color, backgroundColor: theme.colors.surface1 },
        ]}
      >
        <Text style={{ color, fontSize: theme.fontSize?.sm ?? 13 }}>{feedback.text}</Text>
      </View>
    );
  };

  if (settings.status === "loading") {
    return (
      <View style={styles.container}>
        <Text style={styles.muted}>{t("settings.loading")}</Text>
      </View>
    );
  }

  if (settings.status !== "ready") {
    return (
      <View style={styles.container}>
        <SettingsSection title={t("settings.invalidSection")}>
          <SettingsCard>
            <SettingsRow
              label={t("settings.invalidLabel")}
              error={settings.error}
              hint={t("settings.invalidHint")}
            />
            <SettingsAction
              label={t("settings.resetLabel")}
              actionLabel={t("settings.resetBtn")}
              onPress={() => void settings.reset()}
            />
          </SettingsCard>
        </SettingsSection>
      </View>
    );
  }

  const values = settings.values;

  const saveField = async (
    section: FeedbackSection,
    patch: Partial<typeof values>,
    successMsg?: string,
  ): Promise<boolean> => {
    const ok = await settings.save({ ...values, ...patch }, settings.revision);
    if (ok) {
      if (successMsg) setFeedback({ section, tone: "good", text: successMsg });
      await queryClient.invalidateQueries({ queryKey: PREVIEWS_QUERY_KEY });
    } else if (settings.saveError) {
      setFeedback({ section, tone: "bad", text: settings.saveError });
    }
    return ok;
  };

  const effectiveRouterUrl = (routerDraft ?? values.routerUrl).trim();
  const routerDirty = routerDraft !== null && routerDraft.trim() !== values.routerUrl;
  const hubDirty = hubDraft !== null && hubDraft.trim() !== values.hubUrlOverride;
  const stackPathDirty =
    stackPathDraft !== null && stackPathDraft.trim() !== values.stackFileRelativePath;
  const commandsDirty =
    (startScriptDraft !== null && startScriptDraft.trim() !== values.startScriptName) ||
    (stopScriptDraft !== null && stopScriptDraft.trim() !== values.stopScriptName) ||
    (startCmdDraft !== null && startCmdDraft.trim() !== values.startFallbackCommand) ||
    (stopCmdDraft !== null && stopCmdDraft.trim() !== values.stopFallbackCommand);
  const noteDirty = noteDraft !== null && noteDraft.trim() !== values.quickNote;

  return (
    <View style={styles.container}>
      <SettingsSection title={t("settings.sourceSection")}>
        <SettingsCard>
          <SettingsInput
            label={t("settings.routerUrlLabel")}
            hint={t("settings.routerUrlHint")}
            initialValue={values.routerUrl}
            placeholder={t("settings.routerUrlPlaceholder")}
            disabled={settings.saving}
            onChangeText={setRouterDraft}
          />
          {routerDirty ? (
            <SettingsAction
              label={t("settings.routerUrlSaveLabel")}
              actionLabel={settings.saving ? t("common.saving") : t("common.save")}
              disabled={settings.saving}
              onPress={() =>
                void saveField(
                  "source",
                  { routerUrl: effectiveRouterUrl },
                  t("settings.routerUrlSaved"),
                )
              }
            />
          ) : null}
          <SettingsAction
            label={t("settings.testRouterLabel")}
            hint={t("settings.testRouterHint")}
            actionLabel={
              testRouterMutation.isPending
                ? t("settings.testingRouterBtn")
                : t("settings.testRouterBtn")
            }
            disabled={testRouterMutation.isPending || effectiveRouterUrl.length === 0}
            onPress={() => testRouterMutation.mutate(effectiveRouterUrl)}
          />
          <SettingsInput
            label={t("settings.hubUrlLabel")}
            hint={t("settings.hubUrlHint")}
            initialValue={values.hubUrlOverride}
            placeholder={t("settings.hubUrlPlaceholder")}
            disabled={settings.saving}
            onChangeText={setHubDraft}
          />
          {hubDirty ? (
            <SettingsAction
              label={t("settings.hubUrlSaveLabel")}
              actionLabel={settings.saving ? t("common.saving") : t("common.save")}
              disabled={settings.saving}
              onPress={() =>
                void saveField(
                  "source",
                  { hubUrlOverride: (hubDraft ?? "").trim() },
                  t("settings.hubUrlSaved"),
                )
              }
            />
          ) : null}
          <SettingsSwitch
            label={t("settings.localFallbackLabel")}
            hint={t("settings.localFallbackHint")}
            value={values.localFallbackEnabled}
            disabled={settings.saving}
            onValueChange={(localFallbackEnabled) =>
              void saveField("source", { localFallbackEnabled }, t("settings.surfaceSaved"))
            }
          />
          <SettingsInput
            label={t("settings.stackPathLabel")}
            hint={t("settings.stackPathHint")}
            initialValue={values.stackFileRelativePath}
            placeholder=".dev/stack.json"
            disabled={settings.saving}
            onChangeText={setStackPathDraft}
          />
          {stackPathDirty ? (
            <SettingsAction
              label={t("settings.stackPathSaveLabel")}
              actionLabel={settings.saving ? t("common.saving") : t("common.save")}
              disabled={settings.saving}
              onPress={() =>
                void saveField(
                  "source",
                  { stackFileRelativePath: (stackPathDraft ?? ".dev/stack.json").trim() || ".dev/stack.json" },
                  t("settings.stackPathSaved"),
                )
              }
            />
          ) : null}
          <SettingsSelect<RefreshIntervalSetting>
            label={t("settings.refreshLabel")}
            hint={t("settings.refreshHint")}
            value={values.refreshIntervalSeconds}
            options={[
              { value: "5", label: "5s" },
              { value: "10", label: "10s" },
              { value: "15", label: "15s" },
              { value: "30", label: "30s" },
              { value: "60", label: "60s" },
            ]}
            disabled={settings.saving}
            onValueChange={(refreshIntervalSeconds) =>
              void saveField(
                "source",
                { refreshIntervalSeconds },
                t("settings.refreshSaved", { seconds: refreshIntervalSeconds }),
              )
            }
          />
        </SettingsCard>
        {renderFeedback("source")}
      </SettingsSection>

      <SettingsSection title={t("settings.surfacesSection")}>
        <SettingsCard>
          <SettingsSwitch
            label={t("settings.pillSwitchLabel")}
            hint={t("settings.pillSwitchHint")}
            value={values.showComposerPill}
            disabled={settings.saving}
            onValueChange={(showComposerPill) =>
              void saveField("surfaces", { showComposerPill }, t("settings.surfaceSaved"))
            }
          />
          <SettingsSwitch
            label={t("settings.pillStoppedLabel")}
            hint={t("settings.pillStoppedHint")}
            value={values.composerPillShowWhenStopped}
            disabled={settings.saving || !values.showComposerPill}
            onValueChange={(composerPillShowWhenStopped) =>
              void saveField(
                "surfaces",
                { composerPillShowWhenStopped },
                t("settings.surfaceSaved"),
              )
            }
          />
          <SettingsSwitch
            label={t("settings.badgeSwitchLabel")}
            hint={t("settings.badgeSwitchHint")}
            value={values.showWorkspaceBadge}
            disabled={settings.saving}
            onValueChange={(showWorkspaceBadge) =>
              void saveField("surfaces", { showWorkspaceBadge }, t("settings.surfaceSaved"))
            }
          />
          <SettingsSelect<BadgeFormat>
            label={t("settings.badgeFormatLabel")}
            hint={t("settings.badgeFormatHint")}
            value={values.badgeFormat}
            options={[
              { value: "status", label: t("settings.badgeFormatStatus") },
              { value: "slug", label: t("settings.badgeFormatSlug") },
              { value: "services", label: t("settings.badgeFormatServices") },
              { value: "memory", label: t("settings.badgeFormatMemory") },
            ]}
            disabled={settings.saving || !values.showWorkspaceBadge}
            onValueChange={(badgeFormat) =>
              void saveField("surfaces", { badgeFormat }, t("settings.surfaceSaved"))
            }
          />
          <SettingsSwitch
            label={t("settings.stoppedBadgesLabel")}
            hint={t("settings.stoppedBadgesHint")}
            value={values.showStoppedBadges}
            disabled={settings.saving || !values.showWorkspaceBadge}
            onValueChange={(showStoppedBadges) =>
              void saveField("surfaces", { showStoppedBadges }, t("settings.surfaceSaved"))
            }
          />
          <SettingsSwitch
            label={t("settings.headerSwitchLabel")}
            hint={t("settings.headerSwitchHint")}
            value={values.showHeaderButton}
            disabled={settings.saving}
            onValueChange={(showHeaderButton) =>
              void saveField("surfaces", { showHeaderButton }, t("settings.surfaceSaved"))
            }
          />
          <SettingsSwitch
            label={t("settings.sidebarFooterLabel")}
            hint={t("settings.sidebarFooterHint")}
            value={values.showSidebarFooter}
            disabled={settings.saving}
            onValueChange={(showSidebarFooter) =>
              void saveField("surfaces", { showSidebarFooter }, t("settings.surfaceSaved"))
            }
          />
          <SettingsSwitch
            label={t("settings.showMemoryLabel")}
            hint={t("settings.showMemoryHint")}
            value={values.showMemoryUsage}
            disabled={settings.saving}
            onValueChange={(showMemoryUsage) =>
              void saveField("surfaces", { showMemoryUsage }, t("settings.surfaceSaved"))
            }
          />
        </SettingsCard>
        {renderFeedback("surfaces")}
      </SettingsSection>

      <SettingsSection title={t("settings.controlsSection")}>
        <SettingsCard>
          <SettingsSwitch
            label={t("settings.enableControlsLabel")}
            hint={t("settings.enableControlsHint")}
            value={values.enableStackControls}
            disabled={settings.saving}
            onValueChange={(enableStackControls) =>
              void saveField("controls", { enableStackControls }, t("settings.surfaceSaved"))
            }
          />
          <SettingsSwitch
            label={t("settings.optionalServicesLabel")}
            hint={t("settings.optionalServicesHint")}
            value={values.showOptionalServices}
            disabled={settings.saving}
            onValueChange={(showOptionalServices) =>
              void saveField("controls", { showOptionalServices }, t("settings.surfaceSaved"))
            }
          />
          <SettingsSwitch
            label={t("settings.inAppBrowserLabel")}
            hint={t("settings.inAppBrowserHint")}
            value={values.preferInAppBrowser}
            disabled={settings.saving}
            onValueChange={(preferInAppBrowser) =>
              void saveField("controls", { preferInAppBrowser }, t("settings.surfaceSaved"))
            }
          />
          <SettingsInput
            label={t("settings.startScriptLabel")}
            hint={t("settings.startScriptHint")}
            initialValue={values.startScriptName}
            placeholder="dev:up"
            disabled={settings.saving}
            onChangeText={setStartScriptDraft}
          />
          <SettingsInput
            label={t("settings.stopScriptLabel")}
            hint={t("settings.stopScriptHint")}
            initialValue={values.stopScriptName}
            placeholder="dev:down"
            disabled={settings.saving}
            onChangeText={setStopScriptDraft}
          />
          <SettingsInput
            label={t("settings.startCmdLabel")}
            hint={t("settings.startCmdHint")}
            initialValue={values.startFallbackCommand}
            placeholder="bun run dev:up"
            disabled={settings.saving}
            onChangeText={setStartCmdDraft}
          />
          <SettingsInput
            label={t("settings.stopCmdLabel")}
            hint={t("settings.stopCmdHint")}
            initialValue={values.stopFallbackCommand}
            placeholder="bun run dev:down"
            disabled={settings.saving}
            onChangeText={setStopCmdDraft}
          />
          {commandsDirty ? (
            <SettingsAction
              label={t("settings.saveCommandsLabel")}
              actionLabel={settings.saving ? t("common.saving") : t("common.save")}
              disabled={settings.saving}
              onPress={() =>
                void saveField(
                  "controls",
                  {
                    startScriptName: (startScriptDraft ?? values.startScriptName).trim(),
                    stopScriptName: (stopScriptDraft ?? values.stopScriptName).trim(),
                    startFallbackCommand: (startCmdDraft ?? values.startFallbackCommand).trim(),
                    stopFallbackCommand: (stopCmdDraft ?? values.stopFallbackCommand).trim(),
                  },
                  t("settings.commandsSaved"),
                )
              }
            />
          ) : null}
          <SettingsInput
            label={t("settings.quickNoteLabel")}
            hint={t("settings.quickNoteHint")}
            initialValue={values.quickNote}
            placeholder={t("settings.quickNotePlaceholder")}
            disabled={settings.saving}
            onChangeText={setNoteDraft}
          />
          {noteDirty ? (
            <SettingsAction
              label={t("settings.saveNoteLabel")}
              actionLabel={settings.saving ? t("common.saving") : t("common.save")}
              disabled={settings.saving}
              onPress={() =>
                void saveField(
                  "controls",
                  { quickNote: (noteDraft ?? "").trim() },
                  t("settings.noteSaved"),
                )
              }
            />
          ) : null}
        </SettingsCard>
        {renderFeedback("controls")}
      </SettingsSection>
    </View>
  );
}
