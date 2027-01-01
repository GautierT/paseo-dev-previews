import { execFile } from "node:child_process";
import { access, chmod, readFile, rename, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { PluginServerContext } from "@getpaseo/plugin/server";

const execFileAsync = promisify(execFile);
import {
  isValidHttpUrl,
  normalizeDirPath,
  type DevPreviewsSettingsValues,
  type PreviewItem,
  type PreviewLink,
  type PreviewLinkedAgent,
  type PreviewService,
  type PreviewsSnapshot,
  type PreviewStatus,
} from "../shared/contracts";

type PaseoServerApi = PluginServerContext["paseo"];

const FAILED_PROCESS_STATUSES = new Set(["Error", "Completed", "Skipped"]);
const DEFAULT_TCP_TIMEOUT_MS = 250;
const DEFAULT_HTTP_TIMEOUT_MS = 2000;
const PROCESS_COMPOSE_TIMEOUT_MS = 400;
const CACHE_TTL_MS = 2000;

export interface ProcessTreeRssMap {
  rssByPid: Map<number, number>;
  childrenByPpid: Map<number, number[]>;
}

export function parsePsTreeOutput(stdout: string): ProcessTreeRssMap {
  const rssByPid = new Map<number, number>();
  const childrenByPpid = new Map<number, number[]>();
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 3) continue;
    const pid = Number(parts[0]);
    const ppid = Number(parts[1]);
    const rssKb = Number(parts[2]);
    if (!Number.isInteger(pid) || !Number.isInteger(ppid) || !Number.isFinite(rssKb)) {
      continue;
    }
    rssByPid.set(pid, Math.max(0, rssKb) * 1024);
    let list = childrenByPpid.get(ppid);
    if (!list) {
      list = [];
      childrenByPpid.set(ppid, list);
    }
    list.push(pid);
  }
  return { rssByPid, childrenByPpid };
}

export function sumProcessTreeRssBytes(
  rootPid: number,
  treeMap: ProcessTreeRssMap | null,
  fallbackBytes: number,
): number {
  if (!treeMap || !Number.isInteger(rootPid) || rootPid <= 0) {
    return fallbackBytes;
  }
  if (!treeMap.rssByPid.has(rootPid)) {
    return fallbackBytes;
  }
  let total = 0;
  const visited = new Set<number>();
  const stack: number[] = [rootPid];
  while (stack.length > 0) {
    const pid = stack.pop()!;
    if (visited.has(pid)) continue;
    visited.add(pid);
    total += treeMap.rssByPid.get(pid) ?? 0;
    const children = treeMap.childrenByPpid.get(pid);
    if (children) {
      for (const child of children) {
        if (!visited.has(child)) stack.push(child);
      }
    }
  }
  return total > 0 ? total : fallbackBytes;
}

async function defaultReadProcessTreeRss(): Promise<ProcessTreeRssMap | null> {
  if (process.platform === "win32") return null;
  try {
    const { stdout } = await execFileAsync("ps", ["-eo", "pid=,ppid=,rss="], {
      timeout: 1000,
      maxBuffer: 4 * 1024 * 1024,
    });
    return parsePsTreeOutput(stdout);
  } catch {
    return null;
  }
}

export interface DiscoveryDeps {
  fetchImpl?: typeof fetch;
  probeTcp?: (url: string, timeoutMs?: number) => Promise<boolean>;
  readTextFile?: (filePath: string) => Promise<string>;
  fileExists?: (filePath: string) => Promise<boolean>;
  readProcessTreeRss?: () => Promise<ProcessTreeRssMap | null>;
  now?: () => number;
}

interface RawRouterPreview {
  id?: unknown;
  slug?: unknown;
  path?: unknown;
  branch?: unknown;
  isPrimary?: unknown;
  portOffset?: unknown;
  startedAt?: unknown;
  processComposePort?: unknown;
  supervisorUp?: unknown;
  status?: unknown;
  primaryUrl?: unknown;
  links?: unknown;
  services?: unknown;
  summary?: unknown;
}

interface RawRouterPayload {
  hubUrl?: unknown;
  previews?: unknown;
}

interface LocalStackFile {
  branch?: unknown;
  portOffset?: unknown;
  processComposePort?: unknown;
  startedAt?: unknown;
  urls?: unknown;
}

