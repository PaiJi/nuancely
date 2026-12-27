<script lang="ts">
  import {
    LANGUAGE_LABELS,
    STYLE_LABELS,
    type BilingualBlockStyle,
    type FloatingBallSide,
    type NuancelySettings,
    type PageTranslationMode,
    type TargetLanguage,
    type TranslationStyle,
  } from "../lib/types.ts";
  import BrandLogo from "./BrandLogo.svelte";

  interface Props {
    visible: boolean;
    canHideForSite: boolean;
    side: FloatingBallSide;
    topPercent: number;
    bilingualActive: boolean;
    translating: boolean;
    failedCount: number;
    targetLang: TargetLanguage;
    translationStyle: TranslationStyle;
    pageTranslationMode: PageTranslationMode;
    bilingualBlockStyle: BilingualBlockStyle;
    menuOpen: boolean;
    onToggleBilingual: () => void;
    onRescanPage: () => void;
    onRetryFailed: () => void;
    onToggleMenu: (open: boolean) => void;
    onUpdatePagePrefs: (
      patch: Partial<
        Pick<
          NuancelySettings,
          | "targetLang"
          | "translationStyle"
          | "bilingualBlockStyle"
          | "pageTranslationMode"
        >
      >,
    ) => void;
    onUpdatePosition: (side: FloatingBallSide, topPercent: number) => void;
    onHideForSite: () => void;
    onOpenSettings: () => void;
  }

  let {
    visible,
    canHideForSite,
    side,
    topPercent,
    bilingualActive,
    translating,
    failedCount,
    targetLang,
    translationStyle,
    pageTranslationMode,
    bilingualBlockStyle,
    menuOpen,
    onToggleBilingual,
    onRescanPage,
    onRetryFailed,
    onToggleMenu,
    onUpdatePagePrefs,
    onUpdatePosition,
    onHideForSite,
    onOpenSettings,
  }: Props = $props();

  let dragging = $state(false);
  let dragSide = $state<FloatingBallSide>("right");
  let dragTop = $state(62);
  let rescanFlashed = $state(false);
  let rescanTimer: ReturnType<typeof setTimeout> | undefined;
  let startX = 0;
  let startY = 0;
  let moved = false;
  let downAction: "main" | "menu" = "main";

  const effectiveSide = $derived(dragging ? dragSide : side);
  const isHorizontalEdge = $derived(
    effectiveSide === "top" || effectiveSide === "bottom",
  );
  const effectiveOffset = $derived(
    Math.max(8, Math.min(92, dragging ? dragTop : topPercent)),
  );
  const panelAlign = $derived(
    effectiveOffset > 68 ? "end" : effectiveOffset < 32 ? "start" : "center",
  );

  const languages = Object.entries(LANGUAGE_LABELS) as Array<
    [TargetLanguage, string]
  >;
  const styles = Object.entries(STYLE_LABELS) as Array<
    [TranslationStyle, string]
  >;

  function handlePointerDown(event: PointerEvent) {
    if (event.button !== 0) return;
    const target = event.target as Element | null;
    downAction = target?.closest("[data-nc-sub-btn]") ? "menu" : "main";

    const el = event.currentTarget as HTMLElement;
    el.setPointerCapture(event.pointerId);
    startX = event.clientX;
    startY = event.clientY;
    moved = false;
    dragSide = side;
    dragTop = topPercent;
  }

  function handlePointerMove(event: PointerEvent) {
    const el = event.currentTarget as HTMLElement;
    if (!el.hasPointerCapture(event.pointerId)) return;

    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    if (!moved && Math.hypot(dx, dy) > 5) {
      moved = true;
      dragging = true;
      if (menuOpen) {
        onToggleMenu(false);
      }
    }
    if (!moved) return;

    const vh = Math.max(window.innerHeight, 1);
    const vw = Math.max(window.innerWidth, 1);
    const dLeft = event.clientX;
    const dRight = vw - event.clientX;
    const dTop = event.clientY;
    const dBottom = vh - event.clientY;
    const minDist = Math.min(dLeft, dRight, dTop, dBottom);

    if (minDist === dTop) {
      dragSide = "top";
      dragTop = Math.max(8, Math.min(92, (event.clientX / vw) * 100));
    } else if (minDist === dBottom) {
      dragSide = "bottom";
      dragTop = Math.max(8, Math.min(92, (event.clientX / vw) * 100));
    } else if (minDist === dLeft) {
      dragSide = "left";
      dragTop = Math.max(8, Math.min(92, (event.clientY / vh) * 100));
    } else {
      dragSide = "right";
      dragTop = Math.max(8, Math.min(92, (event.clientY / vh) * 100));
    }
  }

  function handlePointerUp(event: PointerEvent) {
    const el = event.currentTarget as HTMLElement;
    if (el.hasPointerCapture(event.pointerId)) {
      el.releasePointerCapture(event.pointerId);
    }
    if (moved) {
      dragging = false;
      moved = false;
      onUpdatePosition(dragSide, Math.round(dragTop * 10) / 10);
      return;
    }
    if (downAction === "menu") {
      onToggleMenu(!menuOpen);
    } else {
      onToggleBilingual();
    }
  }

  function handlePointerCancel(event: PointerEvent) {
    const el = event.currentTarget as HTMLElement;
    if (el.hasPointerCapture(event.pointerId)) {
      el.releasePointerCapture(event.pointerId);
    }
    dragging = false;
    moved = false;
  }

  function handleMainKeydown(event: KeyboardEvent) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onToggleBilingual();
    }
  }

  function handleGearKeydown(event: KeyboardEvent) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      event.stopPropagation();
      onToggleMenu(!menuOpen);
    }
  }

  function spinCompositor(node: SVGSVGElement) {
    const anim = node.animate(
      [{ transform: "rotate(0deg)" }, { transform: "rotate(360deg)" }],
      { duration: 680, iterations: Infinity, easing: "linear" },
    );
    return () => {
      anim.cancel();
    };
  }

  function handleHideClick(event: MouseEvent) {
    event.stopPropagation();
    onHideForSite();
  }

  function handleOpenSettingsClick(event: MouseEvent) {
    event.stopPropagation();
    onOpenSettings();
  }

  function handleRescanClick(event: MouseEvent) {
    event.stopPropagation();
    onRescanPage();
    rescanFlashed = true;
    if (rescanTimer) clearTimeout(rescanTimer);
    rescanTimer = setTimeout(() => {
      rescanFlashed = false;
    }, 1200);
  }
