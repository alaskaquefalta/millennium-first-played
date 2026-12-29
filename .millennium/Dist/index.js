const MILLENNIUM_IS_CLIENT_MODULE = true;
const pluginName = "first-played";

function InitializePlugins() {
  window.PLUGIN_LIST = window.PLUGIN_LIST || {};
  window.PLUGIN_LIST[pluginName] = window.PLUGIN_LIST[pluginName] || {};
  window.MILLENNIUM_PLUGIN_SETTINGS_STORE = window.MILLENNIUM_PLUGIN_SETTINGS_STORE || {};
  window.MILLENNIUM_PLUGIN_SETTINGS_STORE[pluginName] = window.MILLENNIUM_PLUGIN_SETTINGS_STORE[pluginName] || {};
  window.MILLENNIUM_SIDEBAR_NAVIGATION_PANELS = window.MILLENNIUM_SIDEBAR_NAVIGATION_PANELS || {};

  const store = window.MILLENNIUM_PLUGIN_SETTINGS_STORE[pluginName];
  store.ignoreProxyFlag = false;
  store.DefinePluginSetting = (obj) => new Proxy(obj, {
    get: (target, prop) => (prop === "__raw_get_internals__" ? target : target[prop]?.value),
    set: (target, prop, value) => {
      if (prop in target) target[prop].value = value;
      return true;
    },
  });
  store.settingsStore = store.DefinePluginSetting({});
}

InitializePlugins();

const __call_server_method__ = (method, args) => Millennium.callServerMethod(pluginName, method, args);
function __wrapped_callable__(name) {
  return MILLENNIUM_API.callable(__call_server_method__, name);
}