interface WorkspaceRecord {
  id: string;
  name: string;
  directory: string;
  branch?: string | null;
}

export function defaultProbeTcp(
  urlStr: string,
  timeoutMs = DEFAULT_TCP_TIMEOUT_MS,
): Promise<boolean> {
  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    return Promise.resolve(false);
  }
  const port = parsed.port
    ? Number(parsed.port)
    : parsed.protocol === "https:"
      ? 443
      : 80;
  if (!Number.isInteger(port) || port <= 0) return Promise.resolve(false);

  const hosts = parsed.hostname === "localhost" ? ["127.0.0.1", "::1"] : [parsed.hostname];

  const probeOne = (host: string): Promise<boolean> =>
    new Promise((resolve) => {
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        resolve(ok);
      };
      const socket = net.connect({ host, port });
      socket.setTimeout(timeoutMs);
      socket.once("connect", () => finish(true));
      socket.once("timeout", () => finish(false));
      socket.once("error", () => finish(false));
    });

  return (async () => {
    for (const host of hosts) {
      if (await probeOne(host)) return true;
    }
    return false;
  })();
}

function defaultReadTextFile(filePath: string): Promise<string> {
  return readFile(filePath, "utf8");
}

async function defaultFileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

export function slugifyLabel(raw: string, fallback: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 45)
    .replace(/-$/g, "");
  return cleaned || fallback;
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

export async function fetchProcessComposeServices(
  port: number | null,
  fetchImpl: typeof fetch = fetch,
  treeMap: ProcessTreeRssMap | null = null,
): Promise<PreviewService[] | null> {
  if (!port || !Number.isInteger(port) || port <= 0 || port > 65535) return null;
  try {
    const res = await fetchWithTimeout(
      fetchImpl,
      `http://127.0.0.1:${port}/processes`,
      undefined,
      PROCESS_COMPOSE_TIMEOUT_MS,
    );
    if (!res.ok) return null;
    const body = (await res.json()) as { data?: unknown };
    if (!body || !Array.isArray(body.data)) return null;
    return body.data.map((raw) => {
      const p = raw as Record<string, unknown>;
      const hasReadyProbe = Boolean(p.has_ready_probe);
      const running = Boolean(p.is_running);
      const rawMem = typeof p.mem === "number" && p.mem > 0 ? p.mem : 0;
      const pid = Number.isInteger(p.pid) ? Number(p.pid) : 0;
      const memBytes = running ? sumProcessTreeRssBytes(pid, treeMap, rawMem) : 0;
      return {
        name: String(p.name ?? ""),
        namespace: String(p.namespace ?? "default"),
        status: String(p.status ?? "Unknown"),
        ready: hasReadyProbe ? p.is_ready === "Ready" : running,
        hasReadyProbe,
        restarts: Number.isFinite(Number(p.restarts)) ? Number(p.restarts) : 0,
        exitCode: Number.isInteger(p.exit_code) ? Number(p.exit_code) : null,
        ageMs: typeof p.age === "number" && p.age > 0 ? Math.round(p.age / 1_000_000) : 0,
        memBytes,
        running,
      };
    });
  } catch {
    return null;
  }
}

export function computeStackStatus(input: {
  services: PreviewService[] | null;
  webUp: boolean;
  apiUp: boolean;
  hasApi: boolean;
}): {
  status: PreviewStatus;
  runningServices: number;
  totalActiveServices: number;
  failedServices: number;
} {
  const serviceList = input.services ?? [];
  const activeServices = serviceList.filter((s) => s.status !== "Disabled");
  const runningServices = activeServices.filter((s) => s.running).length;
  const failedServices = activeServices.filter((s) =>
    FAILED_PROCESS_STATUSES.has(s.status),
  ).length;
  const unreadyServices = activeServices.filter(
    (s) => !s.running || (s.hasReadyProbe && !s.ready),
  ).length;

  let status: PreviewStatus = "stopped";
  if (failedServices > 0) {
    status = "degraded";
  } else if (input.webUp && (!input.hasApi || input.apiUp)) {
    status = input.services && unreadyServices > 0 ? "starting" : "running";
  } else if (runningServices > 0 || input.webUp || input.apiUp) {
    status = "starting";
  }

  return {
    status,
    runningServices,
    totalActiveServices: activeServices.length,
    failedServices,
  };
}

