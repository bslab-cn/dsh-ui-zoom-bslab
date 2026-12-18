import { execFile } from "node:child_process";

export const name = "dsh-ui-zoom-bslab";
export const inject = [];

const CACHE_TTL_MS = 1500;
const MIN_FORCE_COOLDOWN_MS = 400;
const PROFILER_TIMEOUT_MS = 4000;
const MIN_SCALE_PERCENT = 105;
const MAX_SCALE_PERCENT = 135;
const STEP_SCALE_PERCENT = 5;
const DEFAULT_SCALE_PERCENT = 120;
const MIN_SMALL_SCREEN_WIDTH = 1024;
const MAX_SMALL_SCREEN_WIDTH = 3000;
const DEFAULT_SMALL_SCREEN_WIDTH = 1920;

function isBlankOrNonNumeric(raw) {
  return (
    raw === null ||
    raw === undefined ||
    typeof raw === "boolean" ||
    typeof raw === "object" ||
    (typeof raw === "string" && raw.trim() === "")
  );
}

export function clampUiScalePercent(raw) {
  if (isBlankOrNonNumeric(raw)) return DEFAULT_SCALE_PERCENT;
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n)) return DEFAULT_SCALE_PERCENT;
  const snapped = Math.round(n / STEP_SCALE_PERCENT) * STEP_SCALE_PERCENT;
  return Math.min(MAX_SCALE_PERCENT, Math.max(MIN_SCALE_PERCENT, snapped));
}

export function normalizeUiScaleConfig(config = {}) {
  const mode =
    config?.mode === "always" || config?.mode === "off" || config?.mode === "auto-docked"
      ? config.mode
      : "auto-docked";
  const scalePercent = clampUiScalePercent(config?.scalePercent);
  let smallScreenMaxWidth = DEFAULT_SMALL_SCREEN_WIDTH;
  if (!isBlankOrNonNumeric(config?.smallScreenMaxWidth)) {
    const rawWidth = Number(config.smallScreenMaxWidth);
    if (Number.isFinite(rawWidth) && rawWidth > 0) {
      smallScreenMaxWidth = Math.min(
        MAX_SMALL_SCREEN_WIDTH,
        Math.max(MIN_SMALL_SCREEN_WIDTH, Math.round(rawWidth)),
      );
    }
  }
  return { mode, scalePercent, smallScreenMaxWidth };
}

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

export function isAllowedOrigin(req) {
  const secFetchSite = String(req?.headers?.["sec-fetch-site"] || "").trim().toLowerCase();
  if (secFetchSite === "cross-site") return false;
  const origin = req?.headers?.origin;
  if (!origin) return true;
  if (origin === "null") return false;
  if (origin.startsWith("dsh-app://")) return true;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    return parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" || parsed.hostname === "::1" || parsed.hostname === "[::1]";
  } catch {
    return false;
  }
}

export function guardDshRouteHandler(connection, handler) {
  return (req, res, peer) => {
    const preAdmitted = Boolean(peer && typeof peer === "object" && !peer.signal?.aborted);
    if (!preAdmitted) {
      const rejection = checkDshConnectionRejection(connection, req);
      if (rejection !== undefined) {
        res.writeHead(rejection, {
          "Content-Type": "text/plain; charset=utf-8",
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "no-store",
        });
        res.end(rejection === 401 ? "unauthorized" : "forbidden");
        return;
      }
    }
    return handler(req, res, peer);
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

export function createCachedDisplayProbe({
  probeImpl = probeMacDisplayState,
  cacheTtlMs = CACHE_TTL_MS,
  minForceCooldownMs = MIN_FORCE_COOLDOWN_MS,
} = {}) {
  let cached = null;
  let inflight = null;
  return async (force = false) => {
    const now = Date.now();
    if (cached) {
      const age = now - cached.checkedAt;
      if ((!force && age < cacheTtlMs) || (force && age < minForceCooldownMs)) {
        return cached;
      }
    }
    if (inflight) return inflight;
    inflight = Promise.resolve()
      .then(() => probeImpl())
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

function getMountedServerSet() {
  if (!(globalThis.__DSH_UI_SCALE_MOUNTED_SERVERS__ instanceof WeakSet)) {
    globalThis.__DSH_UI_SCALE_MOUNTED_SERVERS__ = new WeakSet();
  }
  return globalThis.__DSH_UI_SCALE_MOUNTED_SERVERS__;
}

export async function handleDisplayStateRequest(req, res, { readDisplayState, defaults } = {}) {
  const sendJson = (status, body) => {
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify(body));
  };
  if ((req?.method || "GET").toUpperCase() !== "GET") {
    return sendJson(405, { ok: false, error: "method not allowed" });
  }
  if (!isAllowedOrigin(req)) {
    return sendJson(403, { ok: false, error: "forbidden cross-origin request" });
  }
  try {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const force = url.searchParams.get("force") === "1";
    const state = await readDisplayState(force);
    return sendJson(200, {
      ...state,
      defaults,
    });
  } catch {
    return sendJson(200, {
      supported: false,
      displayCount: null,
      hasExternalDisplay: null,
      externalNames: [],
      source: "route-error",
    });
  }
}

function mountDisplayStateRoute(scope, webServer, connection, config) {
  if (!webServer || typeof webServer.register !== "function") return false;
  if (!hasDshConnectionGate(connection)) return false;
  const mountedServers = getMountedServerSet();
  if (mountedServers.has(webServer)) return true;
  mountedServers.add(webServer);
  globalThis.__DSH_UI_SCALE_ROUTES_MOUNTED__ = true;

  const readDisplayState = createCachedDisplayProbe();
  const normalizedDefaults = normalizeUiScaleConfig(config);
  const route = {
    kind: "exact",
    path: "/plugins/ui-scale/display-state",
    handler: guardDshRouteHandler(connection, (req, res) =>
      handleDisplayStateRequest(req, res, { readDisplayState, defaults: normalizedDefaults }),
    ),
  };

  const registerRoute = () => {
    const disposer = webServer.register(route);
    return () => {
      mountedServers.delete(webServer);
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
  let disposed = false;

  if (typeof ctx?.effect === "function") {
    ctx.effect(() => () => {
      disposed = true;
    });
  }

  const directWs = safeCtxGet(ctx, "webServer");
  const directConn = safeCtxGet(ctx, "connection");
  if (directWs && directConn) {
    mounted = mountDisplayStateRoute(ctx, directWs, directConn, config);
  }
  if (!mounted && typeof ctx?.inject === "function") {
    ctx.inject(["webServer", "connection"], (sub) => {
      if (mounted || disposed) return;
      const ws = safeCtxGet(sub, "webServer");
      const conn = safeCtxGet(sub, "connection");
      if (ws && conn) {
        mounted = mountDisplayStateRoute(sub, ws, conn, config);
      }
    });
  }
}
