import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import {
  clampUiScalePercent,
  createCachedDisplayProbe,
  guardDshRouteHandler,
  handleDisplayStateRequest,
  isAllowedOrigin,
  normalizeUiScaleConfig,
  parseMacDisplaysJson,
  probeMacDisplayState,
} from "./index.js";

const __dir = dirname(fileURLToPath(import.meta.url));

function loadClientModule() {
  let loaded = null;
  const code = readFileSync(join(__dir, "client.js"), "utf8");
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(spec) {
          loaded = spec.factory(() => ({}));
        },
      },
    },
    globalThis: {},
    console,
  };
  vm.runInNewContext(code, sandbox, { filename: "client.js" });
  assert.ok(loaded, "client.js 必须通过 __ModuleLoader__.load 导出模块");
  return loaded;
}

const client = loadClientModule();

test("parseMacDisplaysJson: 连接 Studio Display 与笔记本内置屏", () => {
  const sample = {
    SPDisplaysDataType: [
      {
        spdisplays_ndrvs: [
          {
            _name: "Studio Display",
            spdisplays_display_type: "spdisplays_retinaLCD",
            spdisplays_main: "spdisplays_yes",
            spdisplays_online: "spdisplays_yes",
          },
          {
            _name: "Color LCD",
            spdisplays_connection_type: "spdisplays_internal",
            spdisplays_display_type: "spdisplays_built-in-liquid-retina-xdr",
            spdisplays_online: "spdisplays_yes",
          },
        ],
      },
    ],
  };
  const state = parseMacDisplaysJson(sample);
  assert.equal(state.supported, true);
  assert.equal(state.displayCount, 2);
  assert.equal(state.hasExternalDisplay, true);
  assert.deepEqual(state.externalNames, ["Studio Display"]);
});

test("parseMacDisplaysJson: 带出门单屏模式（无外接显示器）", () => {
  const sample = {
    SPDisplaysDataType: [
      {
        spdisplays_ndrvs: [
          {
            _name: "Color LCD",
            spdisplays_connection_type: "spdisplays_internal",
            spdisplays_display_type: "spdisplays_built-in-liquid-retina-xdr",
            spdisplays_main: "spdisplays_yes",
            spdisplays_online: "spdisplays_yes",
          },
          {
            _name: "Offline External",
            spdisplays_display_type: "spdisplays_retinaLCD",
            spdisplays_online: "spdisplays_no",
          },
        ],
      },
    ],
  };
  const state = parseMacDisplaysJson(sample);
  assert.equal(state.displayCount, 1);
  assert.equal(state.hasExternalDisplay, false);
  assert.deepEqual(state.externalNames, []);
});

test("probeMacDisplayState: 在当前 macOS 主机真实探测外接显示器", async () => {
  const state = await probeMacDisplayState();
  assert.equal(state.supported, true);
  assert.ok(state.displayCount >= 1);
  assert.equal(typeof state.hasExternalDisplay, "boolean");
});

test("guardDshRouteHandler: 严格拒绝未鉴权请求并放行已鉴权请求", () => {
  let status = 0;
  let body = "";
  const res = {
    writeHead(code) {
      status = code;
    },
    end(text) {
      body = text;
    },
  };
  let called = false;
  const blocked = guardDshRouteHandler({ requestRejection: () => 401 }, () => {
    called = true;
  });
  blocked({}, res);
  assert.equal(status, 401);
  assert.equal(body, "unauthorized");
  assert.equal(called, false);

  const allowed = guardDshRouteHandler({ requestRejection: () => undefined }, () => {
    called = true;
  });
  allowed({}, res);
  assert.equal(called, true);
});

test("decideActiveScale: 三态全自动感应（外接副屏大字 / 单屏小字 / 大屏正常）", () => {
  const prefs = { mode: "auto-docked", scalePercent: 120, smallScreenMaxWidth: 1920 };

  // 1. 连接 Studio Display 且窗口在 16 寸笔记本屏（1728px）-> 自动放大 120%
  const dockedLaptop = client.decideActiveScale(prefs, {
    screenWidth: 1728,
    isExtended: true,
    hasExternalDisplay: true,
    externalNames: ["Studio Display"],
  });
  assert.equal(dockedLaptop.active, true);
  assert.equal(dockedLaptop.scale, 1.2);
  assert.equal(dockedLaptop.reason, "docked-laptop");
  assert.match(dockedLaptop.summary, /Studio Display/);

  // 2. 拔掉外接屏带出门单屏使用（1728px）-> 自动恢复 100% 正常小字
  const portable = client.decideActiveScale(prefs, {
    screenWidth: 1728,
    isExtended: false,
    hasExternalDisplay: false,
    externalNames: [],
  });
  assert.equal(portable.active, false);
  assert.equal(portable.scale, 1);
  assert.equal(portable.reason, "portable-single");

  // 3. 连接 Studio Display 但窗口拖到大屏（2560px）-> 自动恢复 100%
  const onExternal = client.decideActiveScale(prefs, {
    screenWidth: 2560,
    isExtended: true,
    hasExternalDisplay: true,
    externalNames: ["Studio Display"],
  });
  assert.equal(onExternal.active, false);
  assert.equal(onExternal.scale, 1);
  assert.equal(onExternal.reason, "on-external-display");

  // 4. 后端结果未到达前，兜底读取 window.screen.isExtended
  const fallbackExtended = client.decideActiveScale(prefs, {
    screenWidth: 1728,
    isExtended: true,
    hasExternalDisplay: null,
  });
  assert.equal(fallbackExtended.active, true);
  assert.equal(fallbackExtended.scale, 1.2);

  // 5. 手动始终放大与关闭模式
  const always = client.decideActiveScale({ mode: "always", scalePercent: 125 }, {
    screenWidth: 2560,
    hasExternalDisplay: false,
  });
  assert.equal(always.active, true);
  assert.equal(always.scale, 1.25);

  const off = client.decideActiveScale({ mode: "off", scalePercent: 120 }, {
    screenWidth: 1728,
    hasExternalDisplay: true,
  });
  assert.equal(off.active, false);
  assert.equal(off.scale, 1);
});

