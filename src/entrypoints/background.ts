import { sendTabMessage } from "../lib/messaging.ts";
import {
  DEFAULT_RULES_SUBSCRIPTION_URL,
  RULES_SCHEMA_VERSION,
} from "../lib/siteRules.ts";
import {
  getSettings,
  getSubscribedRules,
  saveSubscribedRules,
} from "../lib/storage.ts";
import {
  fetchExternalSiteRules,
  fetchProviderModels,
  translateBatchWithProvider,
  translateWithProvider,
} from "../lib/translator.ts";
import type { RuntimeMessage } from "../lib/types.ts";

const MENU_ID = "nuancely-translate-selection";
let initialRulesSyncPromise: Promise<void> | null = null;

async function syncRulesFromUrl(rawUrl: string) {
  const url = rawUrl.trim() || DEFAULT_RULES_SUBSCRIPTION_URL;
  const res = await fetchExternalSiteRules(url);
  if (res.error) {
    return { count: 0, updatedAt: 0, error: res.error };
  }
  const updatedAt = Date.now();
  await saveSubscribedRules({
    url,
    rules: res.rules,
    updatedAt,
    version: RULES_SCHEMA_VERSION,
  });
  return { count: res.rules.length, updatedAt };
}

function ensureInitialSubscribedRules() {
  if (initialRulesSyncPromise) return initialRulesSyncPromise;
  initialRulesSyncPromise = getSubscribedRules()
    .then(async (stored) => {
      if (
        (stored.rules.length === 0 && stored.updatedAt === 0) ||
        stored.version !== RULES_SCHEMA_VERSION
      ) {
        await syncRulesFromUrl(stored.url || DEFAULT_RULES_SUBSCRIPTION_URL);
      }
    })
    .catch(() => {
      // Ignore offline startup failures; user can retry manually in settings
    })
    .finally(() => {
      initialRulesSyncPromise = null;
    });
  return initialRulesSyncPromise;
}

export default defineBackground(() => {
  void ensureInitialSubscribedRules();

  browser.runtime.onInstalled.addListener(() => {
    void ensureInitialSubscribedRules();
    browser.contextMenus.removeAll(() => {
      browser.contextMenus.create({
        id: MENU_ID,
        title:
          browser.i18n.getMessage("ctxTranslateSelection") ||
          "Translate selection with Nuancely",
        contexts: ["selection"],
      });
    });
  });

  browser.runtime.onStartup.addListener(() => {
    void ensureInitialSubscribedRules();
  });

  browser.contextMenus.onClicked.addListener(async (info, tab) => {
    if (info.menuItemId !== MENU_ID || !tab?.id || !info.selectionText) return;
    const message: RuntimeMessage = {
      type: "SHOW_SELECTION_TRANSLATION",
      payload: { text: info.selectionText },
    };
    try {
      await sendTabMessage(tab.id, message);
    } catch {
      // Content script unavailable on restricted pages (chrome://, Web Store, etc.)
    }
  });

  browser.commands.onCommand.addListener(async (command) => {
    if (command !== "toggle-bilingual") return;
    const [tab] = await browser.tabs.query({
      active: true,
      currentWindow: true,
    });
    if (!tab?.id) return;
    const message: RuntimeMessage = { type: "TOGGLE_PAGE_BILINGUAL" };
    try {
      await sendTabMessage(tab.id, message);
    } catch {
      // Ignore restricted tabs
    }
  });

  browser.runtime.onMessage.addListener((message: RuntimeMessage) => {
    if (message?.type === "TRANSLATE_TEXT") {
      return getSettings().then((settings) =>
        translateWithProvider(message.payload, settings),
      );
    }
    if (message?.type === "TRANSLATE_BATCH") {
      return getSettings().then((settings) =>
        translateBatchWithProvider(message.payload, settings),
      );
    }
    if (message?.type === "FETCH_MODELS") {
      return fetchProviderModels(message.payload.provider);
    }
    if (message?.type === "SYNC_SITE_RULES") {
      return syncRulesFromUrl(message.payload.url);
    }
    if (message?.type === "OPEN_POPUP_SETTINGS") {
      return browser.storage.local
        .set({
          "nuancely:pending_view": { view: "settings", at: Date.now() },
        })
        .then(async () => {
          if (typeof browser.action?.openPopup === "function") {
            try {
              await browser.action.openPopup();
              return { ok: true };
            } catch {
              // Fallback to opening popup page in a tab if openPopup fails
            }
          }
          await browser.storage.local.remove("nuancely:pending_view");
          await browser.tabs.create({
            url: browser.runtime.getURL("/popup.html#settings"),
          });
          return { ok: true };
        });
    }
    return undefined;
  });
});
