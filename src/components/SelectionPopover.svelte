<script lang="ts">
  import { onMount } from "svelte";
  import { computePopoverPosition } from "../lib/selectionPosition.ts";
  import type { TranslateResult } from "../lib/types.ts";
  import BrandLogo from "./BrandLogo.svelte";

  interface Props {
    mode: "hidden" | "pill" | "card";
    x: number;
    anchorTop: number;
    anchorBottom: number;
    sourceText: string;
    loading: boolean;
    result: TranslateResult | null;
    onTranslateClick: () => void;
    onClose: () => void;
  }

  let {
    mode,
    x,
    anchorTop,
    anchorBottom,
    sourceText,
    loading,
    result,
    onTranslateClick,
    onClose,
  }: Props = $props();

  let copied = $state(false);
  let viewportWidth = $state(
    typeof window !== "undefined" ? window.innerWidth : 1200,
  );
  let viewportHeight = $state(
    typeof window !== "undefined" ? window.innerHeight : 800,
  );
  let cardHeight = $state(176);

  onMount(() => {
    const syncViewport = () => {
      viewportWidth = window.innerWidth;
      viewportHeight = window.innerHeight;
    };
    syncViewport();
    window.addEventListener("resize", syncViewport, { passive: true });
    return () => {
      window.removeEventListener("resize", syncViewport);
    };
  });

  function measureCard(node: HTMLDivElement) {
    const updateHeight = () => {
      const h = node.getBoundingClientRect().height;
      if (h > 0) {
        cardHeight = h;
      }
    };
    updateHeight();
    const ro = new ResizeObserver(updateHeight);
    ro.observe(node);
    return () => {
      ro.disconnect();
    };
  }

  const pos = $derived(
    computePopoverPosition({
      mode: mode === "card" ? "card" : "pill",
      anchor: { x, anchorTop, anchorBottom },
      viewportWidth,
      viewportHeight,
      cardWidth: 320,
      cardHeight,
    }),
  );

  async function copyTranslation() {
    if (!result?.translatedText) return;
    try {
      await navigator.clipboard.writeText(result.translatedText);
      copied = true;
      setTimeout(() => {
        copied = false;
      }, 1500);
    } catch {
      // Clipboard blocked on some pages
    }
  }
</script>

{#if mode === "pill"}
  <button
    type="button"
    class="nc-pill"
    style="left: {pos.x}px; top: {pos.y}px;"
    title="知意 Nuancely 翻译"
    onclick={onTranslateClick}
  >
    译
  </button>
{:else if mode === "card"}
  <div
    {@attach measureCard}
    class="nc-card"
    style="left: {pos.x}px; top: {pos.y}px;"
    role="dialog"
    aria-label="Nuancely Translation"
  >
    <div class="nc-header">
      <div class="nc-brand">
        <BrandLogo size={19} />
        <span class="nc-title">知意 Nuancely</span>
      </div>
      <div class="nc-actions">
        {#if result?.translatedText}
          <button
            type="button"
            class="nc-icon-btn"
            onclick={copyTranslation}
            title="复制译文"
          >
            {copied ? "已复制" : "复制"}
          </button>
        {/if}
        <button
          type="button"
          class="nc-close-btn"
          onclick={onClose}
          aria-label="关闭"
        >
          ×
        </button>
      </div>
    </div>

    <div class="nc-body">
      <p class="nc-source">{sourceText}</p>
      <div class="nc-divider"></div>

      {#if loading}
        <div class="nc-loading">
          <div class="nc-shimmer"></div>
          <div class="nc-shimmer short"></div>
        </div>
      {:else if result?.error}
        <p class="nc-error">{result.error}</p>
      {:else if result}
        <p class="nc-translation">{result.translatedText}</p>
        {#if result.isMock}
          <p class="nc-hint">
            当前为本地预览模式。点击扩展栏图标 → 设置，填入兼容 OpenAI 的 API
            Key 即可启用真实 AI 语境翻译。
          </p>
        {/if}
      {/if}
    </div>
  </div>
{/if}