test("buildTokenOverrideCss: 覆盖全套界面字体令牌与正文增量，且绝不使用 CSS zoom", () => {
  const css = client.buildTokenOverrideCss();
  assert.ok(css.includes('html body[data-dsh-ui-scale-active="1"]'));
  assert.ok(css.includes("--dsw-font-xs-13-font-size: calc(13px * var(--dsh-ui-scale, 1));"));
  assert.ok(css.includes("--dsw-font-s-14-font-size: calc(14px * var(--dsh-ui-scale, 1));"));
  assert.ok(css.includes("--dsw-font-xxs-12-font-size: calc(12px * var(--dsh-ui-scale, 1));"));
  assert.ok(css.includes("--dsh-content-font-delta:"));
  assert.ok(css.includes("--dsh-code-font-delta:"));
  assert.equal(/\bzoom\s*:/i.test(css), false, "禁止使用 CSS zoom 避免弹窗坐标偏移");
});

test("rewritePluginCss: 精准缩放按钮/侧边栏硬编码字号与高度，跳过图标按钮与 keyframes 且幂等", () => {
  const sampleCss = [
    ".htuFrW_trigger{height:28px;padding:0 8px;font-size:13px;line-height:20px;display:flex}",
    ".Kjh-qa_clearButton{width:24px;height:24px;padding:0;display:inline-flex}",
    ".tinyDot{font-size:6px;width:6px;height:6px}",
    ".squareBadge{width:24px;height:24px;font-size:12px}",
    "@media (hover:hover){.row:hover{font-size:14px;min-height:32px}}",
    "@keyframes pulse{0%{font-size:12px}100%{font-size:14px}}",
  ].join("");

  const rewritten = client.rewritePluginCss(sampleCss);
  assert.ok(
    rewritten.includes(
      ".htuFrW_trigger{height:calc(28px * var(--dsh-ui-scale, 1));padding:0 8px;font-size:calc(13px * var(--dsh-ui-scale, 1));line-height:calc(20px * var(--dsh-ui-scale, 1));display:flex}",
    ),
  );
  // 纯图标按钮不变
  assert.ok(rewritten.includes(".Kjh-qa_clearButton{width:24px;height:24px;padding:0;display:inline-flex}"));
  // 极小 6px 小红点不变
  assert.ok(rewritten.includes(".tinyDot{font-size:6px;width:6px;height:6px}"));
  // 正方形文字徽章仅放大字号，不破坏 1:1 宽高
  assert.ok(rewritten.includes(".squareBadge{width:24px;height:24px;font-size:calc(12px * var(--dsh-ui-scale, 1))}"));
  // @media 内部正常改写
  assert.ok(
    rewritten.includes(
      "@media (hover:hover){.row:hover{font-size:calc(14px * var(--dsh-ui-scale, 1));min-height:calc(32px * var(--dsh-ui-scale, 1))}}",
    ),
  );
  // @keyframes 内部不被破坏
  assert.ok(rewritten.includes("@keyframes pulse{0%{font-size:12px}100%{font-size:14px}}"));
  // 幂等验证
  assert.equal(client.rewritePluginCss(rewritten), rewritten);
});