function normalizeRouterLink(raw: unknown): PreviewLink | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const url = typeof obj.url === "string" ? obj.url.trim() : "";
  if (!isValidHttpUrl(url)) return null;
  const id = typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : url;
  const label = typeof obj.label === "string" && obj.label.trim() ? obj.label.trim() : id;
  return {
    id,
    label,
    url,
    localUrl: typeof obj.localUrl === "string" ? obj.localUrl : null,
    up: Boolean(obj.up),
    primary: Boolean(obj.primary),
  };
}

function normalizeRouterService(raw: unknown): PreviewService | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === "string" ? obj.name.trim() : "";
  if (!name) return null;
  return {
    name,
    namespace: typeof obj.namespace === "string" ? obj.namespace : "default",
    status: typeof obj.status === "string" ? obj.status : "Unknown",
    ready: Boolean(obj.ready),
    hasReadyProbe: Boolean(obj.hasReadyProbe),
    restarts: Number.isFinite(Number(obj.restarts)) ? Number(obj.restarts) : 0,
    exitCode: Number.isInteger(obj.exitCode) ? Number(obj.exitCode) : null,
    ageMs: Number.isFinite(Number(obj.ageMs)) ? Number(obj.ageMs) : 0,
    memBytes: Number.isFinite(Number(obj.memBytes)) ? Number(obj.memBytes) : 0,
    running: Boolean(obj.running),
  };
}

function normalizeStatus(raw: unknown): PreviewStatus {
  if (raw === "running" || raw === "starting" || raw === "degraded" || raw === "stopped") {
    return raw;
  }
  return "stopped";
}

function normalizeRouterPreview(raw: RawRouterPreview): PreviewItem | null {
  const dirPath = typeof raw.path === "string" ? normalizeDirPath(raw.path) : "";
  if (!dirPath) return null;
  const slug =
    typeof raw.slug === "string" && raw.slug.trim()
      ? raw.slug.trim()
      : slugifyLabel(path.basename(dirPath), "preview");
  const links = Array.isArray(raw.links)
    ? raw.links.map(normalizeRouterLink).filter((l): l is PreviewLink => l !== null)
    : [];
  const services = Array.isArray(raw.services)
    ? raw.services.map(normalizeRouterService).filter((s): s is PreviewService => s !== null)
    : [];

  const summaryRaw =
    raw.summary && typeof raw.summary === "object"
      ? (raw.summary as Record<string, unknown>)
      : null;

  const activeServices = services.filter((s) => s.status !== "Disabled");
  const runningServices =
    summaryRaw && Number.isFinite(Number(summaryRaw.runningServices))
      ? Number(summaryRaw.runningServices)
      : activeServices.filter((s) => s.running).length;
  const totalActiveServices =
    summaryRaw && Number.isFinite(Number(summaryRaw.totalActiveServices))
      ? Number(summaryRaw.totalActiveServices)
      : activeServices.length;
  const failedServices =
    summaryRaw && Number.isFinite(Number(summaryRaw.failedServices))
      ? Number(summaryRaw.failedServices)
      : activeServices.filter((s) => FAILED_PROCESS_STATUSES.has(s.status)).length;

  const webLink = links.find((l) => l.primary) ?? links.find((l) => l.id === "web") ?? links[0];
  const apiLink = links.find((l) => l.id === "api");

  const webUp =
    summaryRaw && typeof summaryRaw.webUp === "boolean"
      ? summaryRaw.webUp
      : Boolean(webLink?.up);
  const apiUp =
    summaryRaw && typeof summaryRaw.apiUp === "boolean"
      ? summaryRaw.apiUp
      : Boolean(apiLink?.up);

  const primaryUrl =
    typeof raw.primaryUrl === "string" && isValidHttpUrl(raw.primaryUrl)
      ? raw.primaryUrl
      : webLink?.url ?? null;

  const status = normalizeStatus(raw.status);
  const supervisorUp =
    typeof raw.supervisorUp === "boolean" ? raw.supervisorUp : services.length > 0;

  const totalMemBytes =
    summaryRaw && Number.isFinite(Number(summaryRaw.totalMemBytes))
      ? Number(summaryRaw.totalMemBytes)
      : activeServices.reduce((sum, s) => sum + (s.memBytes > 0 ? s.memBytes : 0), 0);

  return {
    id: typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : slug,
    slug,
    path: dirPath,
    branch: typeof raw.branch === "string" ? raw.branch : null,
    isPrimary: Boolean(raw.isPrimary),
    portOffset: Number.isInteger(raw.portOffset) ? Number(raw.portOffset) : null,
    startedAt: typeof raw.startedAt === "string" ? raw.startedAt : null,
    processComposePort: Number.isInteger(raw.processComposePort)
      ? Number(raw.processComposePort)
      : null,
    supervisorUp,
    status,
    source: "router",
    primaryUrl,
    links,
    services,
    summary: {
      runningServices,
      totalActiveServices,
      failedServices,
      totalMemBytes,
      webUp,
      apiUp,
    },
    canStart: true,
    canStop: status !== "stopped" || supervisorUp,
    agents: [],
  };
}

