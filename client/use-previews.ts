import { useRpc, useSettings } from "@getpaseo/plugin/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import {
  devPreviewsSettings,
  listPreviewsRpc,
  normalizeDirPath,
  serviceActionRpc,
  stackActionRpc,
  type DevPreviewsSettingsValues,
  type PreviewItem,
  type PreviewsSnapshot,
} from "../shared/contracts";

export const PREVIEWS_QUERY_KEY = ["dev-previews", "snapshot"] as const;

const DEFAULT_SETTINGS: DevPreviewsSettingsValues = devPreviewsSettings.schema.parse({});

// Lightweight client-side bridge so imperative registrations (like HeaderButton visibility)
// react immediately when host settings load or change, without extra RPCs.
type SettingsListener = (values: DevPreviewsSettingsValues) => void;
const settingsListeners = new Set<SettingsListener>();
let latestSettings: DevPreviewsSettingsValues = DEFAULT_SETTINGS;

export function getLatestClientSettings(): DevPreviewsSettingsValues {
  return latestSettings;
}

export function subscribeClientSettings(listener: SettingsListener): () => void {
  settingsListeners.add(listener);
  return () => {
    settingsListeners.delete(listener);
  };
}

function publishClientSettings(values: DevPreviewsSettingsValues): void {
  latestSettings = values;
  for (const listener of settingsListeners) {
    try {
      listener(values);
    } catch {
      // Ignore individual listener errors
    }
  }
}

export function useDevPreviewsSettings(): {
  values: DevPreviewsSettingsValues;
  raw: ReturnType<typeof useSettings<typeof devPreviewsSettings.schema>>;
} {
  const raw = useSettings(devPreviewsSettings);
  const values = raw.status === "ready" ? raw.values : DEFAULT_SETTINGS;

  useEffect(() => {
    if (raw.status === "ready") {
      publishClientSettings(raw.values);
    }
  }, [raw]);

  return { values, raw };
}

/**
 * Single shared TanStack Query across every badge, pill, popover, sidebar row, and screen.
 * Prevents N+1 RPC calls when rendering many workspaces in the sidebar.
 */
export function usePreviewsSnapshot() {
  const { values } = useDevPreviewsSettings();
  const fetchPreviews = useRpc(listPreviewsRpc);
  const intervalMs = Math.max(5, Number(values.refreshIntervalSeconds) || 10) * 1000;

  const query = useQuery<PreviewsSnapshot>({
    queryKey: PREVIEWS_QUERY_KEY,
    queryFn: () => fetchPreviews({}),
    refetchInterval: intervalMs,
    staleTime: Math.min(3000, intervalMs / 2),
  });

  const byPath = useMemo(() => {
    const map = new Map<string, PreviewItem>();
    for (const item of query.data?.previews ?? []) {
      map.set(normalizeDirPath(item.path), item);
    }
    return map;
  }, [query.data]);

  const controllableSet = useMemo(() => {
    const set = new Set<string>();
    for (const p of query.data?.controllablePaths ?? []) {
      set.add(normalizeDirPath(p));
    }
    return set;
  }, [query.data]);

  const activeCount = useMemo(
    () => (query.data?.previews ?? []).filter((p) => p.status !== "stopped").length,
    [query.data],
  );

  return {
    query,
    snapshot: query.data ?? null,
    byPath,
    controllableSet,
    activeCount,
    settings: values,
  };
}

export function usePreviewMutations() {
  const queryClient = useQueryClient();
  const fetchPreviews = useRpc(listPreviewsRpc);
  const callStackAction = useRpc(stackActionRpc);
  const callServiceAction = useRpc(serviceActionRpc);

  const refresh = useMutation({
    mutationFn: () => fetchPreviews({ forceFresh: true }),
    onSuccess: (data) => {
      queryClient.setQueryData(PREVIEWS_QUERY_KEY, data);
    },
  });

  const stackAction = useMutation({
    mutationFn: (input: { workspaceId?: string; path: string; action: "start" | "stop" }) =>
      callStackAction(input),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: PREVIEWS_QUERY_KEY });
    },
  });

  const serviceAction = useMutation({
    mutationFn: (input: {
      path: string;
      serviceName: string;
      action: "restart" | "start" | "stop";
    }) => callServiceAction(input),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: PREVIEWS_QUERY_KEY });
    },
  });

  return { refresh, stackAction, serviceAction };
}