test("端到端 DOM 生命周期: 自动放大 -> 改写插件样式 -> 拔掉外接屏恢复 -> 卸载彻底还原", async () => {
  const headChildren = [];
  const bodyChildren = [];
  const styleById = new Map();
  const bodyAttrs = new Map();
  const rootProps = new Map();
  const bodyProps = new Map();
  const storage = new Map();
  const docListeners = new Map();
  const winListeners = new Map();
  const registeredSlots = [];
  let hostHasExternal = true;
  let screenWidth = 1728;
  let screenExtended = true;

  function makeStyleEl(id, text, dataset = {}) {
    const el = {
      nodeType: 1,
      tagName: "STYLE",
      id: id || "",
      dataset,
      textContent: text,
      isConnected: true,
      remove() {
        this.isConnected = false;
        if (this.id) styleById.delete(this.id);
      },
    };
    return el;
  }

  const origPluginCss = ".htuFrW_trigger{height:28px;font-size:13px;line-height:20px}";
  const existingPluginStyle = makeStyleEl("", origPluginCss, {
    plugin: "@deepseek-ai/dsh-client-ui-model-selection",
    pluginCss: "@deepseek-ai/dsh-client-ui-model-selection/ModelSelect.module.css",
  });
  headChildren.push(existingPluginStyle);

  const documentMock = {
    hidden: false,
    documentElement: {
      style: {
        setProperty(k, v) { rootProps.set(k, v); },
        getPropertyValue(k) { return rootProps.get(k) || ""; },
        getPropertyPriority() { return ""; },
        removeProperty(k) { rootProps.delete(k); },
      },
    },
    body: {
      style: {
        setProperty(k, v) { bodyProps.set(k, v); },
        getPropertyValue(k) { return bodyProps.get(k) || ""; },
        getPropertyPriority() { return ""; },
        removeProperty(k) { bodyProps.delete(k); },
      },
      setAttribute(k, v) { bodyAttrs.set(k, v); },
      getAttribute(k) { return bodyAttrs.get(k); },
      removeAttribute(k) { bodyAttrs.delete(k); },
      appendChild(el) {
        bodyChildren.push(el);
        if (el.id) styleById.set(el.id, el);
      },
    },
    head: {
      appendChild(el) {
        headChildren.push(el);
        if (el.id) styleById.set(el.id, el);
      },
      querySelectorAll(sel) {
        return sel === "style" ? headChildren : [];
      },
    },
    createElement(tag) {
      return {
        nodeType: 1,
        tagName: tag.toUpperCase(),
        id: "",
        dataset: {},
        textContent: "",
        isConnected: true,
        attrs: new Map(),
        setAttribute(k, v) { this.attrs.set(k, v); },
        removeAttribute(k) { this.attrs.delete(k); },
        remove() {
          this.isConnected = false;
          if (this.id) styleById.delete(this.id);
        },
      };
    },
    getElementById(id) {
      return styleById.get(id) || null;
    },
    addEventListener(type, fn) { docListeners.set(type, fn); },
    removeEventListener(type) { docListeners.delete(type); },
  };

  const windowMock = {
    innerWidth: 1728,
    get screen() {
      return {
        width: screenWidth,
        isExtended: screenExtended,
        addEventListener() {},
        removeEventListener() {},
      };
    },
    localStorage: {
      getItem(k) { return storage.has(k) ? storage.get(k) : null; },
      setItem(k, v) { storage.set(k, String(v)); },
    },
    addEventListener(type, fn) { winListeners.set(type, fn); },
    removeEventListener(type) { winListeners.delete(type); },
  };

  let loadedMod = null;
  const code = readFileSync(join(__dir, "client.js"), "utf8");
  const sandbox = {
    window: Object.assign(windowMock, {
      __ModuleLoader__: {
        load(spec) {
          loadedMod = spec.factory(() => ({
            createElement: () => null,
            useState: (init) => [typeof init === "function" ? init() : init, () => {}],
            useEffect: () => {},
          }));
        },
      },
    }),
    document: documentMock,
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    fetch: async () => ({
      ok: true,
      async json() {
        return {
          supported: true,
          hasExternalDisplay: hostHasExternal,
          externalNames: hostHasExternal ? ["Studio Display"] : [],
        };
      },
    }),
    setInterval: () => 1,
    clearInterval: () => {},
    setTimeout: (fn) => { fn(); return 1; },
    clearTimeout: () => {},
    console,
  };

  vm.runInNewContext(code, sandbox, { filename: "client.js" });

  let disposeFn = null;
  const ctx = {
    effect(fn) { disposeFn = fn(); },
    slots: {
      inject(slotName, fn) {
        const res = fn();
        registeredSlots.push({ slotName, res });
        return () => {};
      },
      register(meta, Comp) {
        return { meta, Comp };
      },
    },
  };

  loadedMod.apply(ctx, { enabled: true, mode: "auto-docked", scalePercent: 120 });
  await new Promise((r) => setTimeout(r, 10));

  // 1. 外接 Studio Display 且在 16 寸屏 -> 自动激活 1.2 并改写按钮样式
  assert.equal(bodyAttrs.get("data-dsh-ui-scale-active"), "1");
  assert.equal(rootProps.get("--dsh-ui-scale"), "1.2");
  assert.ok(existingPluginStyle.textContent.includes("calc(13px * var(--dsh-ui-scale, 1))"));
  assert.ok(existingPluginStyle.textContent.includes("calc(28px * var(--dsh-ui-scale, 1))"));
  assert.equal(registeredSlots.length, 1);
  assert.equal(registeredSlots[0].slotName, "settings.general.item");

  // 2. 模拟拔掉 Studio Display 带出门（单屏模式）并触发窗口聚焦 -> 自动恢复 100%
  hostHasExternal = false;
  screenExtended = false;
  winListeners.get("focus")();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(bodyAttrs.get("data-dsh-ui-scale-active"), undefined);
  assert.equal(rootProps.get("--dsh-ui-scale"), "1");

  // 3. 模拟插回 Studio Display 但拖到 5K 大屏（2560px）-> 依然 100%
  hostHasExternal = true;
  screenExtended = true;
  screenWidth = 2560;
  winListeners.get("resize")();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(bodyAttrs.get("data-dsh-ui-scale-active"), undefined);
  assert.equal(rootProps.get("--dsh-ui-scale"), "1");

  // 4. 拖回 16 寸屏（1728px）-> 立刻恢复自动放大 120%
  screenWidth = 1728;
  winListeners.get("resize")();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(bodyAttrs.get("data-dsh-ui-scale-active"), "1");
  assert.equal(rootProps.get("--dsh-ui-scale"), "1.2");

  // 5. 卸载插件 -> 100% 原样恢复原插件 <style> 文本并清理所有注入元素
  assert.equal(typeof disposeFn, "function");
  disposeFn();
  assert.equal(existingPluginStyle.textContent, origPluginCss);
  assert.equal(bodyAttrs.get("data-dsh-ui-scale-active"), undefined);
  assert.equal(rootProps.get("--dsh-ui-scale"), undefined);
  assert.equal(styleById.get("dsh-ui-scale-tokens"), undefined);
});