export async function fetchFromRouter(
  routerUrl: string,
  forceFresh: boolean,
  fetchImpl: typeof fetch = fetch,
): Promise<{
  ok: boolean;
  status: number;
  hubUrl: string | null;
  previews: PreviewItem[];
  error: string | null;
}> {
  const trimmed = routerUrl.trim();
  if (!isValidHttpUrl(trimmed)) {
    return {
      ok: false,
      status: 0,
      hubUrl: null,
      previews: [],
      error: "Router URL must start with http:// or https://",
    };
  }

  let targetUrl = trimmed;
  if (forceFresh) {
    try {
      const parsed = new URL(trimmed);
      parsed.searchParams.set("fresh", "1");
      targetUrl = parsed.toString();
    } catch {
      targetUrl = trimmed;
    }
  }

  try {
    const res = await fetchWithTimeout(
      fetchImpl,
      targetUrl,
      { headers: { Accept: "application/json" } },
      DEFAULT_HTTP_TIMEOUT_MS,
    );
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        hubUrl: null,
        previews: [],
        error: `Router returned HTTP ${res.status}`,
      };
    }
    const payload = (await res.json()) as RawRouterPayload;
    if (!payload || !Array.isArray(payload.previews)) {
      return {
        ok: false,
        status: res.status,
        hubUrl: null,
        previews: [],
        error: "Invalid router JSON: expected a previews[] array",
      };
    }

    const hubUrl =
      typeof payload.hubUrl === "string" && isValidHttpUrl(payload.hubUrl)
        ? payload.hubUrl
        : null;
    const previews = payload.previews
      .map((item) => normalizeRouterPreview(item as RawRouterPreview))
      .filter((item): item is PreviewItem => item !== null);

    return {
      ok: true,
      status: res.status,
      hubUrl,
      previews,
      error: null,
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      status: 0,
      hubUrl: null,
      previews: [],
      error: message,
    };
  }
}

const LOCAL_LINK_ORDER: ReadonlyArray<{
  key: string;
  label: string;
  suffix?: string;
  primary?: boolean;
}> = [
  { key: "web", label: "Web", primary: true },
  { key: "api", label: "API" },
  { key: "inngest", label: "Inngest" },
  { key: "forest", label: "Forest" },
  { key: "workflows", label: "Workflows" },
  { key: "typesense", label: "Typesense" },
];

