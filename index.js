import { execFile } from "node:child_process";

export const name = "dsh-ui-scale";
export const inject = [];

const CACHE_TTL_MS = 1500;
const PROFILER_TIMEOUT_MS = 4000;

function safeCtxGet(ctx, key) {
  if (!ctx) return null;
  try {
    if (typeof ctx.get === "function") {
      const value = ctx.get(key);
      if (value !== undefined) return value;
    }
  } catch {}
  try {
    if (key in ctx) return ctx[key];
  } catch {}
  return null;
}

export function checkDshConnectionRejection(connection, req) {
  if (!connection) return 401;
  if (typeof connection.requestRejection === "function") {
    return connection.requestRejection(req);
  }
  if (typeof connection.admit === "function") {
    const admission = connection.admit(req);
    return admission && "rejection" in admission ? admission.rejection : undefined;
  }
  return 401;
}

export function guardDshRouteHandler(connection, handler) {
  return (req, res) => {
    const rejection = checkDshConnectionRejection(connection, req);
    if (rejection !== undefined) {
      res.writeHead(rejection, {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(rejection === 401 ? "unauthorized" : "forbidden");
      return;
    }
    return handler(req, res);
  };
}

function hasDshConnectionGate(connection) {
  return Boolean(
    connection &&
      (typeof connection.requestRejection === "function" ||
        typeof connection.admit === "function"),
  );
}

/**
 * 解析 macOS `system_profiler SPDisplaysDataType -json` 输出，判断当前是否连接了在线外接显示器。
 */
export function parseMacDisplaysJson(rawJson) {
  let data;
  try {
    data = typeof rawJson === "string" ? JSON.parse(rawJson) : rawJson;
  } catch {
    return null;
  }
  const adapters = Array.isArray(data?.SPDisplaysDataType) ? data.SPDisplaysDataType : [];
  const displays = [];
  for (const gpu of adapters) {
    const monitors = Array.isArray(gpu?.spdisplays_ndrvs) ? gpu.spdisplays_ndrvs : [];
    for (const m of monitors) {
      const online = m?.spdisplays_online !== "spdisplays_no";
      if (!online) continue;
      const conn = String(m?.spdisplays_connection_type || "").toLowerCase();
      const dtype = String(m?.spdisplays_display_type || "").toLowerCase();
      const displayName = String(m?._name || "Display").trim() || "Display";
      const isInternal =
        conn === "spdisplays_internal" ||
        dtype.includes("built-in") ||
        dtype.includes("builtin") ||
        displayName.toLowerCase() === "color lcd";
      displays.push({
        name: displayName,
        isInternal,
        isMain: m?.spdisplays_main === "spdisplays_yes",
      });
    }
  }
  const externalDisplays = displays.filter((d) => !d.isInternal);
  return {
    supported: true,
    displayCount: displays.length,
    hasExternalDisplay: externalDisplays.length > 0,
    externalNames: externalDisplays.map((d) => d.name),
    displays,
    source: "macos-system-profiler",
    checkedAt: Date.now(),
  };
}

export function probeMacDisplayState({ execFileImpl = execFile, platform = process.platform } = {}) {
  if (platform !== "darwin") {
    return Promise.resolve({
      supported: false,
      displayCount: null,
      hasExternalDisplay: null,
      externalNames: [],
      displays: [],
      source: "unsupported-platform",
      checkedAt: Date.now(),
    });
  }

  return new Promise((resolve) => {
    execFileImpl(
      "/usr/sbin/system_profiler",
      ["SPDisplaysDataType", "-json"],
      { timeout: PROFILER_TIMEOUT_MS, maxBuffer: 2 * 1024 * 1024 },
      (err, stdout) => {
        if (err || !stdout) {
          resolve({
            supported: false,
            displayCount: null,
            hasExternalDisplay: null,
            externalNames: [],
            displays: [],
            source: "probe-failed",
            checkedAt: Date.now(),
          });
          return;
        }
        const parsed = parseMacDisplaysJson(stdout);
        if (!parsed) {
          resolve({
            supported: false,
            displayCount: null,
            hasExternalDisplay: null,
            externalNames: [],
            displays: [],
            source: "parse-failed",
            checkedAt: Date.now(),
          });
          return;
        }
        resolve(parsed);
      },
    );
  });
}

function createCachedDisplayProbe() {
  let cached = null;
  let inflight = null;
  return async (force = false) => {
    const now = Date.now();
    if (!force && cached && now - cached.checkedAt < CACHE_TTL_MS) {
      return cached;
    }
    if (inflight) return inflight;
    inflight = probeMacDisplayState()
      .then((result) => {
        if (result && result.supported) cached = result;
        return result;
      })
      .finally(() => {
        inflight = null;
      });
    return inflight;
  };
}

function mountDisplayStateRoute(scope, webServer, connection, config) {
  if (!webServer || typeof webServer.register !== "function") return false;
  if (!hasDshConnectionGate(connection)) return false;
  if (globalThis.__DSH_UI_SCALE_ROUTES_MOUNTED__) return true;
  globalThis.__DSH_UI_SCALE_ROUTES_MOUNTED__ = true;

  const readDisplayState = createCachedDisplayProbe();
  const route = {
    kind: "exact",
    path: "/plugins/ui-scale/display-state",
    handler: guardDshRouteHandler(connection, async (req, res) => {
      try {
        const url = new URL(req.url || "/", "http://127.0.0.1");
        const force = url.searchParams.get("force") === "1";
        const state = await readDisplayState(force);
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end(
          JSON.stringify({
            ...state,
            defaults: {
              mode: config?.mode || "auto-docked",
              scalePercent: Number(config?.scalePercent) || 120,
              smallScreenMaxWidth: Number(config?.smallScreenMaxWidth) || 1920,
            },
          }),
        );
      } catch {
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end(
          JSON.stringify({
            supported: false,
            displayCount: null,
            hasExternalDisplay: null,
            externalNames: [],
            source: "route-error",
          }),
        );
      }
    }),
  };

  const registerRoute = () => {
    const disposer = webServer.register(route);
    return () => {
      globalThis.__DSH_UI_SCALE_ROUTES_MOUNTED__ = false;
      try {
        if (typeof disposer === "function") disposer();
        else disposer?.dispose?.();
      } catch {}
    };
  };

  if (typeof scope?.effect === "function") {
    scope.effect(registerRoute);
  } else {
    registerRoute();
  }
  return true;
}

export function apply(ctx, config = {}) {
  if (config?.enabled === false) return;
  let mounted = false;

  const directWs = safeCtxGet(ctx, "webServer");
  const directConn = safeCtxGet(ctx, "connection");
  if (directWs && directConn) {
    mounted = mountDisplayStateRoute(ctx, directWs, directConn, config);
  }
  if (!mounted && typeof ctx?.inject === "function") {
    ctx.inject(["webServer", "connection"], (sub) => {
      if (mounted) return;
      const ws = safeCtxGet(sub, "webServer");
      const conn = safeCtxGet(sub, "connection");
      if (ws && conn) {
        mounted = mountDisplayStateRoute(sub, ws, conn, config);
      }
    });
  }
}