test("边界钳制: clampPercent / normalizePrefs / normalizeUiScaleConfig 严格拦截空值、布尔与越界值", () => {
  // 空串、null、false、数组等非数字输入不得误触 Number("")===0 而变成 105，必须回退默认 120
  assert.equal(client.clampPercent(""), 120);
  assert.equal(client.clampPercent("   "), 120);
  assert.equal(client.clampPercent(null), 120);
  assert.equal(client.clampPercent(undefined), 120);
  assert.equal(client.clampPercent(false), 120);
  assert.equal(client.clampPercent([]), 120);
  assert.equal(client.clampPercent(NaN), 120);
  assert.equal(client.clampPercent(Infinity), 120);
  // 合法数值越界钳制与 5 步进对齐
  assert.equal(client.clampPercent(-100), 105);
  assert.equal(client.clampPercent(999), 135);
  assert.equal(client.clampPercent(118), 120);
  assert.equal(client.clampPercent(112), 110);

  const prefs1 = client.normalizePrefs({ mode: "bogus", scalePercent: "", smallScreenMaxWidth: 500 });
  assert.deepEqual({ ...prefs1 }, { mode: "auto-docked", scalePercent: 120, smallScreenMaxWidth: 1024 });

  const prefs2 = client.normalizePrefs({ mode: "always", scalePercent: 200, smallScreenMaxWidth: 5000 });
  assert.deepEqual({ ...prefs2 }, { mode: "always", scalePercent: 135, smallScreenMaxWidth: 3000 });

  assert.equal(clampUiScalePercent(""), 120);
  assert.equal(clampUiScalePercent(9999), 135);
  assert.deepEqual(normalizeUiScaleConfig({ mode: "bad", scalePercent: -50, smallScreenMaxWidth: 9999 }), {
    mode: "auto-docked",
    scalePercent: 105,
    smallScreenMaxWidth: 3000,
  });

  // 屏幕宽度未就绪 (<=0) 时不误判为大屏
  const unknownScr = client.decideActiveScale(
    { mode: "auto-docked", scalePercent: 120 },
    { screenWidth: 0, hasExternalDisplay: true, externalNames: ["Studio Display"] },
  );
  assert.equal(unknownScr.active, false);
  assert.equal(unknownScr.reason, "unknown-screen");
});

test("createCachedDisplayProbe: force 模式具备最小冷却窗口与并发合批防风暴", async () => {
  let probeCalls = 0;
  const cachedProbe = createCachedDisplayProbe({
    cacheTtlMs: 1500,
    minForceCooldownMs: 400,
    probeImpl: async () => {
      probeCalls += 1;
      await new Promise((r) => setTimeout(r, 15));
      return {
        supported: true,
        displayCount: 2,
        hasExternalDisplay: true,
        externalNames: ["Studio Display"],
        displays: [],
        source: "mock",
        checkedAt: Date.now(),
      };
    },
  });

  // 并发 5 次 force 探测仅触发 1 次底层 system_profiler 调用
  const results = await Promise.all([
    cachedProbe(true),
    cachedProbe(true),
    cachedProbe(true),
    cachedProbe(true),
    cachedProbe(true),
  ]);
  assert.equal(probeCalls, 1);
  assert.equal(results.every((r) => r.hasExternalDisplay === true), true);

  // 冷却窗口内再次 force 仍复用缓存，不重复拉起子进程
  await cachedProbe(true);
  assert.equal(probeCalls, 1);
});