export async function discoverLocalStack(
  workspaceDir: string,
  settings: DevPreviewsSettingsValues,
  deps: DiscoveryDeps = {},
  treeMap?: ProcessTreeRssMap | null,
): Promise<PreviewItem | null> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const probeTcp = deps.probeTcp ?? defaultProbeTcp;
  const readTextFile = deps.readTextFile ?? defaultReadTextFile;
  const readTree = deps.readProcessTreeRss ?? defaultReadProcessTreeRss;

  const normalizedDir = normalizeDirPath(workspaceDir);
  if (!normalizedDir) return null;

  const relStackPath = settings.stackFileRelativePath.trim() || ".dev/stack.json";
  // Prevent path traversal outside the workspace directory
  const resolvedStackPath = path.resolve(normalizedDir, relStackPath);
  if (!resolvedStackPath.startsWith(`${normalizedDir}${path.sep}`)) return null;

  let stack: LocalStackFile;
  try {
    const raw = await readTextFile(resolvedStackPath);
    stack = JSON.parse(raw) as LocalStackFile;
  } catch {
    return null;
  }

  const urlsRecord =
    stack.urls && typeof stack.urls === "object"
      ? (stack.urls as Record<string, unknown>)
      : {};

  const httpCandidates: Array<{
    id: string;
    label: string;
    url: string;
    primary: boolean;
  }> = [];

  for (const entry of LOCAL_LINK_ORDER) {
    const rawUrl = urlsRecord[entry.key];
    if (typeof rawUrl === "string" && isValidHttpUrl(rawUrl)) {
      httpCandidates.push({
        id: entry.key,
        label: entry.label,
        url: entry.suffix ? `${rawUrl.replace(/\/+$/, "")}${entry.suffix}` : rawUrl,
        primary: Boolean(entry.primary),
      });
    }
  }

  const processComposePort = Number.isInteger(stack.processComposePort)
    ? Number(stack.processComposePort)
    : null;

  const resolvedTreeMap =
    treeMap !== undefined
      ? treeMap
      : processComposePort !== null
        ? await readTree()
        : null;

  const [linkProbes, services] = await Promise.all([
    Promise.all(httpCandidates.map((c) => probeTcp(c.url))),
    fetchProcessComposeServices(processComposePort, fetchImpl, resolvedTreeMap),
  ]);

  const links: PreviewLink[] = httpCandidates.map((c, idx) => ({
    id: c.id,
    label: c.label,
    url: c.url,
    localUrl: c.url,
    up: Boolean(linkProbes[idx]),
    primary: c.primary,
  }));

  const webLink = links.find((l) => l.primary) ?? links[0];
  const apiLink = links.find((l) => l.id === "api");
  const computed = computeStackStatus({
    services,
    webUp: Boolean(webLink?.up),
    apiUp: Boolean(apiLink?.up),
    hasApi: Boolean(apiLink),
  });

  const branch = typeof stack.branch === "string" ? stack.branch : null;
  const portOffset = Number.isInteger(stack.portOffset) ? Number(stack.portOffset) : null;
  const slug = slugifyLabel(branch || path.basename(normalizedDir), `wt-${portOffset ?? 0}`);

  const totalMemBytes = (services ?? [])
    .filter((s) => s.status !== "Disabled")
    .reduce((sum, s) => sum + (s.memBytes > 0 ? s.memBytes : 0), 0);

  return {
    id: slug,
    slug,
    path: normalizedDir,
    branch,
    isPrimary: portOffset === 0,
    portOffset,
    startedAt: typeof stack.startedAt === "string" ? stack.startedAt : null,
    processComposePort,
    supervisorUp: services !== null,
    status: computed.status,
    source: "local",
    primaryUrl: webLink?.url ?? null,
    links,
    services: services ?? [],
    summary: {
      runningServices: computed.runningServices,
      totalActiveServices: computed.totalActiveServices,
      failedServices: computed.failedServices,
      totalMemBytes,
      webUp: Boolean(webLink?.up),
      apiUp: Boolean(apiLink?.up),
    },
    canStart: true,
    canStop: computed.status !== "stopped" || services !== null,
    agents: [],
  };
}

async function hasControllableConfig(
  dirPath: string,
  settings: DevPreviewsSettingsValues,
  deps: DiscoveryDeps,
): Promise<boolean> {
  const fileExists = deps.fileExists ?? defaultFileExists;
  const readTextFile = deps.readTextFile ?? defaultReadTextFile;

  const paseoJsonPath = path.join(dirPath, "paseo.json");
  try {
    const raw = await readTextFile(paseoJsonPath);
    const parsed = JSON.parse(raw) as { scripts?: Record<string, unknown> };
    const startScript = settings.startScriptName.trim();
    if (parsed?.scripts && startScript && startScript in parsed.scripts) {
      return true;
    }
  } catch {
    // Ignore missing/invalid paseo.json
  }

  const stackPath = path.resolve(
    dirPath,
    settings.stackFileRelativePath.trim() || ".dev/stack.json",
  );
  if (stackPath.startsWith(`${dirPath}${path.sep}`) && (await fileExists(stackPath))) {
    return true;
  }

  if (await fileExists(path.join(dirPath, "process-compose.yaml"))) {
    return true;
  }

  return false;
}

interface RawAgentRecord {
  id: string;
  workspaceId: string | null;
  cwd: string;
  title: string;
  status: string;
  updatedAt: string | null;
  sortTimestamp: number;
}

function expandHomeDir(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === "~") return os.homedir();
  if (trimmed.startsWith("~/")) return path.join(os.homedir(), trimmed.slice(2));
  return trimmed;
}

