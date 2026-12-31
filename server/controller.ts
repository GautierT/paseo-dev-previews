import { type PluginServerContext, spawnProcess } from "@getpaseo/plugin/server";
import {
  normalizeDirPath,
  stripAnsi,
  type DevPreviewsSettingsValues,
} from "../shared/contracts";
import type { PreviewDiscoveryService } from "./discovery";

type PaseoServerApi = PluginServerContext["paseo"];

const SAFE_SERVICE_NAME_RE = /^[a-zA-Z0-9._-]+$/;

export interface ControllerDeps {
  fetchImpl?: typeof fetch;
  spawnCommand?: (command: string, cwd: string) => void;
}

function defaultSpawnDetached(commandLine: string, cwd: string): void {
  const parts = commandLine.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    throw new Error("Empty fallback command configured.");
  }
  const [cmd, ...args] = parts;
  const child = spawnProcess(cmd, args, {
    cwd,
    detached: true,
    stdio: "ignore",
  });
  child.unref();
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit | undefined,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function runStackAction(input: {
  paseo: PaseoServerApi;
  discovery: PreviewDiscoveryService;
  settings: DevPreviewsSettingsValues;
  workspaceId?: string;
  targetPath: string;
  action: "start" | "stop";
  deps?: ControllerDeps;
}): Promise<{ ok: boolean; method: "workspace_script" | "command"; message: string }> {
  const { paseo, discovery, settings, workspaceId, action } = input;
  const spawnCmd = input.deps?.spawnCommand ?? defaultSpawnDetached;

  if (!settings.enableStackControls) {
    throw new Error("Stack controls are disabled in Dev Previews settings.");
  }

  const normalizedTarget = normalizeDirPath(input.targetPath);
  const snapshot = await discovery.getSnapshot(paseo, settings, false);

  // Verify the path belongs to a known Paseo workspace or discovered preview
  const knownPaths = new Set<string>([
    ...snapshot.controllablePaths.map(normalizeDirPath),
    ...snapshot.previews.map((p) => normalizeDirPath(p.path)),
  ]);
  if (!knownPaths.has(normalizedTarget)) {
    throw new Error("Target path is not a recognized Paseo workspace or preview stack.");
  }

  const scriptName =
    action === "start" ? settings.startScriptName.trim() : settings.stopScriptName.trim();
  const fallbackCmd =
    action === "start"
      ? settings.startFallbackCommand.trim()
      : settings.stopFallbackCommand.trim();

  // Prefer Paseo workspace script (runs visibly in the workspace's Scripts tab)
  let resolvedWorkspaceId = workspaceId;
  if (!resolvedWorkspaceId) {
    try {
      const listed = await paseo.workspaces.list();
      const match = (listed.entries ?? []).find((ws) => {
        const dir = ws.workspaceDirectory ?? ws.projectRootPath ?? "";
        return normalizeDirPath(dir) === normalizedTarget;
      });
      resolvedWorkspaceId = match?.id;
    } catch {
      resolvedWorkspaceId = undefined;
    }
  }

  if (resolvedWorkspaceId && scriptName) {
    try {
      const scriptsHandle = paseo.workspaces.ref(resolvedWorkspaceId).scripts;
      const scripts = await scriptsHandle.list();
      const hasScript = scripts.some((s) => s.scriptName === scriptName);
      if (hasScript) {
        await scriptsHandle.start(scriptName);
        discovery.invalidate();
        return {
          ok: true,
          method: "workspace_script",
          message: `Started workspace script "${scriptName}".`,
        };
      }
    } catch {
      // Fall through to configured fallback command
    }
  }

  if (!fallbackCmd) {
    throw new Error(
      `No "${scriptName}" workspace script found and no fallback command is configured.`,
    );
  }

  spawnCmd(fallbackCmd, normalizedTarget);
  discovery.invalidate();
  return {
    ok: true,
    method: "command",
    message: `Launched "${fallbackCmd}".`,
  };
}

export async function runServiceAction(input: {
  paseo: PaseoServerApi;
  discovery: PreviewDiscoveryService;
  settings: DevPreviewsSettingsValues;
  targetPath: string;
  serviceName: string;
  action: "restart" | "start" | "stop";
  deps?: ControllerDeps;
}): Promise<{ ok: boolean; message: string }> {
  const { paseo, discovery, settings, serviceName, action } = input;
  const fetchImpl = input.deps?.fetchImpl ?? fetch;

  if (!settings.enableStackControls) {
    throw new Error("Stack controls are disabled in Dev Previews settings.");
  }
  if (!SAFE_SERVICE_NAME_RE.test(serviceName)) {
    throw new Error("Invalid service name.");
  }

  const normalizedTarget = normalizeDirPath(input.targetPath);
  const snapshot = await discovery.getSnapshot(paseo, settings, false);
  const preview = snapshot.previews.find(
    (p) => normalizeDirPath(p.path) === normalizedTarget,
  );
  if (!preview || !preview.processComposePort) {
    throw new Error("No active process-compose supervisor found for this workspace.");
  }

  const port = preview.processComposePort;
  const encoded = encodeURIComponent(serviceName);
  const method = action === "stop" ? "PATCH" : "POST";
  const url = `http://127.0.0.1:${port}/process/${action}/${encoded}`;

  const res = await fetchWithTimeout(fetchImpl, url, { method }, 8000);
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Supervisor returned HTTP ${res.status}${body ? `: ${body.slice(0, 120)}` : ""}`);
  }

  discovery.invalidate();
  return {
    ok: true,
    message: `Service "${serviceName}" ${action} requested.`,
  };
}

export async function fetchServiceLogs(input: {
  paseo: PaseoServerApi;
  discovery: PreviewDiscoveryService;
  settings: DevPreviewsSettingsValues;
  targetPath: string;
  serviceName: string;
  lines?: number;
  deps?: ControllerDeps;
}): Promise<{ ok: boolean; lines: string[]; message: string | null }> {
  const { paseo, discovery, settings, serviceName } = input;
  const fetchImpl = input.deps?.fetchImpl ?? fetch;

  if (!SAFE_SERVICE_NAME_RE.test(serviceName)) {
    return { ok: false, lines: [], message: "Invalid service name." };
  }

  const normalizedTarget = normalizeDirPath(input.targetPath);
  const snapshot = await discovery.getSnapshot(paseo, settings, false);
  const preview = snapshot.previews.find(
    (p) => normalizeDirPath(p.path) === normalizedTarget,
  );
  if (!preview || !preview.processComposePort) {
    return {
      ok: false,
      lines: [],
      message: "No active process-compose supervisor found for this workspace.",
    };
  }

  const limit = Math.min(200, Math.max(1, input.lines ?? 50));
  const encoded = encodeURIComponent(serviceName);
  const url = `http://127.0.0.1:${preview.processComposePort}/process/logs/${encoded}/0/${limit}`;

  try {
    const res = await fetchWithTimeout(fetchImpl, url, undefined, 3000);
    if (!res.ok) {
      return { ok: false, lines: [], message: `Supervisor returned HTTP ${res.status}` };
    }
    const body = (await res.json()) as { logs?: unknown };
    const rawLines = Array.isArray(body?.logs) ? body.logs : [];
    const lines = rawLines.map((line) => stripAnsi(String(line)));
    return { ok: true, lines, message: null };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, lines: [], message: msg };
  }
}