test("resize 风暴 rAF 合批、DOM 增量零冗余写入、缓存防闪烁与彻底清理", async () => {
  const headChildren = [];
  const styleById = new Map();
  const bodyAttrs = new Map();
  const rootProps = new Map();
  const bodyProps = new Map();
  const storage = new Map();
  const winListeners = new Map();
  let styleQueryCount = 0;
  let rootSetPropCount = 0;
  let fetchCount = 0;

  // 预置 1 分钟前缓存的宿主机探测状态，验证首屏立即可用不闪烁
  storage.set(
    "dsh_ui_scale_host_display_v1",
    JSON.stringify({ hasExternalDisplay: true, externalNames: ["Studio Display"], updatedAt: Date.now() }),
  );

  const origCss = ".btn{height:28px;font-size:13px}";
  headChildren.push({
    nodeType: 1,
    tagName: "STYLE",
    id: "",
    dataset: { plugin: "demo" },
    textContent: origCss,
    isConnected: true,
  });

  const documentMock = {
    hidden: false,
    documentElement: {
      style: {
        setProperty(k, v) {
          rootSetPropCount += 1;
          rootProps.set(k, v);
        },
        getPropertyValue(k) { return rootProps.get(k) || ""; },
        getPropertyPriority() { return ""; },
        removeProperty(k) { rootProps.delete(k); },
      },
    },
    body: {
      style: {
        setProperty(k, v) { bodyProps.set(k, v); },
        getPropertyValue(k) { return bodyProps.get(k) || ""; },
        getPropertyPriority() { return ""; },
        removeProperty(k) { bodyProps.delete(k); },
      },
      setAttribute(k, v) { bodyAttrs.set(k, v); },
      getAttribute(k) { return bodyAttrs.get(k); },
      removeAttribute(k) { bodyAttrs.delete(k); },
      appendChild() {},
    },
    head: {
      appendChild(el) {
        headChildren.push(el);
        if (el.id) styleById.set(el.id, el);
      },
      querySelectorAll(sel) {
        if (sel === "style") styleQueryCount += 1;
        return sel === "style" ? headChildren : [];
      },
    },
    createElement(tag) {
      return {
        nodeType: 1,
        tagName: tag.toUpperCase(),
        id: "",
        dataset: {},
        textContent: "",
        isConnected: true,
        remove() {
          this.isConnected = false;
          if (this.id) styleById.delete(this.id);
        },
      };
    },
    getElementById(id) { return styleById.get(id) || null; },
    addEventListener() {},
    removeEventListener() {},
  };

  let rafSeq = 0;
  const rafQueue = new Map();
  let cancelledRafs = 0;
  const timers = new Map();
  let timerSeq = 0;
  let screenWidth = 1728;

  const windowMock = {
    innerWidth: 1728,
    get screen() {
      return { width: screenWidth, isExtended: true, addEventListener() {}, removeEventListener() {} };
    },
    localStorage: {
      getItem(k) { return storage.has(k) ? storage.get(k) : null; },
      setItem(k, v) { storage.set(k, String(v)); },
    },
    addEventListener(type, fn) { winListeners.set(type, fn); },
    removeEventListener(type) { winListeners.delete(type); },
    requestAnimationFrame(fn) {
      const id = ++rafSeq;
      rafQueue.set(id, fn);
      return id;
    },
    cancelAnimationFrame(id) {
      if (rafQueue.delete(id)) cancelledRafs += 1;
    },
  };

  let loadedMod = null;
  const code = readFileSync(join(__dir, "client.js"), "utf8");
  const sandbox = {
    window: Object.assign(windowMock, {
      __ModuleLoader__: { load(spec) { loadedMod = spec.factory(() => ({})); } },
    }),
    document: documentMock,
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    fetch: async () => {
      fetchCount += 1;
      await new Promise((r) => setTimeout(r, 15));
      return {
        ok: true,
        async json() {
          return { supported: true, hasExternalDisplay: true, externalNames: ["Studio Display"] };
        },
      };
    },
    setInterval: () => 1,
    clearInterval: () => {},
    setTimeout: (fn) => {
      const id = ++timerSeq;
      timers.set(id, fn);
      return id;
    },
    clearTimeout: (id) => { timers.delete(id); },
    AbortController: globalThis.AbortController,
    console,
  };

  vm.runInNewContext(code, sandbox, { filename: "client.js" });

  let disposeFn = null;
  loadedMod.apply({ effect(fn) { disposeFn = fn(); } }, { enabled: true, mode: "auto-docked", scalePercent: 120 });

  // 1. 靠缓存首屏同步即激活 120%，无须等待后端探测即可无闪烁渲染
  assert.equal(bodyAttrs.get("data-dsh-ui-scale-active"), "1");
  assert.equal(rootProps.get("--dsh-ui-scale"), "1.2");
  const initialSetCount = rootSetPropCount;
  const initialQueryCount = styleQueryCount;

  // 2. 等待初始 probe 返回（状态不变），不应重复改写 DOM 样式
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(fetchCount, 1);
  assert.equal(rootSetPropCount, initialSetCount, "决策未变时不得冗余写入 style 属性");
  assert.equal(styleQueryCount, initialQueryCount, "决策未变时不得重复扫描 head <style>");

  // 3. 连续触发 30 次 resize 风暴 -> 仅排队 1 个 rAF 且 debounce 仅保留 1 个待探测定时器
  const resizeHandler = winListeners.get("resize");
  for (let i = 0; i < 30; i++) {
    resizeHandler();
  }
  assert.equal(rafQueue.size, 1, "30 次高频 resize 必须合批为单帧 rAF");
  assert.equal(timers.size, 1, "30 次高频 resize 必须防抖合并为 1 个宿主机探测定时器");

  // 执行该帧 rAF（仍在小屏，状态未变）-> DOM 零多余写入
  for (const [id, fn] of [...rafQueue.entries()]) {
    rafQueue.delete(id);
    fn();
  }
  assert.equal(rootSetPropCount, initialSetCount);

  // 4. 触发 resize 但未等 rAF 执行即卸载 -> 挂起 rAF 必须被 cancelAnimationFrame 清理
  resizeHandler();
  assert.equal(rafQueue.size, 1);
  disposeFn();
  assert.equal(cancelledRafs, 1);
  assert.equal(rafQueue.size, 0);
});