function agentStatusRank(status: string): number {
  switch (status) {
    case "running":
      return 0;
    case "initializing":
      return 1;
    case "idle":
      return 2;
    case "error":
      return 3;
    default:
      return 4;
  }
}

async function listPaseoWorkspaces(paseo: PaseoServerApi): Promise<WorkspaceRecord[]> {
  try {
    const result = await paseo.workspaces.list();
    const list = Array.isArray(result?.entries) ? result.entries : [];
    const out: WorkspaceRecord[] = [];
    for (const ws of list) {
      const rawDir = ws.workspaceDirectory ?? ws.projectRootPath ?? "";
      const dir = typeof rawDir === "string" ? normalizeDirPath(expandHomeDir(rawDir)) : "";
      if (!dir) continue;
      out.push({
        id: ws.id,
        name: ws.title || ws.name || path.basename(dir),
        directory: dir,
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function listPaseoAgents(paseo: PaseoServerApi): Promise<RawAgentRecord[]> {
  try {
    const result = await paseo.agents.list();
    const entries = Array.isArray(result?.entries) ? result.entries : [];
    const out: RawAgentRecord[] = [];
    for (const entry of entries) {
      const agent = entry?.agent;
      if (!agent || !agent.id) continue;
      if (agent.background || agent.internal || agent.archivedAt) continue;
      const rawCwd = typeof agent.cwd === "string" ? agent.cwd : "";
      const cwd = rawCwd ? normalizeDirPath(expandHomeDir(rawCwd)) : "";
      const tsStr = agent.lastUserMessageAt ?? agent.updatedAt ?? agent.createdAt ?? null;
      const parsedTs = tsStr ? Date.parse(tsStr) : 0;
      out.push({
        id: agent.id,
        workspaceId: typeof agent.workspaceId === "string" ? agent.workspaceId : null,
        cwd,
        title: (agent.title ?? "").trim(),
        status: String(agent.status ?? "idle"),
        updatedAt: typeof agent.updatedAt === "string" ? agent.updatedAt : tsStr,
        sortTimestamp: Number.isFinite(parsedTs) ? parsedTs : 0,
      });
    }
    return out;
  } catch {
    return [];
  }
}

export function groupLinkedAgentsByPath(
  workspaces: WorkspaceRecord[],
  agents: RawAgentRecord[],
  maxPerPath = 5,
): Map<string, PreviewLinkedAgent[]> {
  const dirByWorkspaceId = new Map<string, string>();
  const nameByWorkspaceId = new Map<string, string>();
  for (const ws of workspaces) {
    dirByWorkspaceId.set(ws.id, ws.directory);
    nameByWorkspaceId.set(ws.id, ws.name);
  }

  const bucket = new Map<string, RawAgentRecord[]>();
  for (const agent of agents) {
    const targetDir =
      (agent.workspaceId ? dirByWorkspaceId.get(agent.workspaceId) : undefined) ?? agent.cwd;
    if (!targetDir) continue;
    const normalized = normalizeDirPath(targetDir);
    let list = bucket.get(normalized);
    if (!list) {
      list = [];
      bucket.set(normalized, list);
    }
    list.push(agent);
  }

  const result = new Map<string, PreviewLinkedAgent[]>();
  for (const [dir, list] of bucket.entries()) {
    list.sort((a, b) => {
      const rankDiff = agentStatusRank(a.status) - agentStatusRank(b.status);
      if (rankDiff !== 0) return rankDiff;
      return b.sortTimestamp - a.sortTimestamp;
    });
    const seen = new Set<string>();
    const linked: PreviewLinkedAgent[] = [];
    for (const a of list) {
      if (seen.has(a.id)) continue;
      seen.add(a.id);
      const fallbackTitle =
        (a.workspaceId ? nameByWorkspaceId.get(a.workspaceId) : undefined) ||
        path.basename(dir) ||
        a.id.slice(0, 8);
      linked.push({
        id: a.id,
        workspaceId: a.workspaceId,
        title: a.title || fallbackTitle,
        status: a.status,
        updatedAt: a.updatedAt,
      });
      if (linked.length >= maxPerPath) break;
    }
    result.set(dir, linked);
  }
  return result;
}

export async function writeHubLinksIndex(
  dataDir: string,
  serverId: string,
  snapshot: PreviewsSnapshot,
): Promise<void> {
  const byPath: Record<
    string,
    {
      workspaceId: string | null;
      workspaceName: string | null;
      agents: PreviewLinkedAgent[];
    }
  > = {};

  for (const item of snapshot.previews) {
    const dir = normalizeDirPath(item.path);
    if (!dir) continue;
    if (!item.workspaceId && item.agents.length === 0) continue;
    byPath[dir] = {
      workspaceId: item.workspaceId ?? null,
      workspaceName: item.workspaceName ?? null,
      agents: item.agents,
    };
  }

  const payload = JSON.stringify(
    {
      version: 1,
      updatedAt: new Date().toISOString(),
      serverId,
      byPath,
    },
    null,
    2,
  );
  const target = path.join(dataDir, "hub-links.json");
  const tmp = path.join(dataDir, `.hub-links.${process.pid}.${Date.now()}.tmp`);
  await writeFile(tmp, `${payload}\n`, { mode: 0o600 });
  await chmod(tmp, 0o600).catch(() => {});
  await rename(tmp, target);
}

export class PreviewDiscoveryService {
  private cached: { snapshot: PreviewsSnapshot; expiresAt: number; key: string } | null = null;
  private inflight: Promise<PreviewsSnapshot> | null = null;
  private readonly deps: DiscoveryDeps;

  constructor(deps: DiscoveryDeps = {}) {
    this.deps = deps;
  }

  invalidate(): void {
    this.cached = null;
  }

  async getSnapshot(
    paseo: PaseoServerApi,
    settings: DevPreviewsSettingsValues,
    forceFresh = false,
  ): Promise<PreviewsSnapshot> {
    const now = this.deps.now ?? Date.now;
    const cacheKey = `${settings.routerUrl}|${settings.hubUrlOverride}|${settings.localFallbackEnabled}|${settings.stackFileRelativePath}|${settings.startScriptName}`;

    if (!forceFresh && this.cached && this.cached.key === cacheKey && now() < this.cached.expiresAt) {
      return this.cached.snapshot;
    }

    if (!forceFresh && this.inflight) {
      return this.inflight;
    }

    const promise = this.collectUncached(paseo, settings, forceFresh).then((snapshot) => {
      this.cached = {
        snapshot,
        expiresAt: now() + CACHE_TTL_MS,
        key: cacheKey,
      };
      return snapshot;
    });

    this.inflight = promise.finally(() => {
      if (this.inflight === promise) {
        this.inflight = null;
      }
    });

    return promise;
  }

  private async collectUncached(
    paseo: PaseoServerApi,
    settings: DevPreviewsSettingsValues,
    forceFresh: boolean,
  ): Promise<PreviewsSnapshot> {
    const fetchImpl = this.deps.fetchImpl ?? fetch;
    const routerUrl = settings.routerUrl.trim();
    const routerConfigured = routerUrl.length > 0;

    const [routerRes, allWorkspaces, allAgents] = await Promise.all([
      routerConfigured
        ? fetchFromRouter(routerUrl, forceFresh, fetchImpl)
        : Promise.resolve({
            ok: false,
            status: 0,
            hubUrl: null,
            previews: [] as PreviewItem[],
            error: null as string | null,
          }),
      listPaseoWorkspaces(paseo),
      listPaseoAgents(paseo),
    ]);

    const seenDirs = new Set<string>();
    const workspaces: WorkspaceRecord[] = [];
    for (const ws of allWorkspaces) {
      if (seenDirs.has(ws.directory)) continue;
      seenDirs.add(ws.directory);
      workspaces.push(ws);
    }

    const agentsByPath = groupLinkedAgentsByPath(allWorkspaces, allAgents);
    const wsById = new Map<string, WorkspaceRecord>();
    for (const ws of allWorkspaces) {
      wsById.set(ws.id, ws);
    }

    const byPath = new Map<string, PreviewItem>();
    for (const item of routerRes.previews) {
      byPath.set(normalizeDirPath(item.path), item);
    }

    if (settings.localFallbackEnabled) {
      const missingWorkspaces = workspaces.filter((ws) => !byPath.has(ws.directory));
      const routerMissingServices = Array.from(byPath.values()).filter(
        (item) => item.source === "router" && item.services.length === 0 && item.processComposePort === null,
      );
      const needsTree = missingWorkspaces.length > 0 || routerMissingServices.length > 0;
      const readTree = this.deps.readProcessTreeRss ?? defaultReadProcessTreeRss;
      const sharedTreeMap = needsTree ? await readTree() : null;

      const localResults = await Promise.all(
        missingWorkspaces.map((ws) =>
          discoverLocalStack(ws.directory, settings, this.deps, sharedTreeMap),
        ),
      );
      for (const local of localResults) {
        if (local) {
          byPath.set(normalizeDirPath(local.path), local);
        }
      }

      // Enrich router items that lack processCompose services with local stack info if available
      await Promise.all(
        routerMissingServices.map(async (item) => {
          const local = await discoverLocalStack(item.path, settings, this.deps, sharedTreeMap);
          if (!local) return;
          if (local.processComposePort !== null) {
            item.processComposePort = local.processComposePort;
            item.services = local.services;
            item.supervisorUp = local.supervisorUp;
            item.source = "merged";
            if (local.summary.totalActiveServices > 0) {
              item.summary.runningServices = local.summary.runningServices;
              item.summary.totalActiveServices = local.summary.totalActiveServices;
              item.summary.failedServices = local.summary.failedServices;
              item.summary.totalMemBytes = local.summary.totalMemBytes;
            }
          }
        }),
      );
    }

    const wsByDir = new Map<string, WorkspaceRecord>();
    for (const ws of workspaces) {
      wsByDir.set(ws.directory, ws);
    }

    const controllableChecks = await Promise.all(
      workspaces.map(async (ws) => ({
        ws,
        controllable:
          byPath.has(ws.directory) || (await hasControllableConfig(ws.directory, settings, this.deps)),
      })),
    );
    const controllablePaths = controllableChecks
      .filter((c) => c.controllable)
      .map((c) => c.ws.directory);

    // Include stopped controllable Paseo workspaces so "All" view can start them in 1 tap
    for (const check of controllableChecks) {
      if (!check.controllable || byPath.has(check.ws.directory)) continue;
      const slug = slugifyLabel(path.basename(check.ws.directory), "workspace");
      byPath.set(check.ws.directory, {
        id: `stopped-${check.ws.id}`,
        slug,
        path: check.ws.directory,
        branch: null,
        isPrimary: false,
        portOffset: null,
        startedAt: null,
        processComposePort: null,
        supervisorUp: false,
        status: "stopped",
        source: "local",
        primaryUrl: null,
        links: [],
        services: [],
        summary: {
          runningServices: 0,
          totalActiveServices: 0,
          failedServices: 0,
          totalMemBytes: 0,
          webUp: false,
          apiUp: false,
        },
        canStart: true,
        canStop: false,
        workspaceId: check.ws.id,
        workspaceName: check.ws.name,
        agents: [],
      });
    }

    for (const item of byPath.values()) {
      const normalizedItemPath = normalizeDirPath(item.path);
      const linkedAgents = agentsByPath.get(normalizedItemPath) ?? [];
      item.agents = linkedAgents;
      const topAgentWs =
        linkedAgents[0]?.workspaceId ? wsById.get(linkedAgents[0].workspaceId) : undefined;
      const matched = topAgentWs ?? wsByDir.get(normalizedItemPath);
      if (matched) {
        item.workspaceId = matched.id;
        item.workspaceName = matched.name;
      } else {
        item.workspaceId = item.workspaceId ?? null;
        item.workspaceName = item.workspaceName ?? null;
      }
    }

    const previews = Array.from(byPath.values()).sort((a, b) => {
      if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
      const rank = (s: PreviewStatus) =>
        s === "running" ? 0 : s === "starting" ? 1 : s === "degraded" ? 2 : 3;
      const rDiff = rank(a.status) - rank(b.status);
      if (rDiff !== 0) return rDiff;
      return a.slug.localeCompare(b.slug);
    });

    const overrideHub = settings.hubUrlOverride.trim();
    const hubUrl = isValidHttpUrl(overrideHub) ? overrideHub : routerRes.hubUrl;

    return {
      generatedAt: new Date().toISOString(),
      routerConfigured,
      routerOk: routerConfigured ? routerRes.ok : false,
      routerError: routerConfigured ? routerRes.error : null,
      hubUrl,
      previews,
      controllablePaths,
    };
  }
}