const PluginEntryPointMain = function () {
  return (function (exports, jsx, React, api) {
    "use strict";

    const GetFirstPlayed = __wrapped_callable__("GetFirstPlayed");
    const RecordFirstPlayed = __wrapped_callable__("RecordFirstPlayed");
    const GetStats = __wrapped_callable__("GetStats");
    const ClearRecords = __wrapped_callable__("ClearRecords");

    const BADGE_ID = "first-played-badge";
    const STYLE_ID = "first-played-styles";
    const CONTAINER_SELECTOR = ".NZMJ6g2iVnFsOOp-lDmIP";

    let currentAppId = null;
    let inFlightAppId = null;
    let lastResult = null;
    let pollTimer = null;

    function formatDateBR(unixSeconds) {
      if (!unixSeconds || unixSeconds <= 0) return null;
      const d = new Date(unixSeconds * 1000);
      const day = String(d.getDate()).padStart(2, "0");
      const month = String(d.getMonth() + 1).padStart(2, "0");
      const year = d.getFullYear();
      return `${day}/${month}/${year}`;
    }

    function ensureStyles(doc) {
      if (doc.getElementById(STYLE_ID)) return;
      const style = doc.createElement("style");
      style.id = STYLE_ID;
      style.textContent = `
        #${BADGE_ID} {
          position: absolute;
          left: 16px;
          bottom: 14px;
          z-index: 95;
          display: inline-flex;
          align-items: center;
          gap: 8px;
          padding: 6px 12px;
          border-radius: 6px;
          background: var(--gr-surface-2, rgba(29, 32, 33, 0.88));
          border: 1px solid var(--gr-border, #504945);
          color: var(--gr-text, #ebdbb2);
          font-size: 12px;
          line-height: 1.2;
          backdrop-filter: blur(6px);
          pointer-events: none;
        }
        #${BADGE_ID} .fp-label {
          color: var(--gr-text-3, #a89984);
          text-transform: uppercase;
          letter-spacing: 0.04em;
          font-size: 10px;
          font-weight: 600;
        }
        #${BADGE_ID} .fp-date {
          color: var(--gr-accent, #d79921);
          font-weight: 700;
          font-variant-numeric: tabular-nums;
        }
      `;
      doc.head.appendChild(style);
    }

    function removeBadge(doc) {
      doc.getElementById(BADGE_ID)?.remove();
    }

    function renderBadge(doc, container, timestamp, source) {
      removeBadge(doc);
      if (!container || !timestamp) return;
      const formatted = formatDateBR(timestamp);
      if (!formatted) return;

      const badge = doc.createElement("div");
      badge.id = BADGE_ID;
      badge.title = source === "achievement"
        ? "Earliest unlocked achievement date"
        : source === "last_played"
          ? "Earliest known play date recorded by First Played"
          : "First time this game was seen played";
      badge.innerHTML = `<span class="fp-label">First Played</span><span class="fp-date">${formatted}</span>`;

      if (getComputedStyle(container).position === "static") {
        container.style.position = "relative";
      }
      container.appendChild(badge);
    }

    async function getEarliestAchievementTimestamp(appId) {
      try {
        const res = await window.SteamClient?.Apps?.GetMyAchievementsForApp?.(String(appId));
        const list = res?.data?.rgAchievements;
        if (!Array.isArray(list)) return 0;
        let earliest = 0;
        for (const ach of list) {
          if (ach?.bAchieved && ach?.rtUnlocked > 0) {
            if (earliest === 0 || ach.rtUnlocked < earliest) {
              earliest = ach.rtUnlocked;
            }
          }
        }
        return earliest;
      } catch {
        return 0;
      }
    }

    function getActiveApp(doc) {
      const path = window.MainWindowBrowserManager?.m_lastLocation?.pathname;
      if (!path) return null;
      const match = path.match(/\/app\/(\d+)/);
      if (!match) return null;
      const appId = parseInt(match[1], 10);
      const container = doc.querySelector(CONTAINER_SELECTOR);
      if (!container) return null;
      return { appId, container };
    }

    async function updateForDocument(doc) {
      const active = getActiveApp(doc);
      if (!active) {
        currentAppId = null;
        lastResult = null;
        return;
      }

      const { appId, container } = active;
      if (appId === currentAppId) {
        if (lastResult && !doc.getElementById(BADGE_ID)) {
          renderBadge(doc, container, lastResult.timestamp, lastResult.source);
        }
        return;
      }
      if (inFlightAppId === appId) {
        return;
      }

      inFlightAppId = appId;
      currentAppId = appId;
      lastResult = null;
      removeBadge(doc);

      try {
        const overview = window.appStore?.GetAppOverviewByAppID?.(appId);
        const lastPlayed = overview?.rt_last_time_played || 0;
        const earliestAch = await getEarliestAchievementTimestamp(appId);

        let candidateTs = 0;
        let candidateSource = "last_played";

        if (earliestAch > 0 && (lastPlayed <= 0 || earliestAch < lastPlayed)) {
          candidateTs = earliestAch;
          candidateSource = "achievement";
        } else if (lastPlayed > 0) {
          candidateTs = lastPlayed;
          candidateSource = "last_played";
        }

        let timestamp = null;
        let source = candidateSource;

        if (candidateTs > 0) {
          const resRaw = await RecordFirstPlayed({
            app_id: String(appId),
            timestamp: candidateTs,
            source: candidateSource,
          });
          const res = resRaw ? JSON.parse(resRaw) : null;
          if (res?.success && res?.data?.timestamp) {
            timestamp = res.data.timestamp;
            source = res.data.source || candidateSource;
          }
        } else {
          const resRaw = await GetFirstPlayed({ app_id: String(appId) });
          const res = resRaw ? JSON.parse(resRaw) : null;
          if (res?.success && res?.found && res?.data?.timestamp) {
            timestamp = res.data.timestamp;
            source = res.data.source || "last_played";
          }
        }

        if (currentAppId === appId && timestamp) {
          lastResult = { timestamp, source };
          renderBadge(doc, container, timestamp, source);
        }
      } catch (err) {
        console.error("[First Played]", err);
      } finally {
        if (inFlightAppId === appId) inFlightAppId = null;
      }
    }

    const SettingsPanel = () => {
      const [status, setStatus] = React.useState("");
      return jsx.jsxs(jsx.Fragment, {
        children: [
          jsx.jsx("div", {
            style: { fontSize: "16px", fontWeight: "bold", textTransform: "uppercase", letterSpacing: "1px" },
            children: "First Played",
          }),
          jsx.jsx("div", {
            style: { fontSize: "12px", color: "#a89984", padding: "6px 0 12px" },
            children: "Records the earliest known play date (dd/MM/yyyy) for each Steam game as you open it in your library.",
          }),
          jsx.jsx(api.Field, {
            label: "Tracked Games",
            bottomSeparator: "standard",
            children: jsx.jsx(api.DialogButton, {
              onClick: async () => {
                try {
                  const raw = await GetStats();
                  const data = raw ? JSON.parse(raw) : null;
                  if (!data?.success) return setStatus("Could not read stats.");
                  const earliest = data.earliest ? `, earliest ${formatDateBR(data.earliest)}` : "";
                  setStatus(`${data.count} game(s) tracked${earliest}`);
                } catch {
                  setStatus("Could not read stats.");
                }
              },
              style: { padding: "4px 12px" },
              children: "View Stats",
            }),
          }),
          jsx.jsx(api.Field, {
            label: "Clear Saved Dates",
            bottomSeparator: "standard",
            children: jsx.jsx(api.DialogButton, {
              onClick: async () => {
                try {
                  await ClearRecords();
                  setStatus("All First Played records cleared.");
                } catch {
                  setStatus("Failed to clear records.");
                }
              },
              style: { padding: "4px 12px" },
              children: "Clear",
            }),
          }),
          status && jsx.jsx("div", { style: { fontSize: "12px", color: "var(--gr-text-3, #a89984)", paddingTop: "8px", lineHeight: "1.4", overflowWrap: "anywhere" }, children: status }),
        ],
      });
    };

    const plugin = api.definePlugin(() => {
      api.Millennium.AddWindowCreateHook?.((ctx) => {
        if (!ctx.m_strName?.startsWith("SP ")) return;
        const doc = ctx.m_popup?.document;
        if (!doc?.body) return;

        ensureStyles(doc);
        if (pollTimer) clearInterval(pollTimer);
        pollTimer = setInterval(() => updateForDocument(doc), 500);
        updateForDocument(doc);
      });

      return {
        title: "First Played",
        icon: jsx.jsx(api.IconsModule.Settings, {}),
        content: jsx.jsx(SettingsPanel, {}),
      };
    });

    exports.default = plugin;
    Object.defineProperty(exports, "__esModule", { value: true });
    return exports;
  })({}, SP_JSX_FACTORY, window.SP_REACT, window.MILLENNIUM_API);
};

function ExecutePluginModule() {
  const store = window.MILLENNIUM_PLUGIN_SETTINGS_STORE[pluginName];
  MILLENNIUM_BACKEND_IPC.postMessage(0, {
    pluginName,
    methodName: "__builtins__.__millennium_plugin_settings_parser__",
  }).then(async (res) => {
    if (typeof res?.returnValue === "string") {
      store.ignoreProxyFlag = true;
      store.settingsStore = store.DefinePluginSetting(
        Object.fromEntries(JSON.parse(atob(res.returnValue)).map((e) => [e.functionName, e]))
      );
      store.ignoreProxyFlag = false;
    }
    const mod = PluginEntryPointMain();
    Object.assign(window.PLUGIN_LIST[pluginName], {
      ...mod,
      __millennium_internal_plugin_name_do_not_use_or_change__: pluginName,
    });
    const panel = await mod.default();
    if (panel && panel.title !== undefined && panel.icon !== undefined && panel.content !== undefined) {
      window.MILLENNIUM_SIDEBAR_NAVIGATION_PANELS[pluginName] = panel;
      MILLENNIUM_BACKEND_IPC.postMessage(1, { pluginName });
    }
  });
}

ExecutePluginModule();