test("第7轮安全攻防：display-state 路由强制 GET、Origin:null/cross-site 拦截与 nosniff 响应头", async () => {
  assert.equal(isAllowedOrigin({ headers: { origin: "null" } }), false);
  assert.equal(isAllowedOrigin({ headers: { "sec-fetch-site": "cross-site" } }), false);
  assert.equal(isAllowedOrigin({ headers: { origin: "https://evil.example" } }), false);
  assert.equal(isAllowedOrigin({ headers: { origin: "http://127.0.0.1:4200" } }), true);
  assert.equal(isAllowedOrigin({ headers: { origin: "dsh-app://app" } }), true);

  const makeRes = () => {
    let status = 0;
    let headers = {};
    let body = "";
    return {
      writeHead(code, h) { status = code; headers = h || {}; },
      end(chunk) { body = String(chunk || ""); },
      get status() { return status; },
      get headers() { return headers; },
      get body() { return body; },
    };
  };

  // 非 GET 方法拒绝 405
  const r405 = makeRes();
  await handleDisplayStateRequest(
    { method: "POST", url: "/plugins/ui-scale/display-state", headers: {} },
    r405,
    { readDisplayState: async () => ({ supported: true }) },
  );
  assert.equal(r405.status, 405);
  assert.equal(r405.headers["X-Content-Type-Options"], "nosniff");

  // Origin: null 与 cross-site 拒绝 403
  const rNull = makeRes();
  await handleDisplayStateRequest(
    { method: "GET", url: "/plugins/ui-scale/display-state", headers: { origin: "null" } },
    rNull,
    { readDisplayState: async () => ({ supported: true }) },
  );
  assert.equal(rNull.status, 403);
  assert.equal(rNull.headers["X-Content-Type-Options"], "nosniff");

  const rCross = makeRes();
  await handleDisplayStateRequest(
    { method: "GET", url: "/plugins/ui-scale/display-state", headers: { "sec-fetch-site": "cross-site" } },
    rCross,
    { readDisplayState: async () => ({ supported: true }) },
  );
  assert.equal(rCross.status, 403);

  // 正常同源 GET 放行并返回 nosniff
  const rOk = makeRes();
  await handleDisplayStateRequest(
    { method: "GET", url: "/plugins/ui-scale/display-state", headers: { origin: "http://127.0.0.1:4200" } },
    rOk,
    { readDisplayState: async () => ({ supported: true, hasExternalDisplay: false }), defaults: { mode: "auto-docked" } },
  );
  assert.equal(rOk.status, 200);
  assert.equal(rOk.headers["X-Content-Type-Options"], "nosniff");
  assert.equal(JSON.parse(rOk.body).supported, true);
});

