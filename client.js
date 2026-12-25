window.__ModuleLoader__.load({
  id: "dsh-ui-zoom-bslab",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

    const name = "dsh-ui-zoom-bslab";
    const inject = ["slots"];

    const STORAGE_KEY = "dsh_ui_scale_prefs_v1";
    const HOST_DISPLAY_CACHE_KEY = "dsh_ui_scale_host_display_v1";
    const HOST_DISPLAY_CACHE_TTL_MS = 5 * 60 * 1000;
    const TOKEN_STYLE_ID = "dsh-ui-scale-tokens";
    const UI_STYLE_ID = "dsh-ui-scale-ui";
    const TOAST_ID = "dsh-ui-scale-toast";
    const BODY_ACTIVE_ATTR = "data-dsh-ui-scale-active";
    const MIN_PERCENT = 105;
    const MAX_PERCENT = 135;
    const STEP_PERCENT = 5;
    const MIN_SMALL_SCREEN_WIDTH = 1024;
    const MAX_SMALL_SCREEN_WIDTH = 3000;
    const DEFAULT_PREFS = Object.freeze({
      mode: "auto-docked",
      scalePercent: 120,
      smallScreenMaxWidth: 1920,
    });

    const UI_FONT_GROUPS = [
      { key: "xl-24", weight: 600, size: 24, line: 32 },
      { key: "l-20", weight: 500, size: 20, line: 28 },
      { key: "m-18", weight: 500, size: 16, line: 28 },
      { key: "base-16", weight: 400, size: 16, line: 24 },
      { key: "base-strong-16", weight: 500, size: 16, line: 24 },
      { key: "s-14", weight: 400, size: 14, line: 22 },
      { key: "s-strong-14", weight: 500, size: 14, line: 22 },
      { key: "xs-13", weight: 400, size: 13, line: 20 },
      { key: "xs-strong-13", weight: 500, size: 13, line: 20 },
      { key: "xxs-12", weight: 400, size: 12, line: 18 },
      { key: "xxs-strong-12", weight: 500, size: 12, line: 18 },
      { key: "xxxs-11", weight: 400, size: 11, line: 14 },
      { key: "xxxs-strong-11", weight: 500, size: 11, line: 14 },
    ];

    function isBlankOrNonNumeric(raw) {
      return (
        raw === null ||
        raw === undefined ||
        typeof raw === "boolean" ||
        typeof raw === "object" ||
        (typeof raw === "string" && raw.trim() === "")
      );
    }

    function clampPercent(raw) {
      if (isBlankOrNonNumeric(raw)) return DEFAULT_PREFS.scalePercent;
      const n = Math.round(Number(raw));
      if (!Number.isFinite(n)) return DEFAULT_PREFS.scalePercent;
      const snapped = Math.round(n / STEP_PERCENT) * STEP_PERCENT;
      return Math.min(MAX_PERCENT, Math.max(MIN_PERCENT, snapped));
    }

    function normalizePrefs(raw) {
      const mode =
        raw?.mode === "always" || raw?.mode === "off" || raw?.mode === "auto-docked"
          ? raw.mode
          : DEFAULT_PREFS.mode;
      const scalePercent = clampPercent(raw?.scalePercent);
      let smallScreenMaxWidth = DEFAULT_PREFS.smallScreenMaxWidth;
      if (!isBlankOrNonNumeric(raw?.smallScreenMaxWidth)) {
        const maxW = Number(raw.smallScreenMaxWidth);
        if (Number.isFinite(maxW) && maxW > 0) {
          smallScreenMaxWidth = Math.min(
            MAX_SMALL_SCREEN_WIDTH,
            Math.max(MIN_SMALL_SCREEN_WIDTH, Math.round(maxW)),
          );
        }
      }
      return { mode, scalePercent, smallScreenMaxWidth };
    }

    /**
     * 核心三态决策：
     * - auto-docked（默认）：仅当连接了外接显示器（如 Studio Display）且当前位于笔记本小屏时自动放大；
     *   拔掉外接屏单屏便携使用、或窗口拖到外接大屏时，均自动恢复 100% 正常字号。
     * - always：始终放大。
     * - off：关闭，恢复 100% 原始样式。
     */
    function decideActiveScale(prefsInput, envInput = {}) {
      const prefs = normalizePrefs(prefsInput);
      const rawScreenWidth = Number(envInput.screenWidth);
      const screenWidth = Number.isFinite(rawScreenWidth) && rawScreenWidth > 0 ? rawScreenWidth : 0;
      const hasExternalFromHost =
        typeof envInput.hasExternalDisplay === "boolean" ? envInput.hasExternalDisplay : null;
      const isExtended =
        typeof envInput.isExtended === "boolean" ? envInput.isExtended : null;
      const externalNames = Array.isArray(envInput.externalNames)
        ? envInput.externalNames.filter(Boolean)
        : [];
      const extLabel = externalNames.length > 0 ? externalNames.join(" / ") : "外接显示器";

      if (prefs.mode === "off") {
        return {
          active: false,
          scale: 1,
          percent: 100,
          reason: "off",
          summary: "已关闭 · 正常字号 100%",
        };
      }

      if (prefs.mode === "always") {
        return {
          active: true,
          scale: prefs.scalePercent / 100,
          percent: prefs.scalePercent,
          reason: "always",
          summary: `始终放大 · 当前 ${prefs.scalePercent}%`,
        };
      }

      const hasExternal = hasExternalFromHost !== null ? hasExternalFromHost : isExtended === true;

      if (!hasExternal) {
        return {
          active: false,
          scale: 1,
          percent: 100,
          reason: "portable-single",
          summary: `便携单屏模式（未连外接屏）· 正常字号 100%`,
        };
      }

      if (screenWidth <= 0) {
        return {
          active: false,
          scale: 1,
          percent: 100,
          reason: "unknown-screen",
          summary: `已连接 ${extLabel} · 等待屏幕尺寸就绪，暂持 100%`,
        };
      }

      const isSmallScreen = screenWidth <= prefs.smallScreenMaxWidth;
      if (!isSmallScreen) {
        return {
          active: false,
          scale: 1,
          percent: 100,
          reason: "on-external-display",
          summary: `已连接 ${extLabel} · 当前位于大屏，保持正常字号 100%`,
        };
      }

      return {
        active: true,
        scale: prefs.scalePercent / 100,
        percent: prefs.scalePercent,
        reason: "docked-laptop",
        summary: `已连接 ${extLabel} · 笔记本副屏已自动放大 ${prefs.scalePercent}%`,
      };
    }

    /**
     * 生成高优先级 CSS 令牌覆盖表（仅在 body[data-dsh-ui-scale-active="1"] 时生效）。
     * 绝不使用 CSS zoom，彻底避免右键菜单 / 弹出层坐标偏移。
     */
    function buildTokenOverrideCss() {
      const tokenLines = [];
      for (const g of UI_FONT_GROUPS) {
        const weightPrefix = g.weight === 400 ? "" : `${g.weight} `;
        const sizeExpr = `calc(${g.size}px * var(--dsh-ui-scale, 1))`;
        const lineExpr = `calc(${g.line}px * var(--dsh-ui-scale, 1))`;
        tokenLines.push(`  --dsw-font-${g.key}-font-size: ${sizeExpr};`);
        tokenLines.push(`  --dsw-font-${g.key}-line-height: ${lineExpr};`);
        tokenLines.push(
          `  --dsw-font-${g.key}: ${weightPrefix}${sizeExpr}/${lineExpr} var(--dsw-font-family);`,
        );
      }
      // 同步联动对话正文、次级正文与代码增量，同时保留用户用 Command + = 微调的基线
      tokenLines.push(
        `  --dsh-content-font-delta: calc(var(--dsh-content-font-size, 14px) * var(--dsh-ui-scale, 1) - 14px);`,
      );
      tokenLines.push(
        `  --dsh-content-font-size-secondary: calc(min(calc(var(--dsh-content-font-size, 14px) - 1px), max(13px, calc(var(--dsh-content-font-size, 14px) - 2px))) * var(--dsh-ui-scale, 1));`,
      );
      tokenLines.push(
        `  --dsh-content-font-delta-secondary: calc(var(--dsh-content-font-size-secondary) - 13px);`,
      );
      tokenLines.push(
        `  --dsh-code-font-delta: calc(var(--dsh-code-font-size, 11px) * var(--dsh-ui-scale, 1) - 11px);`,
      );

      return `html body[${BODY_ACTIVE_ATTR}="1"] {\n${tokenLines.join("\n")}\n}\n`;
    }

    function buildSettingsUiCss() {
      return `
.dus-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 14px 0;
  border-bottom: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.16));
}
.dus-meta {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  flex: 1;
}
.dus-title {
  color: var(--dsw-alias-label-primary, inherit);
  font-size: var(--dsw-font-s-14-font-size, 14px);
  line-height: var(--dsw-font-s-14-line-height, 22px);
  font-weight: 500;
}
.dus-desc {
  color: var(--dsw-alias-label-secondary, rgba(127, 127, 127, 0.9));
  font-size: var(--dsw-font-xxs-12-font-size, 12px);
  line-height: var(--dsw-font-xxs-12-line-height, 18px);
}
.dus-status {
  color: var(--dsw-alias-state-business-primary, #3b82f6);
  font-size: var(--dsw-font-xxs-12-font-size, 12px);
  line-height: var(--dsw-font-xxs-12-line-height, 18px);
}
.dus-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  justify-content: flex-end;
  flex-shrink: 0;
}
.dus-seg {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  border-radius: var(--dsw-radius-md, 8px);
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.12));
  gap: 2px;
}
.dus-seg-btn {
  border: none;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  padding: 4px 9px;
  border-radius: calc(var(--dsw-radius-md, 8px) - 2px);
  cursor: pointer;
  font-size: var(--dsw-font-xxs-12-font-size, 12px);
  line-height: var(--dsw-font-xxs-12-line-height, 18px);
  transition: background 0.12s ease, color 0.12s ease;
  white-space: nowrap;
}
.dus-seg-btn:hover {
  color: var(--dsw-alias-label-primary, inherit);
}
.dus-seg-btn[data-active="1"] {
  background: var(--dsw-alias-bg-elevated, var(--dsw-alias-bg-base, #fff));
  color: var(--dsw-alias-label-primary, inherit);
  font-weight: 500;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}
.dus-stepper {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: var(--dsw-radius-md, 8px);
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.22));
  background: var(--dsw-alias-bg-base, transparent);
}
.dus-step-btn {
  border: none;
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
  width: 24px;
  height: 24px;
  border-radius: 6px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
  line-height: 1;
}
.dus-step-btn:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.14));
}
.dus-step-btn:disabled {
  opacity: 0.35;
  cursor: default;
}
.dus-step-val {
  min-width: 44px;
  text-align: center;
  font-variant-numeric: tabular-nums;
  font-size: var(--dsw-font-xs-13-font-size, 13px);
  line-height: var(--dsw-font-xs-13-line-height, 20px);
  color: var(--dsw-alias-label-primary, inherit);
}
#${TOAST_ID} {
  position: fixed;
  right: 20px;
  bottom: 20px;
  z-index: 2147483646;
  padding: 8px 14px;
  border-radius: 10px;
  background: rgba(24, 24, 28, 0.92);
  color: #f4f4f5;
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
  font-size: 13px;
  line-height: 18px;
  pointer-events: none;
  opacity: 0;
  transform: translateY(6px);
  transition: opacity 0.16s ease, transform 0.16s ease;
}
#${TOAST_ID}[data-show="1"] {
  opacity: 1;
  transform: translateY(0);
}
`;
    }

    function containsUiScale(text) {
      return typeof text === "string" && text.includes("--dsh-ui-scale");
    }

    /**
     * 按顶层分号拆分 CSS 声明块，跳过字符串、注释与括号内的分号。
     * 返回包含分隔符的片段列表，便于原样拼回并做声明级幂等守卫。
     */
    function splitDeclarations(blockText) {
      const parts = [];
      let start = 0;
      let inStr = "";
      let parenDepth = 0;
      const len = blockText.length;
      for (let i = 0; i < len; i += 1) {
        const ch = blockText[i];
        if (inStr) {
          if (ch === "\\" && i + 1 < len) {
            i += 1;
            continue;
          }
          if (ch === inStr) inStr = "";
          continue;
        }
        if (ch === '"' || ch === "'") {
          inStr = ch;
          continue;
        }
        if (ch === "/" && blockText[i + 1] === "*") {
          const end = blockText.indexOf("*/", i + 2);
          i = end === -1 ? len : end + 1;
          continue;
        }
        if (ch === "(") {
          parenDepth += 1;
          continue;
        }
        if (ch === ")" && parenDepth > 0) {
          parenDepth -= 1;
          continue;
        }
        if (ch === ";" && parenDepth === 0) {
          parts.push({ decl: blockText.slice(start, i), sep: ";" });
          start = i + 1;
        }
      }
      if (start < len || parts.length === 0) {
        parts.push({ decl: blockText.slice(start), sep: "" });
      }
      return parts;
    }

    function rewriteDeclarationBlock(blockText) {
      if (typeof blockText !== "string" || !blockText) return blockText;

      const parts = splitDeclarations(blockText);
      let hasFontSizeRewritten = false;
      let fixedWidth = null;

      for (const part of parts) {
        if (containsUiScale(part.decl)) continue;
        const widthMatch = part.decl.match(/(?:^|\s)width\s*:\s*(\d+(?:\.\d+)?)px(?=\s*(?:!important)?\s*$)/i);
        if (widthMatch) {
          const w = Number(widthMatch[1]);
          if (Number.isFinite(w)) fixedWidth = w;
        }
      }

      for (const part of parts) {
        // 声明级幂等硬守卫：已含 --dsh-ui-scale 的声明绝不二次改写
        if (containsUiScale(part.decl)) continue;

        let nextDecl = part.decl.replace(
          /(^\s*(?:\/\*[\s\S]*?\*\/\s*)*)(font-size)\s*:\s*(\d+(?:\.\d+)?)px(?=\s*(?:!important)?\s*$)/i,
          (match, lead, prop, numStr) => {
            if (containsUiScale(match)) return match;
            const n = Number(numStr);
            if (!Number.isFinite(n) || n < 9 || n > 24) return match;
            hasFontSizeRewritten = true;
            return `${lead}${prop}:calc(${numStr}px * var(--dsh-ui-scale, 1))`;
          },
        );

        nextDecl = nextDecl.replace(
          /(^\s*(?:\/\*[\s\S]*?\*\/\s*)*)(line-height)\s*:\s*(\d+(?:\.\d+)?)px(?=\s*(?:!important)?\s*$)/i,
          (match, lead, prop, numStr) => {
            if (containsUiScale(match)) return match;
            const n = Number(numStr);
            if (!Number.isFinite(n) || n < 12 || n > 36) return match;
            return `${lead}${prop}:calc(${numStr}px * var(--dsh-ui-scale, 1))`;
          },
        );

        part.decl = nextDecl;
      }

      if (hasFontSizeRewritten) {
        // 仅当同一声明块包含文字字号且非固定宽高正方形图标按钮时，同步放宽紧凑高度防裁切
        for (const part of parts) {
          if (containsUiScale(part.decl)) continue;
          part.decl = part.decl.replace(
            /(^\s*(?:\/\*[\s\S]*?\*\/\s*)*)(min-height|height)\s*:\s*(\d+(?:\.\d+)?)px(?=\s*(?:!important)?\s*$)/i,
            (match, lead, prop, numStr) => {
              if (containsUiScale(match)) return match;
              const h = Number(numStr);
              if (!Number.isFinite(h) || h < 20 || h > 44) return match;
              if (prop.toLowerCase() === "height" && fixedWidth !== null && Math.abs(fixedWidth - h) < 0.01) {
                return match;
              }
              return `${lead}${prop}:calc(${numStr}px * var(--dsh-ui-scale, 1))`;
            },
          );
        }
      }

      return parts.map((p) => `${p.decl}${p.sep}`).join("");
    }

    /**
     * 对插件注入的 CSS 文本做块级安全改写：
     * - 仅改写最内层声明块（跳过 @keyframes），不破坏嵌套的 @media / @supports
     * - 幂等：已含 --dsh-ui-scale 的不重复包裹
     */
    function rewritePluginCss(cssText) {
      if (typeof cssText !== "string" || !cssText) return cssText;
      if (!cssText.includes("font-size") && !cssText.includes("line-height")) return cssText;

      let result = "";
      let i = 0;
      const len = cssText.length;
      let inKeyframesDepth = 0;
      let braceDepth = 0;

      while (i < len) {
        const ch = cssText[i];
        if (ch === "/" && cssText[i + 1] === "*") {
          const end = cssText.indexOf("*/", i + 2);
          if (end === -1) {
            result += cssText.slice(i);
            break;
          }
          result += cssText.slice(i, end + 2);
          i = end + 2;
          continue;
        }
        if (ch === "@" && /^@(?:-webkit-)?keyframes\b/i.test(cssText.slice(i, i + 24))) {
          const openIdx = cssText.indexOf("{", i);
          if (openIdx === -1) {
            result += cssText.slice(i);
            break;
          }
          result += cssText.slice(i, openIdx + 1);
          braceDepth += 1;
          if (inKeyframesDepth === 0) inKeyframesDepth = braceDepth;
          i = openIdx + 1;
          continue;
        }
        if (ch === "{") {
          braceDepth += 1;
          if (inKeyframesDepth > 0) {
            result += "{";
            i += 1;
            continue;
          }
          // 找到对应的配对 '}'，如果内部没有嵌套 '{'，说明是叶子声明块
          let j = i + 1;
          let hasNestedBrace = false;
          let inStr = "";
          while (j < len) {
            const c = cssText[j];
            if (inStr) {
              if (c === "\\" && j + 1 < len) {
                j += 2;
                continue;
              }
              if (c === inStr) inStr = "";
              j += 1;
              continue;
            }
            if (c === '"' || c === "'") {
              inStr = c;
              j += 1;
              continue;
            }
            if (c === "/" && cssText[j + 1] === "*") {
              const ce = cssText.indexOf("*/", j + 2);
              j = ce === -1 ? len : ce + 2;
              continue;
            }
            if (c === "{") {
              hasNestedBrace = true;
              break;
            }
            if (c === "}") {
              break;
            }
            j += 1;
          }
          if (!hasNestedBrace && j < len && cssText[j] === "}") {
            const inner = cssText.slice(i + 1, j);
            const rewritten = rewriteDeclarationBlock(inner);
            result += `{${rewritten}}`;
            braceDepth -= 1;
            i = j + 1;
            continue;
          }
          result += "{";
          i += 1;
          continue;
        }
        if (ch === "}") {
          if (inKeyframesDepth > 0 && braceDepth === inKeyframesDepth) {
            inKeyframesDepth = 0;
          }
          braceDepth = Math.max(0, braceDepth - 1);
          result += "}";
          i += 1;
          continue;
        }
        result += ch;
        i += 1;
      }

      return result;
    }

    const EXCLUDED_PLUGIN_STYLE_ID_RE = /^dsh-live-theme-(?:base|active)-style\b/i;
    const TARGET_PLUGIN_STYLE_ID_RE =
      /^(dsh-finder-reveal|dsh-better-sidebar|dsh-go-effort|dsh-agy-link|dsh-banana-canvas|dsh-image-video-canvas|dsh-screenshot|dsh-compact-layout|dsh-focus-summon|dsh-task-notify|dsh-omni-link|dsh-project-hub|dsh-live-theme-ui-style)/i;

    function isTargetPluginStyle(styleEl) {
      if (!styleEl || styleEl.tagName !== "STYLE") return false;
      const id = typeof styleEl.id === "string" ? styleEl.id : "";
      if (id === TOKEN_STYLE_ID || id === UI_STYLE_ID) return false;
      // 明确排除全屏动态主题背景层，避免破坏全屏 SVG 背景坐标
      if (id && EXCLUDED_PLUGIN_STYLE_ID_RE.test(id)) return false;
      const pluginCss = styleEl.dataset?.pluginCss || "";
      const pluginName = styleEl.dataset?.plugin || "";
      if (pluginCss) {
        // 跳过代码语法高亮纯配色表和正文基线表（正文已通过令牌增量统一处理）
        if (pluginCss.includes("shiki.css") || pluginCss.includes("gradient-shadow-text.css")) {
          return false;
        }
        return true;
      }
      if (pluginName) return true;
      // 兼容桌面共存的自研插件注入的样式
      if (id && TARGET_PLUGIN_STYLE_ID_RE.test(id)) {
        return true;
      }
      return false;
    }

    function loadStoredPrefs() {
      try {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (!raw) return null;
        return normalizePrefs(JSON.parse(raw));
      } catch {
        return null;
      }
    }

    function saveStoredPrefs(prefs) {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(normalizePrefs(prefs)));
      } catch {}
    }

    function loadCachedHostDisplayState() {
      try {
        const raw = window.localStorage.getItem(HOST_DISPLAY_CACHE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed.hasExternalDisplay !== "boolean") return null;
        if (!Number.isFinite(parsed.updatedAt) || Date.now() - parsed.updatedAt > HOST_DISPLAY_CACHE_TTL_MS) {
          return null;
        }
        return {
          hasExternalDisplay: parsed.hasExternalDisplay,
          externalNames: Array.isArray(parsed.externalNames) ? parsed.externalNames.filter(Boolean) : [],
        };
      } catch {
        return null;
      }
    }

    function saveCachedHostDisplayState(state) {
      try {
        if (!state || typeof state.hasExternalDisplay !== "boolean") return;
        window.localStorage.setItem(
          HOST_DISPLAY_CACHE_KEY,
          JSON.stringify({
            hasExternalDisplay: state.hasExternalDisplay,
            externalNames: Array.isArray(state.externalNames) ? state.externalNames.filter(Boolean) : [],
            updatedAt: Date.now(),
          }),
        );
      } catch {}
    }

    let activeInstanceDispose = null;

    function apply(ctx, config = {}) {
      if (config?.enabled === false) return;

      const install = () => {
        if (typeof activeInstanceDispose === "function") {
          try {
            activeInstanceDispose();
          } catch {}
          activeInstanceDispose = null;
        }

        const initialDefaults = normalizePrefs({
          mode: config?.mode,
          scalePercent: config?.scalePercent,
          smallScreenMaxWidth: config?.smallScreenMaxWidth,
        });
        let prefs = loadStoredPrefs() || initialDefaults;
        let hostDisplayState = loadCachedHostDisplayState() || {
          hasExternalDisplay: null,
          externalNames: [],
        };
        const fallbackDisplayState = () => {
          const extended = window.screen?.isExtended;
          if (typeof extended === "boolean") {
            return { hasExternalDisplay: extended, externalNames: extended ? hostDisplayState.externalNames || [] : [] };
          }
          if (hostDisplayState.hasExternalDisplay === true) return hostDisplayState;
          return { hasExternalDisplay: false, externalNames: [] };
        };
        let lastDecision = null;
        let lastAppliedDomKey = null;
        let toastTimer = null;
        let pollTimer = null;
        let hostDebounceTimer = null;
        let resizeRafId = null;
        let resizeFallbackTimer = null;
        let lastHostProbeAt = 0;
        let probeSeq = 0;
        let inflightProbe = null;
        let pendingForceProbe = false;
        const readInlineScale = (element) => ({
          value: typeof element?.style?.getPropertyValue === "function" ? element.style.getPropertyValue("--dsh-ui-scale") : element?.style?.["--dsh-ui-scale"] || "",
          priority: typeof element?.style?.getPropertyPriority === "function" ? element.style.getPropertyPriority("--dsh-ui-scale") : "",
        });
        const rootScaleOriginal = readInlineScale(document.documentElement);
        const bodyScaleOriginal = readInlineScale(document.body);
        let ownedScaleValue = null;
        let probeAbortCtrl = null;
        let disposed = false;
        let patchingStyle = false;

        const listeners = new Set();
        const patchedStyles = new Map();

        function notify() {
          const snapshot = getSnapshot();
          for (const fn of [...listeners]) {
            try {
              fn(snapshot);
            } catch {}
          }
        }

        function readScreenEnv() {
          const scr = window.screen || {};
          const scrW = Number(scr.width);
          const winW = Number(window.innerWidth);
          const screenWidth =
            Number.isFinite(scrW) && scrW > 0
              ? scrW
              : Number.isFinite(winW) && winW > 0
                ? winW
                : 0;
          const isExtended = typeof scr.isExtended === "boolean" ? scr.isExtended : null;
          return {
            screenWidth,
            isExtended,
            hasExternalDisplay: hostDisplayState.hasExternalDisplay,
            externalNames: hostDisplayState.externalNames,
          };
        }

        function getSnapshot() {
          const env = readScreenEnv();
          const decision = decideActiveScale(prefs, env);
          return { prefs: { ...prefs }, env, decision };
        }

        function ensureBaseStyles() {
          if (!document.head) return;
          if (!document.getElementById(TOKEN_STYLE_ID)) {
            const tokenTag = document.createElement("style");
            tokenTag.id = TOKEN_STYLE_ID;
            tokenTag.textContent = buildTokenOverrideCss();
            document.head.appendChild(tokenTag);
          }
          if (!document.getElementById(UI_STYLE_ID)) {
            const uiTag = document.createElement("style");
            uiTag.id = UI_STYLE_ID;
            uiTag.textContent = buildSettingsUiCss();
            document.head.appendChild(uiTag);
          }
        }

        function pruneDisconnectedPatchedStyles() {
          for (const el of patchedStyles.keys()) {
            if (!el || el.isConnected === false) {
              patchedStyles.delete(el);
            }
          }
        }

        function patchStyleElement(styleEl) {
          if (disposed || !isTargetPluginStyle(styleEl)) return;
          const current = styleEl.textContent || "";
          const record = patchedStyles.get(styleEl);
          // 精确比对已写入结果，防止 MutationObserver 微任务回调触发自激或误覆写基线
          if (record && current === record.applied) return;

          const next = rewritePluginCss(current);
          if (next === current) {
            if (record) patchedStyles.delete(styleEl);
            return;
          }
          patchedStyles.set(styleEl, { original: current, applied: next });
          patchingStyle = true;
          try {
            styleEl.textContent = next;
          } finally {
            patchingStyle = false;
          }
        }

        function patchAllPluginStyles() {
          pruneDisconnectedPatchedStyles();
          const styles = document.head?.querySelectorAll("style") || [];
          for (const el of styles) {
            patchStyleElement(el);
          }
        }

        function restoreAllPluginStyles() {
          patchingStyle = true;
          try {
            for (const [el, record] of patchedStyles.entries()) {
              try {
                if (el && el.isConnected !== false && el.textContent === record.applied) {
                  el.textContent = record.original;
                }
              } catch {}
            }
            patchedStyles.clear();
          } finally {
            patchingStyle = false;
          }
        }

        function applyDecisionToDom(decision) {
          ensureBaseStyles();
          const root = document.documentElement;
          const body = document.body;
          if (!root || !body) return;

          const domKey = `${decision.active ? 1 : 0}:${decision.scale}:${prefs.mode}`;
          if (lastAppliedDomKey === domKey) return;
          lastAppliedDomKey = domKey;

          if (decision.active && decision.scale !== 1) {
            patchAllPluginStyles();
            ownedScaleValue = String(decision.scale);
            root.style.setProperty("--dsh-ui-scale", ownedScaleValue);
            body.style.setProperty("--dsh-ui-scale", ownedScaleValue);
            body.setAttribute(BODY_ACTIVE_ATTR, "1");
          } else {
            ownedScaleValue = "1";
            root.style.setProperty("--dsh-ui-scale", ownedScaleValue);
            body.style.setProperty("--dsh-ui-scale", ownedScaleValue);
            body.removeAttribute(BODY_ACTIVE_ATTR);
            if (prefs.mode === "off") {
              restoreAllPluginStyles();
            }
          }
        }

        function showToast(text) {
          if (!document.body) return;
          let toast = document.getElementById(TOAST_ID);
          if (!toast) {
            toast = document.createElement("div");
            toast.id = TOAST_ID;
            document.body.appendChild(toast);
          }
          toast.textContent = text;
          toast.setAttribute("data-show", "1");
          if (toastTimer) clearTimeout(toastTimer);
          toastTimer = setTimeout(() => {
            toastTimer = null;
            toast?.removeAttribute("data-show");
          }, 1800);
        }

        function evaluateAndApply({ announce = false } = {}) {
          if (disposed) return false;
          const env = readScreenEnv();
          const decision = decideActiveScale(prefs, env);
          const changed =
            !lastDecision ||
            lastDecision.active !== decision.active ||
            lastDecision.percent !== decision.percent ||
            lastDecision.reason !== decision.reason ||
            lastDecision.summary !== decision.summary;

          applyDecisionToDom(decision);
          lastDecision = decision;

          if (changed) {
            notify();
          }
          if (announce) {
            showToast(decision.summary);
          }
          return changed;
        }

        async function refreshHostDisplayState(force = false) {
          if (disposed) return;
          const now = Date.now();
          if (inflightProbe) {
            if (force) pendingForceProbe = true;
            return inflightProbe;
          }
          if (!force && now - lastHostProbeAt < 2500) {
            return;
          }

          lastHostProbeAt = now;
          const mySeq = ++probeSeq;
          const abortCtrl = typeof AbortController === "function" ? new AbortController() : null;
          probeAbortCtrl = abortCtrl;

          const run = (async () => {
            try {
              const url = force
                ? "/plugins/ui-scale/display-state?force=1"
                : "/plugins/ui-scale/display-state";
              const resp = await fetch(url, {
                method: "GET",
                credentials: "same-origin",
                cache: "no-store",
                ...(abortCtrl ? { signal: abortCtrl.signal } : {}),
              });
              if (!resp || !resp.ok) {
                if (!disposed && mySeq === probeSeq) {
                  hostDisplayState = fallbackDisplayState();
                  saveCachedHostDisplayState(hostDisplayState);
                  evaluateAndApply();
                }
                return;
              }
              const data = await resp.json();
              if (disposed || mySeq !== probeSeq) return;
              if (typeof data?.hasExternalDisplay !== "boolean") {
                hostDisplayState = fallbackDisplayState();
                saveCachedHostDisplayState(hostDisplayState);
                evaluateAndApply();
                return;
              }
              if (typeof data.hasExternalDisplay === "boolean") {
                const nextState = {
                  hasExternalDisplay: data.hasExternalDisplay,
                  externalNames: Array.isArray(data.externalNames) ? data.externalNames : [],
                };
                hostDisplayState = nextState;
                saveCachedHostDisplayState(nextState);
                evaluateAndApply();
              }
            } catch {
              if (!disposed && mySeq === probeSeq) {
                hostDisplayState = fallbackDisplayState();
                saveCachedHostDisplayState(hostDisplayState);
                evaluateAndApply();
              }
            } finally {
              if (mySeq === probeSeq) {
                inflightProbe = null;
                probeAbortCtrl = null;
                if (pendingForceProbe && !disposed) {
                  pendingForceProbe = false;
                  void refreshHostDisplayState(true);
                }
              }
            }
          })();

          inflightProbe = run;
          return run;
        }

        function scheduleHostProbe(force = false, delayMs = 250) {
          if (disposed) return;
          if (hostDebounceTimer) clearTimeout(hostDebounceTimer);
          hostDebounceTimer = setTimeout(() => {
            hostDebounceTimer = null;
            if (!disposed) void refreshHostDisplayState(force);
          }, delayMs);
        }

        function cancelScheduledResizeEvaluate() {
          if (resizeRafId !== null && typeof window?.cancelAnimationFrame === "function") {
            try {
              window.cancelAnimationFrame(resizeRafId);
            } catch {}
          }
          resizeRafId = null;
          if (resizeFallbackTimer !== null) {
            clearTimeout(resizeFallbackTimer);
            resizeFallbackTimer = null;
          }
        }

        function scheduleResizeEvaluate() {
          if (disposed) return;
          if (resizeRafId !== null || resizeFallbackTimer !== null) return;
          const run = () => {
            resizeRafId = null;
            resizeFallbackTimer = null;
            evaluateAndApply();
          };
          if (typeof window?.requestAnimationFrame === "function") {
            resizeRafId = window.requestAnimationFrame(run);
          } else {
            resizeFallbackTimer = setTimeout(run, 16);
          }
        }

        function updatePrefs(patch, { announce = false } = {}) {
          const prevPrefs = prefs;
          const nextPrefs = normalizePrefs({ ...prefs, ...patch });
          const prefsChanged =
            prevPrefs.mode !== nextPrefs.mode ||
            prevPrefs.scalePercent !== nextPrefs.scalePercent ||
            prevPrefs.smallScreenMaxWidth !== nextPrefs.smallScreenMaxWidth;
          prefs = nextPrefs;
          saveStoredPrefs(prefs);
          const decisionChanged = evaluateAndApply({ announce });
          if (!decisionChanged && prefsChanged) {
            notify();
          }
        }

        // 监听动态注入的插件样式（含内容更新）并清理已卸载节点引用
        const headObserver = new MutationObserver((mutations) => {
          if (disposed || patchingStyle || !lastDecision?.active) return;
          for (const m of mutations) {
            if (m.type === "childList") {
              for (const node of m.removedNodes || []) {
                if (node && node.nodeType === 1 && node.tagName === "STYLE") {
                  patchedStyles.delete(node);
                }
              }
              for (const node of m.addedNodes || []) {
                if (node && node.nodeType === 1 && node.tagName === "STYLE") {
                  patchStyleElement(node);
                }
              }
              if (m.target && m.target.nodeType === 1 && m.target.tagName === "STYLE") {
                patchStyleElement(m.target);
              }
            } else if (m.type === "characterData") {
              const parent = m.target?.parentElement;
              if (parent && parent.tagName === "STYLE") {
                patchStyleElement(parent);
              }
            }
          }
        });
        if (document.head) {
          headObserver.observe(document.head, { childList: true, subtree: true, characterData: true });
        }

        // 快捷键：Option + Command + = / - / 0
        const onKeyDown = (e) => {
          if (disposed || e.isComposing || e.repeat) return;
          if (!e.altKey || !(e.metaKey || e.ctrlKey) || e.shiftKey) return;
          if (e.code === "Equal" || e.code === "NumpadAdd") {
            e.preventDefault();
            e.stopPropagation();
            const nextPercent = clampPercent(prefs.scalePercent + STEP_PERCENT);
            const nextMode = prefs.mode === "off" ? "auto-docked" : prefs.mode;
            updatePrefs({ mode: nextMode, scalePercent: nextPercent }, { announce: true });
          } else if (e.code === "Minus" || e.code === "NumpadSubtract") {
            e.preventDefault();
            e.stopPropagation();
            const nextPercent = clampPercent(prefs.scalePercent - STEP_PERCENT);
            const nextMode = prefs.mode === "off" ? "auto-docked" : prefs.mode;
            updatePrefs({ mode: nextMode, scalePercent: nextPercent }, { announce: true });
          } else if (e.code === "Digit0" || e.code === "Numpad0") {
            e.preventDefault();
            e.stopPropagation();
            const nextMode = prefs.mode === "off" ? "auto-docked" : "off";
            updatePrefs({ mode: nextMode }, { announce: true });
          }
        };
        document.addEventListener("keydown", onKeyDown, true);

        const onWindowResize = () => {
          scheduleResizeEvaluate();
          if (prefs.mode === "auto-docked") scheduleHostProbe(true, 350);
        };
        const onWindowFocus = () => {
          evaluateAndApply();
          if (prefs.mode === "auto-docked") scheduleHostProbe(true, 150);
        };
        const onVisibilityChange = () => {
          if (!document.hidden) {
            evaluateAndApply();
            if (prefs.mode === "auto-docked") scheduleHostProbe(true, 150);
          }
        };
        const onScreenChange = () => {
          scheduleResizeEvaluate();
          if (prefs.mode === "auto-docked") scheduleHostProbe(true, 200);
        };

        window.addEventListener("resize", onWindowResize);
        window.addEventListener("focus", onWindowFocus);
        document.addEventListener("visibilitychange", onVisibilityChange);
        if (window.screen && typeof window.screen.addEventListener === "function") {
          try {
            window.screen.addEventListener("change", onScreenChange);
          } catch {}
        }

        // 低频热插拔感应（窗口隐藏时暂停，省电）
        let tickCount = 0;
        pollTimer = setInterval(() => {
          if (disposed || document.hidden || prefs.mode !== "auto-docked") return;
          tickCount += 1;
          evaluateAndApply();
          if (tickCount % 2 === 0) {
            void refreshHostDisplayState(true);
          }
        }, 4000);

        // 在「设置 → 通用」注册原生风格配置行
        let disposeSettingsSlot = null;
        try {
          const ReactMod = require("react");
          const h = ReactMod?.createElement;
          const useState = ReactMod?.useState;
          const useEffect = ReactMod?.useEffect;
          if (
            typeof h === "function" &&
            typeof useState === "function" &&
            typeof useEffect === "function" &&
            ctx?.slots &&
            typeof ctx.slots.inject === "function" &&
            typeof ctx.slots.register === "function"
          ) {
            function UiScaleSettingsRow() {
              const [snap, setSnap] = useState(() => getSnapshot());
              useEffect(() => {
                const sub = (next) => setSnap(next);
                listeners.add(sub);
                setSnap(getSnapshot());
                void refreshHostDisplayState(false);
                return () => {
                  listeners.delete(sub);
                };
              }, []);

              const modes = [
                { id: "auto-docked", label: "外接副屏自动" },
                { id: "always", label: "始终放大" },
                { id: "off", label: "关闭" },
              ];

              return h(
                "div",
                { className: "dus-row" },
                h(
                  "div",
                  { className: "dus-meta" },
                  h("div", { className: "dus-title" }, "全界面清晰放大（左侧栏 / 按钮 / 正文）"),
                  h(
                    "div",
                    { className: "dus-desc" },
                    "连接外接显示器时在笔记本副屏自动放大，带出门单屏使用或拖到大屏自动还原 100%。快捷键：Option + Command + = / - / 0",
                  ),
                  h("div", { className: "dus-status" }, `当前状态：${snap.decision.summary}`),
                ),
                h(
                  "div",
                  { className: "dus-controls" },
                  h(
                    "div",
                    { className: "dus-seg", role: "group", "aria-label": "放大模式" },
                    ...modes.map((m) =>
                      h(
                        "button",
                        {
                          key: m.id,
                          type: "button",
                          className: "dus-seg-btn",
                          "data-active": snap.prefs.mode === m.id ? "1" : "0",
                          onClick: () => updatePrefs({ mode: m.id }),
                        },
                        m.label,
                      ),
                    ),
                  ),
                  h(
                    "div",
                    { className: "dus-stepper", "aria-label": "放大倍率" },
                    h(
                      "button",
                      {
                        type: "button",
                        className: "dus-step-btn",
                        title: "缩小 5%",
                        disabled: snap.prefs.scalePercent <= MIN_PERCENT,
                        onClick: () =>
                          updatePrefs({
                            scalePercent: clampPercent(snap.prefs.scalePercent - STEP_PERCENT),
                          }),
                      },
                      "−",
                    ),
                    h("span", { className: "dus-step-val" }, `${snap.prefs.scalePercent}%`),
                    h(
                      "button",
                      {
                        type: "button",
                        className: "dus-step-btn",
                        title: "放大 5%",
                        disabled: snap.prefs.scalePercent >= MAX_PERCENT,
                        onClick: () =>
                          updatePrefs({
                            scalePercent: clampPercent(snap.prefs.scalePercent + STEP_PERCENT),
                          }),
                      },
                      "+",
                    ),
                  ),
                ),
              );
            }

            disposeSettingsSlot = ctx.slots.inject("settings.general.item", () =>
              ctx.slots.register(
                {
                  name: "settings.general.item",
                  id: "ui-scale",
                  order: 12,
                },
                UiScaleSettingsRow,
              ),
            );
          }
        } catch {}

        // 首次立即可用渲染 + 异步核对外接显示器状态
        evaluateAndApply();
        void refreshHostDisplayState(true);

        const dispose = () => {
          if (disposed) return;
          disposed = true;
          if (activeInstanceDispose === dispose) {
            activeInstanceDispose = null;
          }
          cancelScheduledResizeEvaluate();
          if (pollTimer) clearInterval(pollTimer);
          if (hostDebounceTimer) clearTimeout(hostDebounceTimer);
          if (toastTimer) clearTimeout(toastTimer);
          try {
            probeAbortCtrl?.abort();
          } catch {}
          probeAbortCtrl = null;
          inflightProbe = null;
          headObserver.disconnect();
          document.removeEventListener("keydown", onKeyDown, true);
          window.removeEventListener("resize", onWindowResize);
          window.removeEventListener("focus", onWindowFocus);
          document.removeEventListener("visibilitychange", onVisibilityChange);
          if (window.screen && typeof window.screen.removeEventListener === "function") {
            try {
              window.screen.removeEventListener("change", onScreenChange);
            } catch {}
          }
          try {
            if (typeof disposeSettingsSlot === "function") disposeSettingsSlot();
            else disposeSettingsSlot?.dispose?.();
          } catch {}
          restoreAllPluginStyles();
          document.body?.removeAttribute(BODY_ACTIVE_ATTR);
          const restoreScale = (element, original) => {
            if (!element || ownedScaleValue === null) return;
            const current = typeof element.style.getPropertyValue === "function" ? element.style.getPropertyValue("--dsh-ui-scale") : element.style["--dsh-ui-scale"];
            if (current !== ownedScaleValue) return;
            if (original.value && typeof element.style.setProperty === "function") element.style.setProperty("--dsh-ui-scale", original.value, original.priority);
            else if (typeof element.style.removeProperty === "function") element.style.removeProperty("--dsh-ui-scale");
            else delete element.style["--dsh-ui-scale"];
          };
          restoreScale(document.documentElement, rootScaleOriginal);
          restoreScale(document.body, bodyScaleOriginal);
          document.getElementById(TOKEN_STYLE_ID)?.remove();
          document.getElementById(UI_STYLE_ID)?.remove();
          document.getElementById(TOAST_ID)?.remove();
          listeners.clear();
        };

        activeInstanceDispose = dispose;
        return dispose;
      };

      if (ctx && typeof ctx.effect === "function") {
        ctx.effect(install);
      } else {
        install();
      }
    }

    exports.name = name;
    exports.inject = inject;
    exports.apply = apply;
    exports.clampPercent = clampPercent;
    exports.normalizePrefs = normalizePrefs;
    exports.decideActiveScale = decideActiveScale;
    exports.buildTokenOverrideCss = buildTokenOverrideCss;
    exports.rewritePluginCss = rewritePluginCss;
    exports.isTargetPluginStyle = isTargetPluginStyle;
    return module.exports;
  },
});
