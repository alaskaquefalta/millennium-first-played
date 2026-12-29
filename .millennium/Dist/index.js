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

async function callBackend(method, data) {
  const raw = await Millennium.callServerMethod(pluginName, method, {
    payload: JSON.stringify(data || {}),
  });
  return typeof raw === "string" && raw.length > 0 ? JSON.parse(raw) : null;
}

const PluginEntryPointMain = function () {
  return (function (exports, jsx, React, api) {
    "use strict";

    const STAT_ATTR = "data-first-played";
    const FALLBACK_BADGE_ID = "first-played-hero-badge";
    const STYLE_ID = "first-played-styles";
    const FORMAT_STORAGE_KEY = "millennium.firstPlayed.dateFormat";
    const HERO_FALLBACK_SELECTOR = ".NZMJ6g2iVnFsOOp-lDmIP";
    // Mount natively inside the Play Bar (GameStatsSection) only.
    const USE_PLAY_BAR_MOUNT = true;
    const USE_HERO_FALLBACK = false;

    const CALENDAR_SVG = `
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <rect x="3" y="4" width="18" height="18" rx="2.5"></rect>
        <line x1="16" y1="2" x2="16" y2="6"></line>
        <line x1="8" y1="2" x2="8" y2="6"></line>
        <line x1="3" y1="10" x2="21" y2="10"></line>
      </svg>
    `;

    let statClasses = null;
    let heroClasses = null;
    let activeDoc = null;
    let currentAppId = null;
    let cachedState = null; // { appId, found, timestamp, source }
    const sessionCache = new Map();
    const checkedAchApps = new Set();
    let navSeq = 0;
    let unlistenHistory = null;
    let heartbeatTimer = null;
    let pendingTimers = [];

    function resolveSteamClasses() {
      if (!statClasses && typeof api.findClassModule === "function") {
        try {
          statClasses = api.findClassModule((m) => m && m.GameStat && m.GameStatsSection && m.PlayBarLabel) || null;
        } catch {
          statClasses = null;
        }
      }
      if (!heroClasses && typeof api.findClassModule === "function") {
        try {
          heroClasses = api.findClassModule((m) => m && m.TopCapsule && m.HeaderBackgroundImage) || null;
        } catch {
          heroClasses = null;
        }
      }
    }

    function getDateFormat() {
      try {
        return window.localStorage?.getItem(FORMAT_STORAGE_KEY) || "dd/mm/yyyy";
      } catch {
        return "dd/mm/yyyy";
      }
    }

    function setDateFormat(fmt) {
      try {
        window.localStorage?.setItem(FORMAT_STORAGE_KEY, fmt);
      } catch {
        // ignore storage errors
      }
    }

    function formatDate(unixSeconds) {
      if (!unixSeconds || unixSeconds <= 0) return null;
      const d = new Date(unixSeconds * 1000);
      const day = String(d.getDate()).padStart(2, "0");
      const month = String(d.getMonth() + 1).padStart(2, "0");
      const year = d.getFullYear();
      const fmt = getDateFormat();
      if (fmt === "yyyy-mm-dd") return `${year}-${month}-${day}`;
      if (fmt === "locale") {
        try {
          return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "2-digit" });
        } catch {
          return `${day}/${month}/${year}`;
        }
      }
      return `${day}/${month}/${year}`;
    }

    function ensureStyles(doc) {
      const sectionClass = USE_PLAY_BAR_MOUNT ? statClasses?.GameStatsSection : null;
      const statClass = statClasses?.GameStat || "";
      const iconClass = statClasses?.GameStatIcon || "";
      const layoutRules = sectionClass ? `
        .${sectionClass}:has([${STAT_ATTR}]) {
          flex-wrap: nowrap !important;
          min-width: 0;
        }
        .${sectionClass}[data-fp-compact="1"] {
          gap: 4px !important;
        }
        .${sectionClass}[data-fp-compact="1"] ${statClass ? `.${statClass}` : "> *"} {
          margin-inline: 0 !important;
          padding-inline: 4px !important;
          flex-shrink: 0 !important;
          white-space: nowrap !important;
        }
        .${sectionClass}[data-fp-compact="1"] ${statClass ? `.${statClass}` : "> *"} div,
        .${sectionClass}[data-fp-compact="1"] ${statClass ? `.${statClass}` : "> *"} span {
          white-space: nowrap !important;
        }
        .${sectionClass}[data-fp-compact="1"] [${STAT_ATTR}] .fp-icon-wrap,
        .${sectionClass}[data-fp-compact="1"] ${statClass ? `.${statClass}` : "> *"} ${iconClass ? `.${iconClass}` : ".fp-icon-wrap"},
        .${sectionClass}:has(> :nth-child(6)) [${STAT_ATTR}] .fp-icon-wrap {
          display: none !important;
        }
        .${sectionClass}[data-fp-compact="1"] [${STAT_ATTR}],
        .${sectionClass}:has(> :nth-child(6)) [${STAT_ATTR}] {
          margin-inline: 0 !important;
          padding-inline: 4px !important;
        }
      ` : "";
      const nextCss = `
        [${STAT_ATTR}] {
          flex-shrink: 0;
        }
        [${STAT_ATTR}] .fp-icon-wrap {
          display: flex;
          align-items: center;
          justify-content: center;
          color: var(--gr-text-2, #c6d4df);
        }
        ${layoutRules}
        #${FALLBACK_BADGE_ID} {
          position: absolute;
          left: 0;
          bottom: 0;
          top: auto;
          right: auto;
          width: fit-content;
          margin: 16px 24px 12px;
          z-index: 6;
          display: inline-flex;
          align-items: center;
          gap: 10px;
          padding: 7px 14px;
          border-radius: var(--gr-radius-12, 12px);
          border: 1px solid var(--gr-border, rgba(255, 255, 255, 0.14));
          background: color-mix(in srgb, var(--gr-surface-2, #171d25) 92%, transparent);
          color: var(--gr-text, #dcdedf);
          pointer-events: auto;
          font-family: inherit;
        }
        #${FALLBACK_BADGE_ID} .fp-hero-icon {
          display: flex;
          align-items: center;
          justify-content: center;
          color: var(--gr-text-2, #c6d4df);
          flex-shrink: 0;
        }
        #${FALLBACK_BADGE_ID} .fp-hero-text {
          display: flex;
          flex-direction: column;
        }
        #${FALLBACK_BADGE_ID} .fp-lbl {
          color: var(--gr-text-3, #8f98a0);
          font-size: 11px;
          font-weight: 500;
          line-height: 16px;
        }
        #${FALLBACK_BADGE_ID} .fp-val {
          color: var(--gr-text, #dcdedf);
          font-size: 13px;
          font-weight: 400;
          line-height: 18px;
          font-variant-numeric: tabular-nums;
        }
      `;
      let style = doc.getElementById(STYLE_ID);
      if (style) {
        if (sectionClass && style.dataset.fpSectionClass !== sectionClass) {
          style.textContent = nextCss;
          style.dataset.fpSectionClass = sectionClass;
        }
        return;
      }
      style = doc.createElement("style");
      style.id = STYLE_ID;
      if (sectionClass) style.dataset.fpSectionClass = sectionClass;
      style.textContent = nextCss;
      (doc.head || doc.documentElement).appendChild(style);
    }

    function clearMounted(doc) {
      if (!doc) return;
      doc.querySelectorAll(`[${STAT_ATTR}]`).forEach((el) => el.remove());
      doc.getElementById(FALLBACK_BADGE_ID)?.remove();
    }

    function sourceTooltip(source) {
      if (source === "achievement") return "Earliest unlocked Steam achievement";
      if (source === "last_played") return "Earliest recorded Steam play session";
      return "First recorded play date";
    }

    function isElementVisibleInPlayBar(el, doc) {
      if (!el || !el.isConnected) return false;
      const win = doc.defaultView || window;
      const rect = el.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) return false;

      let cur = el;
      for (let i = 0; i < 6 && cur && cur.nodeType === 1; i++) {
        const cs = win.getComputedStyle(cur);
        if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) < 0.05) {
          return false;
        }
        if (i > 0 && (cs.overflow === "hidden" || cs.overflow === "clip" || cs.overflowX === "hidden" || cs.overflowY === "hidden")) {
          const pr = cur.getBoundingClientRect();
          if (pr.width > 0 && pr.height > 0) {
            if (rect.right > pr.right + 8 || rect.bottom > pr.bottom + 8 || rect.left < pr.left - 8 || rect.top < pr.top - 8) {
              return false;
            }
          }
        }
        cur = cur.parentElement;
      }
      return true;
    }

    function mountDisplay(doc, appId, timestamp, source) {
      if (!doc || !timestamp) return false;
      const formatted = formatDate(timestamp);
      if (!formatted) return false;

      resolveSteamClasses();
      ensureStyles(doc);

      let anyPlayBarVisible = false;

      if (USE_PLAY_BAR_MOUNT && statClasses?.GameStatsSection && statClasses?.GameStat) {
        const sections = doc.querySelectorAll(`.${statClasses.GameStatsSection}`);
        if (sections.length > 0) {
          const tip = sourceTooltip(source);

          sections.forEach((section) => {
            if (!section.isConnected) return;
            const sRect = section.getBoundingClientRect();
            if (sRect.width === 0 || sRect.height === 0) return;
            if (sRect.width < 680 && section.children.length >= 4) {
              section.dataset.fpCompact = "1";
            } else {
              delete section.dataset.fpCompact;
            }
            let stat = section.querySelector(`[${STAT_ATTR}]`);
            if (
              !stat ||
              !stat.isConnected ||
              stat.getAttribute(STAT_ATTR) !== String(appId) ||
              stat.dataset.fpFormatted !== formatted
            ) {
              stat?.remove();

              stat = doc.createElement("div");
              stat.setAttribute(STAT_ATTR, String(appId));
              stat.dataset.fpFormatted = formatted;
              stat.className = `${statClasses.GameStat} Panel`;
              stat.title = tip;

              const iconDiv = doc.createElement("div");
              iconDiv.className = `${statClasses.GameStatIcon || ""} fp-icon-wrap`.trim();
              iconDiv.innerHTML = CALENDAR_SVG;

              const rightDiv = doc.createElement("div");
              rightDiv.className = statClasses.GameStatRight || "";

              const labelDiv = doc.createElement("div");
              labelDiv.className = statClasses.PlayBarLabel || "";
              labelDiv.textContent = "First Played";

              const valDiv = doc.createElement("div");
              valDiv.className = `${statClasses.PlayBarDetailLabel || ""} ${statClasses.LastPlayedInfo || ""}`.trim();
              valDiv.textContent = formatted;

              rightDiv.appendChild(labelDiv);
              rightDiv.appendChild(valDiv);
              stat.appendChild(iconDiv);
              stat.appendChild(rightDiv);

              const anchor = statClasses.LastPlayed ? section.querySelector(`.${statClasses.LastPlayed}`) : null;
              if (anchor && anchor.parentNode === section) {
                anchor.after(stat);
              } else {
                section.appendChild(stat);
              }
            }

            if (isElementVisibleInPlayBar(stat, doc)) {
              anyPlayBarVisible = true;
            }
          });
        }
      }

      if (anyPlayBarVisible || !USE_HERO_FALLBACK) {
        doc.getElementById(FALLBACK_BADGE_ID)?.remove();
        return anyPlayBarVisible;
      }

      const heroSel = heroClasses?.TopCapsule ? `.${heroClasses.TopCapsule}` : HERO_FALLBACK_SELECTOR;
      const hero = doc.querySelector(heroSel) || doc.querySelector(HERO_FALLBACK_SELECTOR);
      if (!hero) return false;

      const existingHero = doc.getElementById(FALLBACK_BADGE_ID);
      if (existingHero && existingHero.isConnected && existingHero.dataset.fpApp === String(appId) && existingHero.dataset.fpFormatted === formatted) {
        return true;
      }
      existingHero?.remove();

      const badge = doc.createElement("div");
      badge.id = FALLBACK_BADGE_ID;
      badge.dataset.fpApp = String(appId);
      badge.dataset.fpFormatted = formatted;
      badge.title = sourceTooltip(source);
      badge.innerHTML = `<span class="fp-hero-icon">${CALENDAR_SVG}</span><span class="fp-hero-text"><span class="fp-lbl">First Played</span><span class="fp-val">${formatted}</span></span>`;
      if (getComputedStyle(hero).position === "static") {
        hero.style.position = "relative";
      }
      hero.appendChild(badge);
      return true;
    }

    function getMainHistory() {
      return window.SteamUIStore?.WindowStore?.MainWindowInstance?.m_history || null;
    }

    function detectAppIdFromRoute() {
      const pathname =
        getMainHistory()?.location?.pathname ||
        window.MainWindowBrowserManager?.m_lastLocation?.pathname ||
        "";
      const m = pathname.match(/\/app\/(\d+)/);
      return m ? parseInt(m[1], 10) : null;
    }

    async function getEarliestAchievementTimestamp(appId, timeoutMs = 6000) {
      try {
        const fn = window.SteamClient?.Apps?.GetMyAchievementsForApp;
        if (typeof fn !== "function") return { ok: false, earliest: 0 };

        const res = await Promise.race([
          fn(String(appId)),
          new Promise((resolve) => setTimeout(() => resolve({ __timeout: true }), timeoutMs)),
        ]);

        if (!res || res.__timeout) {
          return { ok: false, earliest: 0 };
        }

        const list = res?.data?.rgAchievements;
        if (!Array.isArray(list)) {
          return { ok: false, earliest: 0 };
        }

        let earliest = 0;
        for (const ach of list) {
          if (ach?.bAchieved && ach?.rtUnlocked > 0) {
            if (earliest === 0 || ach.rtUnlocked < earliest) {
              earliest = ach.rtUnlocked;
            }
          }
        }
        return { ok: true, earliest };
      } catch {
        return { ok: false, earliest: 0 };
      }
    }

    function runAchievementBackfill(doc, appId) {
      if (checkedAchApps.has(appId)) return;
      checkedAchApps.add(appId);

      // Kick Steam to hydrate app details/achievements in the background if not loaded yet
      try {
        window.appDetailsStore?.RequestAppDetails?.(appId);
      } catch {}

      getEarliestAchievementTimestamp(appId, 6000).then(async ({ ok, earliest }) => {
        if (!ok) {
          // Timed out or not ready yet — allow retry next time this game is opened
          checkedAchApps.delete(appId);
          return;
        }
        if (!earliest || earliest <= 0) return;

        const prev = sessionCache.get(appId);
        if (prev?.found && prev.source === "achievement" && earliest >= prev.timestamp) return;
        if (prev?.found && earliest >= prev.timestamp) return;

        const achRes = await callBackend("SyncFirstPlayed", {
          app_id: String(appId),
          timestamp: earliest,
          source: "achievement",
        });
        if (achRes?.success && achRes?.found && achRes?.data?.timestamp) {
          const updated = {
            appId,
            found: true,
            timestamp: achRes.data.timestamp,
            source: achRes.data.source || "achievement",
          };
          sessionCache.set(appId, updated);
          if (currentAppId === appId) {
            cachedState = updated;
            clearMounted(doc);
            mountDisplay(doc, appId, updated.timestamp, updated.source);
          }
        }
      }).catch(() => {
        checkedAchApps.delete(appId);
      });
    }

    function clearPendingTimers() {
      while (pendingTimers.length > 0) {
        clearTimeout(pendingTimers.pop());
      }
    }

    function scheduleRemountChecks(doc, seq) {
      clearPendingTimers();
      for (const delay of [60, 220, 600, 1200]) {
        pendingTimers.push(setTimeout(() => {
          if (seq !== navSeq || !cachedState?.found) return;
          if (detectAppIdFromRoute() !== cachedState.appId) return;
          mountDisplay(doc, cachedState.appId, cachedState.timestamp, cachedState.source);
        }, delay));
      }
    }

    async function onRouteOrHeartbeat(doc, forceFetch = false) {
      if (!doc?.body) return;
      const appId = detectAppIdFromRoute();
      if (!appId) {
        if (currentAppId !== null) {
          currentAppId = null;
          cachedState = null;
          clearPendingTimers();
          clearMounted(doc);
        }
        return;
      }

      if (!forceFetch && appId === currentAppId && cachedState?.appId === appId) {
        if (cachedState.found) {
          mountDisplay(doc, appId, cachedState.timestamp, cachedState.source);
        }
        return;
      }

      const seq = ++navSeq;
      currentAppId = appId;
      cachedState = null;
      clearPendingTimers();
      clearMounted(doc);

      if (!forceFetch && sessionCache.has(appId)) {
        const mem = sessionCache.get(appId);
        cachedState = mem;
        if (mem.found) {
          scheduleRemountChecks(doc, seq);
        }
        if (mem.source !== "achievement" && !checkedAchApps.has(appId)) {
          runAchievementBackfill(doc, appId);
        }
        return;
      }

      try {
        const overview = window.appStore?.GetAppOverviewByAppID?.(appId);
        const lastPlayed = overview?.rt_last_time_played || 0;

        // Fast path: sync & render immediately from saved record / rt_last_time_played without blocking
        const fastRes = await callBackend("SyncFirstPlayed", {
          app_id: String(appId),
          timestamp: lastPlayed > 0 ? lastPlayed : 0,
          source: "last_played",
        });
        if (seq !== navSeq) return;

        if (fastRes?.success && fastRes?.found && fastRes?.data?.timestamp) {
          cachedState = {
            appId,
            found: true,
            timestamp: fastRes.data.timestamp,
            source: fastRes.data.source || "last_played",
          };
          sessionCache.set(appId, cachedState);
          mountDisplay(doc, appId, cachedState.timestamp, cachedState.source);
          scheduleRemountChecks(doc, seq);
        } else {
          cachedState = { appId, found: false };
          sessionCache.set(appId, cachedState);
        }

        // Prefer earliest unlocked achievement date in the background (non-blocking, retryable on timeout)
        if (cachedState?.source !== "achievement") {
          runAchievementBackfill(doc, appId);
        }
      } catch (err) {
        console.error("[First Played]", err);
      }
    }

    function attachRouterAndHeartbeat(doc) {
      activeDoc = doc;
      if (unlistenHistory) {
        try { unlistenHistory(); } catch {}
        unlistenHistory = null;
      }
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      clearPendingTimers();

      const tryBindHistory = () => {
        if (unlistenHistory) return true;
        const hist = getMainHistory();
        if (hist && typeof hist.listen === "function") {
          unlistenHistory = hist.listen(() => {
            onRouteOrHeartbeat(doc, false);
          });
          return true;
        }
        return false;
      };

      tryBindHistory();
      heartbeatTimer = setInterval(() => {
        tryBindHistory();
        onRouteOrHeartbeat(doc, false);
      }, 1500);

      onRouteOrHeartbeat(doc, true);
    }

    const SettingsPanel = () => {
      const [status, setStatus] = React.useState("");
      const [fmt, setFmt] = React.useState(getDateFormat());

      const selectStyle = {
        width: "100%",
        maxWidth: "180px",
        minWidth: 0,
        boxSizing: "border-box",
        padding: "5px 8px",
        borderRadius: "4px",
        border: "1px solid var(--gr-border, rgba(255, 255, 255, 0.16))",
        background: "var(--gr-bg, #171d25)",
        color: "var(--gr-text, #dcdedf)",
        fontSize: "12px",
      };

      return jsx.jsxs("div", {
        style: { width: "100%", maxWidth: "100%", boxSizing: "border-box", overflow: "hidden" },
        children: [
          jsx.jsx("div", {
            style: { fontSize: "16px", fontWeight: "bold", textTransform: "uppercase", letterSpacing: "1px" },
            children: "First Played",
          }),
          jsx.jsx("div", {
            style: { fontSize: "12px", color: "var(--gr-text-3, #8f98a0)", padding: "6px 0 12px", lineHeight: "1.4", overflowWrap: "anywhere" },
            children: "Displays each game's earliest known play date inside the Library Play Bar using unlocked achievement timestamps and play session history.",
          }),
          jsx.jsx(api.Field, {
            label: "Date Format",
            bottomSeparator: "standard",
            children: jsx.jsx("select", {
              value: fmt,
              style: selectStyle,
              onChange: (e) => {
                const next = e.target.value;
                setFmt(next);
                setDateFormat(next);
                if (activeDoc && cachedState?.found) {
                  clearMounted(activeDoc);
                  mountDisplay(activeDoc, cachedState.appId, cachedState.timestamp, cachedState.source);
                }
              },
              children: [
                jsx.jsx("option", { value: "dd/mm/yyyy", children: "DD/MM/YYYY" }, "dd/mm/yyyy"),
                jsx.jsx("option", { value: "yyyy-mm-dd", children: "YYYY-MM-DD (ISO)" }, "yyyy-mm-dd"),
                jsx.jsx("option", { value: "locale", children: "System Locale" }, "locale"),
              ],
            }),
          }),
          jsx.jsx(api.Field, {
            label: "Tracked Games",
            bottomSeparator: "standard",
            children: jsx.jsx(api.DialogButton, {
              onClick: async () => {
                try {
                  const data = await callBackend("GetStats");
                  if (!data?.success) return setStatus("Could not read stats.");
                  const earliest = data.earliest ? `, earliest ${formatDate(data.earliest)}` : "";
                  const ach = data.achievementCount ? ` (${data.achievementCount} from achievements)` : "";
                  setStatus(`${data.count} game(s) tracked${ach}${earliest}.`);
                } catch {
                  setStatus("Could not read stats.");
                }
              },
              style: { padding: "4px 12px", whiteSpace: "nowrap" },
              children: "View Stats",
            }),
          }),
          jsx.jsx(api.Field, {
            label: "Clear Saved Dates",
            bottomSeparator: "standard",
            children: jsx.jsx(api.DialogButton, {
              onClick: async () => {
                try {
                  await callBackend("ClearRecords");
                  sessionCache.clear();
                  checkedAchApps.clear();
                  cachedState = null;
                  if (activeDoc) clearMounted(activeDoc);
                  setStatus("All saved First Played records cleared.");
                } catch {
                  setStatus("Failed to clear records.");
                }
              },
              style: { padding: "4px 12px", whiteSpace: "nowrap" },
              children: "Clear",
            }),
          }),
          status && jsx.jsx("div", {
            style: { fontSize: "12px", color: "var(--gr-text-2, #c6d4df)", paddingTop: "8px", lineHeight: "1.4", overflowWrap: "anywhere" },
            children: status,
          }),
        ],
      });
    };

    const plugin = api.definePlugin(() => {
      api.Millennium.AddWindowCreateHook?.((ctx) => {
        if (!ctx.m_strName?.startsWith("SP Desktop_uid")) return;
        const doc = ctx.m_popup?.document;
        if (!doc?.body) return;
        attachRouterAndHeartbeat(doc);
      });

      try {
        const existing = window.g_PopupManager?.GetExistingPopup?.("SP Desktop_uid0");
        if (existing?.m_popup?.document?.body) {
          attachRouterAndHeartbeat(existing.m_popup.document);
        }
      } catch {}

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