test("rewritePluginCss: 声明级 --dsh-ui-scale 幂等硬守卫与混合声明安全改写", () => {
  const mixedCss = [
    ".already{font-size:calc(13px * var(--dsh-ui-scale, 1));line-height:calc(20px * var(--dsh-ui-scale, 1));height:calc(28px * var(--dsh-ui-scale, 1))}",
    ".customVar{font-size:var(--dsh-ui-scale-base, 14px);line-height:20px}",
    ".partial{font-size:calc(13px * var(--dsh-ui-scale, 1));line-height:22px;height:28px}",
    ".commented{font-size:13px /* --dsh-ui-scale */;line-height:18px}",
    '.svgBg{background-image:url("data:image/svg+xml;utf8,<svg/>");font-size:14px !important;line-height:20px !important}',
    ".fresh{font-size:12px; /* note */ height:26px}",
  ].join("");

  const once = client.rewritePluginCss(mixedCss);
  const twice = client.rewritePluginCss(once);

  // 双倍调用严格幂等
  assert.equal(twice, once);
  // 已含 --dsh-ui-scale 的声明绝不被二次包裹
  assert.ok(
    once.includes(
      ".already{font-size:calc(13px * var(--dsh-ui-scale, 1));line-height:calc(20px * var(--dsh-ui-scale, 1));height:calc(28px * var(--dsh-ui-scale, 1))}",
    ),
  );
  assert.ok(once.includes(".customVar{font-size:var(--dsh-ui-scale-base, 14px);line-height:calc(20px * var(--dsh-ui-scale, 1))}"));
  // 混合块中已缩放的 font-size 跳过，未缩放的 line-height 正常改写；未发生新 font-size 改写时不动 height
  assert.ok(
    once.includes(".partial{font-size:calc(13px * var(--dsh-ui-scale, 1));line-height:calc(22px * var(--dsh-ui-scale, 1));height:28px}"),
  );
  // 含 --dsh-ui-scale 注释的声明保持原样
  assert.ok(once.includes(".commented{font-size:13px /* --dsh-ui-scale */;line-height:calc(18px * var(--dsh-ui-scale, 1))}"));
  // data URI 内含分号不破坏声明拆分，且支持并保留 !important
  assert.ok(
    once.includes(
      '.svgBg{background-image:url("data:image/svg+xml;utf8,<svg/>");font-size:calc(14px * var(--dsh-ui-scale, 1)) !important;line-height:calc(20px * var(--dsh-ui-scale, 1)) !important}',
    ),
  );
  // 声明前带块注释仍能正常缩放
  assert.ok(
    once.includes(".fresh{font-size:calc(12px * var(--dsh-ui-scale, 1)); /* note */ height:calc(26px * var(--dsh-ui-scale, 1))}"),
  );
});

test("isTargetPluginStyle: 覆盖全部自研插件并明确排除全屏动态主题背景层", () => {
  const matchedIds = [
    "dsh-finder-reveal-style",
    "dsh-better-sidebar",
    "dsh-go-effort-style",
    "dsh-agy-link-style",
    "dsh-banana-canvas-style",
    "dsh-image-video-canvas-style",
    "dsh-screenshot-style",
    "dsh-compact-layout-style",
    "dsh-focus-summon-style",
    "dsh-task-notify-style",
    "dsh-omni-link-style",
    "dsh-project-hub-style",
    "dsh-live-theme-ui-style",
  ];
  for (const id of matchedIds) {
    assert.equal(
      client.isTargetPluginStyle({ tagName: "STYLE", id, dataset: {} }),
      true,
      `预期命中自研插件样式 id=${id}`,
    );
  }

  const excludedCases = [
    { tagName: "STYLE", id: "dsh-ui-scale-tokens", dataset: {} },
    { tagName: "STYLE", id: "dsh-ui-scale-ui", dataset: {} },
    { tagName: "STYLE", id: "dsh-live-theme-base-style", dataset: {} },
    { tagName: "STYLE", id: "dsh-live-theme-active-style", dataset: {} },
    // 即使背景层带有 data-plugin 属性也必须排除
    { tagName: "STYLE", id: "dsh-live-theme-base-style", dataset: { plugin: "dsh-live-theme" } },
    { tagName: "STYLE", id: "dsh-live-theme-active-style", dataset: { plugin: "dsh-live-theme", pluginCss: "theme.css" } },
    { tagName: "STYLE", id: "unrelated-style", dataset: {} },
    { tagName: "DIV", id: "dsh-screenshot-style", dataset: {} },
  ];
  for (const el of excludedCases) {
    assert.equal(
      client.isTargetPluginStyle(el),
      false,
      `预期排除非目标样式 id=${el.id}`,
    );
  }
});

