import type {
  ModelsResult,
  ProviderConfig,
  RuntimeMessage,
  SyncRulesResult,
  TranslateBatchPayload,
  TranslateBatchResult,
  TranslatePayload,
  TranslateResult,
} from "./types.ts";

export async function requestTranslation(
  payload: TranslatePayload,
): Promise<TranslateResult> {
  const message: RuntimeMessage = {
    type: "TRANSLATE_TEXT",
    payload,
  };
  return (await browser.runtime.sendMessage(message)) as TranslateResult;
}

export async function requestBatchTranslation(
  payload: TranslateBatchPayload,
): Promise<TranslateBatchResult> {
  const message: RuntimeMessage = {
    type: "TRANSLATE_BATCH",
    payload,
  };
  return (await browser.runtime.sendMessage(message)) as TranslateBatchResult;
}

export async function requestProviderModels(
  provider: ProviderConfig,
): Promise<ModelsResult> {
  const message: RuntimeMessage = {
    type: "FETCH_MODELS",
    payload: { provider },
  };
  return (await browser.runtime.sendMessage(message)) as ModelsResult;
}

export async function requestSyncSiteRules(
  url: string,
): Promise<SyncRulesResult> {
  const message: RuntimeMessage = {
    type: "SYNC_SITE_RULES",
    payload: { url },
  };
  return (await browser.runtime.sendMessage(message)) as SyncRulesResult;
}

export async function requestOpenPopupSettings(): Promise<void> {
  const message: RuntimeMessage = { type: "OPEN_POPUP_SETTINGS" };
  await browser.runtime.sendMessage(message);
}

export async function sendTabMessage<T = unknown>(
  tabId: number,
  message: RuntimeMessage,
): Promise<T> {
  try {
    return (await browser.tabs.sendMessage(tabId, message)) as T;
  } catch {
    // Tab may have been opened before the extension was reloaded; reinject and retry once.
    await browser.scripting.executeScript({
      target: { tabId },
      files: ["/content-scripts/content.js"],
    });
    await new Promise((resolve) => setTimeout(resolve, 80));
    return (await browser.tabs.sendMessage(tabId, message)) as T;
  }
}
