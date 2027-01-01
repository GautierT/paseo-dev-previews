import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  devPreviewsSettings,
  formatBytesShort,
  formatCompactSlug,
  formatDurationShort,
  getBadgeLabel,
  isValidHttpUrl,
  listPreviewsRpc,
  normalizeDirPath,
  serviceActionRpc,
  serviceLogsRpc,
  stackActionRpc,
  statusToBadgeTone,
  stripAnsi,
  testRouterRpc,
} from "../shared/contracts";
import {
  computeStackStatus,
  discoverLocalStack,
  fetchFromRouter,
  groupLinkedAgentsByPath,
  parsePsTreeOutput,
  PreviewDiscoveryService,
  sumProcessTreeRssBytes,
} from "../server/discovery";
import {
  fetchServiceLogs,
  runServiceAction,
  runStackAction,
} from "../server/controller";

describe("shared contracts & helpers", () => {
  it("parses default settings cleanly with zero private defaults", () => {
    const defaults = devPreviewsSettings.schema.parse({});
    assert.equal(defaults.routerUrl, "");
    assert.equal(defaults.hubUrlOverride, "");
    assert.equal(defaults.quickNote, "");
    assert.equal(defaults.localFallbackEnabled, true);
    assert.equal(defaults.showWorkspaceBadge, true);
    assert.equal(defaults.showComposerPill, true);
    assert.equal(defaults.showHeaderButton, true);
    assert.equal(defaults.showSidebarFooter, true);
    assert.equal(defaults.enableStackControls, true);
    assert.equal(defaults.badgeFormat, "status");
    assert.equal(defaults.refreshIntervalSeconds, "10");
  });

  it("declares explicit permissions on every RPC contract", () => {
    assert.deepEqual(listPreviewsRpc.permissions, ["workspace.read"]);
    assert.deepEqual(testRouterRpc.permissions, ["workspace.read"]);
    assert.deepEqual(serviceLogsRpc.permissions, ["workspace.read"]);
    assert.deepEqual(stackActionRpc.permissions, ["workspace.write"]);
    assert.deepEqual(serviceActionRpc.permissions, ["workspace.write"]);
  });

  it("normalizes paths, URLs, slugs, durations, bytes, and ANSI logs", () => {
    assert.equal(normalizeDirPath("/repo/worktree///"), "/repo/worktree");
    assert.equal(normalizeDirPath("/"), "/");
    assert.equal(isValidHttpUrl("https://app.example.dev"), true);
    assert.equal(isValidHttpUrl("http://127.0.0.1:18080/api/previews"), true);
    assert.equal(isValidHttpUrl("javascript:alert(1)"), false);
    assert.equal(isValidHttpUrl("file:///etc/passwd"), false);
    assert.equal(formatCompactSlug("short", 18), "short");
    assert.equal(formatCompactSlug("very-long-worktree-branch-slug-name", 12), "very-long-w…");
    assert.equal(formatDurationShort(45_000), "45s");
    assert.equal(formatDurationShort(3_900_000), "1h5m");
    assert.equal(formatBytesShort(128 * 1024 * 1024), "128 MB");
    assert.equal(stripAnsi("\u001b[32mREADY\u001b[0m ok"), "READY ok");
  });

  it("formats workspace badge labels and tones per mode", () => {
    const sample = {
      slug: "feat-preview-cards-long",
      status: "running" as const,
      summary: {
        runningServices: 6,
        totalActiveServices: 6,
        failedServices: 0,
        totalMemBytes: Math.round(1.9 * 1024 * 1024 * 1024),
        webUp: true,
        apiUp: true,
      },
    };
    const labels = {
      running: "Preview",
      starting: "Starting",
      degraded: "Degraded",
      stopped: "Stopped",
    };
    assert.equal(getBadgeLabel(sample, "status", labels), "Preview");
    assert.equal(getBadgeLabel(sample, "slug", labels), "feat-preview-card…");
    assert.equal(getBadgeLabel(sample, "services", labels), "6/6");
    assert.equal(getBadgeLabel(sample, "memory", labels), "1.9 GB");
    assert.equal(statusToBadgeTone("running"), "success");
    assert.equal(statusToBadgeTone("starting"), "warning");
    assert.equal(statusToBadgeTone("degraded"), "danger");
    assert.equal(statusToBadgeTone("stopped"), "muted");
  });
});