test("动态更新 <style> 内容: 按新基线重算、不触发 MutationObserver 自激死循环且卸载可恢复", () => {
  const headChildren = [];
  const styleById = new Map();
  const bodyAttrs = new Map();
  const rootProps = new Map();
  const bodyProps = new Map();
  let observerCb = null;
  let textWrites = 0;

  function makeReactiveStyle(id, initialText) {
    let val = initialText;
    return {
      nodeType: 1,
      tagName: "STYLE",
      id,
      dataset: {},
      isConnected: true,
      get textContent() { return val; },
      set textContent(next) {
        textWrites += 1;
        val = next;
      },
      remove() {
        this.isConnected = false;
        if (this.id) styleById.delete(this.id);
      },
    };
  }

  const uiStyle = makeReactiveStyle("dsh-live-theme-ui-style", ".panel{font-size:13px}");
  const baseStyle = makeReactiveStyle("dsh-live-theme-base-style", ".bg{font-size:13px}");
  headChildren.push(uiStyle, baseStyle);

  const documentMock = {
    hidden: false,
    documentElement: {
      style: {
        setProperty(k, v) { rootProps.set(k, v); },
        getPropertyValue(k) { return rootProps.get(k) || ""; },
        getPropertyPriority() { return ""; },
        removeProperty(k) { rootProps.delete(k); },
      },
    },
    body: {
      style: {
        setProperty(k, v) { bodyProps.set(k, v); },
        getPropertyValue(k) { return bodyProps.get(k) || ""; },
        getPropertyPriority() { return ""; },
        removeProperty(k) { bodyProps.delete(k); },
      },
      setAttribute(k, v) { bodyAttrs.set(k, v); },
      getAttribute(k) { return bodyAttrs.get(k); },
      removeAttribute(k) { bodyAttrs.delete(k); },
      appendChild() {},
    },
    head: {
      appendChild(el) {
        headChildren.push(el);
        if (el.id) styleById.set(el.id, el);
      },
      querySelectorAll(sel) { return sel === "style" ? headChildren : []; },
    },
    createElement(tag) {
      return {
        nodeType: 1,
        tagName: tag.toUpperCase(),
        id: "",
        dataset: {},
        textContent: "",
        isConnected: true,
        remove() {
          this.isConnected = false;
          if (this.id) styleById.delete(this.id);
        },
      };
    },
    getElementById(id) { return styleById.get(id) || null; },
    addEventListener() {},
    removeEventListener() {},
  };

  let loadedMod = null;
  const code = readFileSync(join(__dir, "client.js"), "utf8");
  const sandbox = {
    window: {
      innerWidth: 1728,
      screen: { width: 1728, isExtended: true, addEventListener() {}, removeEventListener() {} },
      localStorage: { getItem: () => null, setItem: () => {} },
      addEventListener() {},
      removeEventListener() {},
      __ModuleLoader__: {
        load(spec) {
          loadedMod = spec.factory(() => ({}));
        },
      },
    },
    document: documentMock,
    MutationObserver: class {
      constructor(cb) { observerCb = cb; }
      observe() {}
      disconnect() {}
    },
    fetch: async () => ({ ok: false }),
    setInterval: () => 1,
    clearInterval: () => {},
    setTimeout: () => 1,
    clearTimeout: () => {},
    console,
  };

  vm.runInNewContext(code, sandbox, { filename: "client.js" });
  let disposeFn = null;
  loadedMod.apply({ effect(fn) { disposeFn = fn(); } }, { enabled: true, mode: "always", scalePercent: 120 });

  // 1. 仅缩放 UI 面板样式，排除全屏背景样式
  assert.equal(uiStyle.textContent, ".panel{font-size:calc(13px * var(--dsh-ui-scale, 1))}");
  assert.equal(baseStyle.textContent, ".bg{font-size:13px}");
  const writesAfterInit = textWrites;

  // 2. 模拟 MutationObserver 异步通知自身写入 -> 必须零额外写入，无自激死循环
  for (let i = 0; i < 5; i++) {
    observerCb([{ type: "childList", target: uiStyle, addedNodes: [], removedNodes: [] }]);
  }
  assert.equal(textWrites, writesAfterInit);

  // 3. 模拟插件自身动态更新内容（含已缩放规则 + 新增未缩放规则）-> 基于新基线重算
  const dynamicBaseline = ".panel{font-size:calc(13px * var(--dsh-ui-scale, 1))}.sub{font-size:15px}";
  uiStyle.textContent = dynamicBaseline;
  const writesAfterPluginUpdate = textWrites;

  observerCb([{ type: "childList", target: uiStyle, addedNodes: [], removedNodes: [] }]);
  assert.equal(textWrites, writesAfterPluginUpdate + 1);
  assert.equal(
    uiStyle.textContent,
    ".panel{font-size:calc(13px * var(--dsh-ui-scale, 1))}.sub{font-size:calc(15px * var(--dsh-ui-scale, 1))}",
  );

  // 4. 再次触发 MutationObserver -> 立即命中已写入值守卫，不自激
  const writesAfterRescale = textWrites;
  observerCb([{ type: "childList", target: uiStyle, addedNodes: [], removedNodes: [] }]);
  assert.equal(textWrites, writesAfterRescale);

  // 5. 卸载插件 -> 恢复为最近一次动态基线
  disposeFn();
  assert.equal(uiStyle.textContent, dynamicBaseline);
  assert.equal(baseStyle.textContent, ".bg{font-size:13px}");
});