</script>

{#if visible}
  <div
    class={[
      "nc-float-wrap",
      `is-${effectiveSide}`,
      { "is-open": menuOpen, "is-dragging": dragging },
    ]}
    style={
      isHorizontalEdge
        ? `left: ${effectiveOffset}%;`
        : `top: ${effectiveOffset}%;`
    }
  >
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class={[
        "nc-dock-shell",
        {
          "is-active": bilingualActive,
          "is-translating": translating,
          "is-menu-open": menuOpen,
        },
      ]}
      onpointerdown={handlePointerDown}
      onpointermove={handlePointerMove}
      onpointerup={handlePointerUp}
      onpointercancel={handlePointerCancel}
    >
      <button
        type="button"
        class="nc-dock-main"
        aria-label={bilingualActive ? "恢复原文" : "立即翻译"}
        title={
          bilingualActive
            ? "知意 Nuancely · 点击恢复原文（可拖动）"
            : "知意 Nuancely · 点击立即翻译（可拖动）"
        }
        onkeydown={handleMainKeydown}
      >
        <div class="nc-logo-slot">
          {#if translating}
            <svg
              {@attach spinCompositor}
              width="20"
              height="20"
              viewBox="0 0 20 20"
              fill="none"
              style="display: block; will-change: transform;"
              aria-label="正在翻译"
            >
              <circle
                cx="10"
                cy="10"
                r="7.5"
                stroke="rgba(255, 255, 255, 0.26)"
                stroke-width="2.3"
              />
              <path
                d="M17.5 10a7.5 7.5 0 0 0-7.5-7.5"
                stroke="#FFFFFF"
                stroke-width="2.3"
                stroke-linecap="round"
              />
            </svg>
          {:else}
            <BrandLogo size={20} />
            {#if bilingualActive && failedCount > 0}
              <span class="nc-badge-error" aria-hidden="true">
                {failedCount > 9 ? "9+" : failedCount}
              </span>
            {:else if bilingualActive}
              <span class="nc-dot-active" aria-hidden="true"></span>
            {/if}
          {/if}
        </div>
      </button>

      <button
        type="button"
        class={["nc-dock-gear", { "is-open": menuOpen }]}
        data-nc-sub-btn="menu"
        aria-label="快捷设置"
        aria-expanded={menuOpen}
        title="快捷设置（可拖动）"
        onkeydown={handleGearKeydown}
      >
        <svg
          viewBox="0 0 16 16"
          fill="none"
          width="13"
          height="13"
          aria-hidden="true"
        >
          <path
            d="M6.8 2.2h2.4l.4 1.7a4.6 4.6 0 0 1 1.1.6l1.7-.5 1.2 2.1-1.3 1.2a4.6 4.6 0 0 1 0 1.3l1.3 1.2-1.2 2.1-1.7-.5a4.6 4.6 0 0 1-1.1.6l-.4 1.7H6.8l-.4-1.7a4.6 4.6 0 0 1-1.1-.6l-1.7.5-1.2-2.1 1.3-1.2a4.6 4.6 0 0 1 0-1.3L2.4 6.1 3.6 4l1.7.5c.3-.2.7-.4 1.1-.6l.4-1.7Z"
            stroke="currentColor"
            stroke-width="1.3"
            stroke-linejoin="round"
          />
          <circle
            cx="8"
            cy="8"
            r="1.9"
            stroke="currentColor"
            stroke-width="1.3"
          />
        </svg>
      </button>
    </div>

    {#if menuOpen}
      <div
        class={[
          "nc-menu",
          isHorizontalEdge
            ? {
                "h-start": panelAlign === "start",
                "h-center": panelAlign === "center",
                "h-end": panelAlign === "end",
              }
            : {
                "v-start": panelAlign === "start",
                "v-center": panelAlign === "center",
                "v-end": panelAlign === "end",
              },
        ]}
        role="dialog"
        aria-label="Nuancely 悬浮球快捷设置"
      >
        <div class="nc-menu-header">
          <div class="nc-menu-brand">
            <BrandLogo size={16} />
            <span>知意快捷控制</span>
          </div>
        </div>

        <div class="nc-menu-actions">
          <button
            type="button"
            class={["nc-primary-btn", { "is-active": bilingualActive }]}
            onclick={onToggleBilingual}
          >
            {bilingualActive ? "恢复原文" : "立即翻译"}
          </button>
          {#if bilingualActive}
            <button
              type="button"
              class="nc-rescan-btn"
              title="不刷新网页，重新扫描延迟加载的可翻译内容"
              onclick={handleRescanClick}
            >
              {rescanFlashed ? "✓ 已扫描" : "↻ 重新扫描"}
            </button>
          {/if}
        </div>
        {#if bilingualActive && failedCount > 0}
          <div class="nc-error-row">
            <span>{failedCount} 处翻译失败</span>
            <button type="button" class="nc-retry-btn" onclick={onRetryFailed}>
              重试全部
            </button>
          </div>
        {/if}

        <div class="nc-field">
          <label class="nc-field-label" for="nc-float-lang">目标语言</label>
          <select
            id="nc-float-lang"
            class="nc-select"
            value={targetLang}
            onchange={(e) =>
              onUpdatePagePrefs({
                targetLang: (e.currentTarget as HTMLSelectElement)
                  .value as TargetLanguage,
              })
            }
          >
            {#each languages as [code, label]}
              <option value={code}>{label}</option>
            {/each}
          </select>
        </div>

        <div class="nc-field">
          <span class="nc-field-label">翻译风格</span>
          <div class="nc-seg-3">
            {#each styles as [code, label]}
              <button
                type="button"
                class={[
                  "nc-seg-btn",
                  { "is-selected": translationStyle === code },
                ]}
                onclick={() => onUpdatePagePrefs({ translationStyle: code })}
              >
                {label}
              </button>
            {/each}
          </div>
        </div>

        <div class="nc-field">
          <span class="nc-field-label">显示模式</span>
          <div class="nc-seg-2">
            <button
              type="button"
              class={[
                "nc-seg-btn",
                { "is-selected": pageTranslationMode === "bilingual" },
              ]}
              onclick={() =>
                onUpdatePagePrefs({ pageTranslationMode: "bilingual" })
              }
            >
              双语对照
            </button>
            <button
              type="button"
              class={[
                "nc-seg-btn",
                { "is-selected": pageTranslationMode === "replace" },
              ]}
              onclick={() =>
                onUpdatePagePrefs({ pageTranslationMode: "replace" })
              }
            >
              替换原文
            </button>
          </div>
        </div>

        {#if pageTranslationMode === "bilingual"}
          <div class="nc-field">
            <span class="nc-field-label">双语样式</span>
            <div class="nc-seg-2">
              <button
                type="button"
                class={[
                  "nc-seg-btn",
                  { "is-selected": bilingualBlockStyle === "accent" },
                ]}
                onclick={() =>
                  onUpdatePagePrefs({ bilingualBlockStyle: "accent" })
                }
              >
                侧边竖线
              </button>
              <button
                type="button"
                class={[
                  "nc-seg-btn",
                  { "is-selected": bilingualBlockStyle === "underline" },
                ]}
                onclick={() =>
                  onUpdatePagePrefs({ bilingualBlockStyle: "underline" })
                }
              >
                下划线
              </button>
            </div>
          </div>
        {/if}

        <div class="nc-menu-footer">
          {#if canHideForSite}
            <button
              type="button"
              class="nc-hide-link"
              onclick={handleHideClick}
            >
              在此网站隐藏
            </button>
          {:else}
            <span></span>
          {/if}
          <button
            type="button"
            class="nc-settings-link"
            onclick={handleOpenSettingsClick}
          >
            设置
          </button>
        </div>
      </div>
    {/if}
  </div>
{/if}