describe("preview discovery (router + local fallback + coalescing)", () => {
  it("computes stack status accurately from services and TCP probes", () => {
    assert.equal(
      computeStackStatus({
        services: [
          {
            name: "api",
            namespace: "core",
            status: "Running",
            ready: true,
            hasReadyProbe: true,
            restarts: 0,
            exitCode: 0,
            ageMs: 10_000,
            memBytes: 0,
            running: true,
          },
          {
            name: "optional-app",
            namespace: "optional",
            status: "Disabled",
            ready: false,
            hasReadyProbe: false,
            restarts: 0,
            exitCode: 0,
            ageMs: 0,
            memBytes: 0,
            running: false,
          },
        ],
        webUp: true,
        apiUp: true,
        hasApi: true,
      }).status,
      "running",
    );

    assert.equal(
      computeStackStatus({
        services: [
          {
            name: "api",
            namespace: "core",
            status: "Error",
            ready: false,
            hasReadyProbe: true,
            restarts: 2,
            exitCode: 1,
            ageMs: 0,
            memBytes: 0,
            running: false,
          },
        ],
        webUp: true,
        apiUp: false,
        hasApi: true,
      }).status,
      "degraded",
    );
  });

  it("parses router payload cleanly and rejects invalid schemes", async () => {
    const bad = await fetchFromRouter("ftp://invalid", false);
    assert.equal(bad.ok, false);

    const mockFetch: typeof fetch = async (input) => {
      assert.ok(String(input).includes("fresh=1"));
      return new Response(
        JSON.stringify({
          hubUrl: "https://hub.example.dev",
          previews: [
            {
              slug: "main",
              path: "/srv/repo",
              branch: "main",
              isPrimary: true,
              portOffset: 0,
              processComposePort: 9090,
              status: "running",
              links: [
                {
                  id: "web",
                  label: "Web",
                  url: "https://main.example.dev",
                  localUrl: "http://localhost:5173",
                  up: true,
                  primary: true,
                },
              ],
              services: [],
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const res = await fetchFromRouter("http://127.0.0.1:18080/api/previews", true, mockFetch);
    assert.equal(res.ok, true);
    assert.equal(res.hubUrl, "https://hub.example.dev");
    assert.equal(res.previews.length, 1);
    assert.equal(res.previews[0]?.primaryUrl, "https://main.example.dev");
  });

  it("sums real descendant process-tree RSS cleanly", () => {
    const tree = parsePsTreeOutput([
      "  100   1  8000",
      "  101 100 500000",
      "  102 101  20000",
      "  200   1  10000",
    ].join("\n"));
    const bytes = sumProcessTreeRssBytes(100, tree, 1024);
    assert.equal(bytes, (8000 + 500000 + 20000) * 1024);
    assert.equal(sumProcessTreeRssBytes(999, tree, 4096), 4096);
  });

  it("discovers local .dev/stack.json and process-compose services in fallback mode", async () => {
    const settings = devPreviewsSettings.schema.parse({});
    const preview = await discoverLocalStack("/srv/wt-feat", settings, {
      readTextFile: async (filePath) => {
        assert.equal(filePath, "/srv/wt-feat/.dev/stack.json");
        return JSON.stringify({
          branch: "feat/demo",
          portOffset: 20,
          processComposePort: 9110,
          urls: {
            web: "http://localhost:5193",
            api: "http://localhost:8100",
          },
        });
      },
      probeTcp: async () => true,
      readProcessTreeRss: async () =>
        parsePsTreeOutput("  500 1 8192\n  501 500 262144\n"),
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            data: [
              {
                name: "api",
                namespace: "core",
                status: "Running",
                is_ready: "Ready",
                has_ready_probe: true,
                is_running: true,
                pid: 500,
                restarts: 0,
                age: 60_000_000_000,
                mem: 1024,
              },
            ],
          }),
          { status: 200 },
        ),
    });

    assert.ok(preview);
    assert.equal(preview.slug, "feat-demo");
    assert.equal(preview.status, "running");
    assert.equal(preview.links.length, 2);
    assert.equal(preview.services.length, 1);
    assert.equal(preview.summary.runningServices, 1);
    assert.equal(preview.services[0]?.memBytes, (8192 + 262144) * 1024);
    assert.equal(preview.summary.totalMemBytes, (8192 + 262144) * 1024);
  });

  it("groups and sorts linked Paseo conversations per worktree path", () => {
    const grouped = groupLinkedAgentsByPath(
      [
        { id: "wks_1", name: "Main chat", directory: "/srv/repo" },
        { id: "wks_2", name: "Feature", directory: "/srv/wt-feat" },
      ],
      [
        {
          id: "ag_old",
          workspaceId: "wks_1",
          cwd: "/srv/repo",
          title: "Older idle chat",
          status: "idle",
          updatedAt: "2027-01-01T10:00:00.000Z",
          sortTimestamp: Date.parse("2027-01-01T10:00:00.000Z"),
        },
        {
          id: "ag_run",
          workspaceId: "wks_1",
          cwd: "/srv/repo",
          title: "Active chat",
          status: "running",
          updatedAt: "2027-01-01T09:00:00.000Z",
          sortTimestamp: Date.parse("2027-01-01T09:00:00.000Z"),
        },
        {
          id: "ag_cwd",
          workspaceId: null,
          cwd: "/srv/wt-feat",
          title: "",
          status: "idle",
          updatedAt: "2027-01-01T12:00:00.000Z",
          sortTimestamp: Date.parse("2027-01-01T12:00:00.000Z"),
        },
      ],
    );

    const repoAgents = grouped.get("/srv/repo") ?? [];
    assert.equal(repoAgents.length, 2);
    assert.equal(repoAgents[0]?.id, "ag_run");
    assert.equal(repoAgents[1]?.id, "ag_old");

    const featAgents = grouped.get("/srv/wt-feat") ?? [];
    assert.equal(featAgents.length, 1);
    assert.equal(featAgents[0]?.title, "wt-feat");
  });

  it("coalesces concurrent snapshot requests into a single router call", async () => {
    let fetchCount = 0;
    const settings = devPreviewsSettings.schema.parse({
      routerUrl: "http://127.0.0.1:18080/api/previews",
      localFallbackEnabled: false,
    });
    const service = new PreviewDiscoveryService({
      fetchImpl: async () => {
        fetchCount += 1;
        return new Response(JSON.stringify({ hubUrl: "https://hub.example.dev", previews: [] }), {
          status: 200,
        });
      },
    });

    const fakePaseo = {
      workspaces: {
        list: async () => ({ entries: [] }),
      },
    } as never;

    const [a, b, c] = await Promise.all([
      service.getSnapshot(fakePaseo, settings, false),
      service.getSnapshot(fakePaseo, settings, false),
      service.getSnapshot(fakePaseo, settings, false),
    ]);

    assert.equal(fetchCount, 1);
    assert.equal(a.hubUrl, "https://hub.example.dev");
    assert.equal(b.hubUrl, "https://hub.example.dev");
    assert.equal(c.hubUrl, "https://hub.example.dev");
  });
});

describe("stack & service controller security and dispatch", () => {
  it("prefers Paseo workspace scripts for stack start/stop and blocks unknown paths", async () => {
    const startedScripts: string[] = [];
    const settings = devPreviewsSettings.schema.parse({
      routerUrl: "http://127.0.0.1:18080/api/previews",
      localFallbackEnabled: false,
    });
    const discovery = new PreviewDiscoveryService({
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            previews: [
              {
                slug: "main",
                path: "/srv/repo",
                status: "running",
                processComposePort: 9090,
                links: [],
                services: [],
              },
            ],
          }),
          { status: 200 },
        ),
    });

    const fakePaseo = {
      workspaces: {
        list: async () => ({
          entries: [{ id: "wks_1", workspaceDirectory: "/srv/repo" }],
        }),
        ref: () => ({
          scripts: {
            list: async () => [{ scriptName: "dev:up" }, { scriptName: "dev:down" }],
            start: async (name: string) => {
              startedScripts.push(name);
              return { scriptName: name };
            },
          },
        }),
      },
    } as never;

    const okRes = await runStackAction({
      paseo: fakePaseo,
      discovery,
      settings,
      workspaceId: "wks_1",
      targetPath: "/srv/repo",
      action: "start",
    });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.method, "workspace_script");
    assert.deepEqual(startedScripts, ["dev:up"]);

    await assert.rejects(
      () =>
        runStackAction({
          paseo: fakePaseo,
          discovery,
          settings,
          targetPath: "/etc/unauthorized",
          action: "start",
        }),
      /not a recognized/,
    );
  });

  it("calls process-compose REST API with correct verbs and strips ANSI from logs", async () => {
    const calls: Array<{ url: string; method: string }> = [];
    const settings = devPreviewsSettings.schema.parse({
      routerUrl: "http://127.0.0.1:18080/api/previews",
      localFallbackEnabled: false,
    });
    const discovery = new PreviewDiscoveryService({
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            previews: [
              {
                slug: "main",
                path: "/srv/repo",
                status: "running",
                processComposePort: 9090,
                links: [],
                services: [],
              },
            ],
          }),
          { status: 200 },
        ),
    });
    const fakePaseo = {
      workspaces: { list: async () => ({ entries: [] }) },
    } as never;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? "GET" });
      if (url.includes("/process/logs/")) {
        return new Response(
          JSON.stringify({ logs: ["\u001b[36minfo\u001b[0m server listening"] }),
          { status: 200 },
        );
      }
      return new Response("{}", { status: 200 });
    };

    await runServiceAction({
      paseo: fakePaseo,
      discovery,
      settings,
      targetPath: "/srv/repo",
      serviceName: "api",
      action: "restart",
      deps: { fetchImpl: mockFetch },
    });
    await runServiceAction({
      paseo: fakePaseo,
      discovery,
      settings,
      targetPath: "/srv/repo",
      serviceName: "api",
      action: "stop",
      deps: { fetchImpl: mockFetch },
    });
    const logs = await fetchServiceLogs({
      paseo: fakePaseo,
      discovery,
      settings,
      targetPath: "/srv/repo",
      serviceName: "api",
      lines: 20,
      deps: { fetchImpl: mockFetch },
    });

    assert.equal(calls[0]?.url, "http://127.0.0.1:9090/process/restart/api");
    assert.equal(calls[0]?.method, "POST");
    assert.equal(calls[1]?.url, "http://127.0.0.1:9090/process/stop/api");
    assert.equal(calls[1]?.method, "PATCH");
    assert.equal(logs.ok, true);
    assert.deepEqual(logs.lines, ["info server listening"]);
  });
});
