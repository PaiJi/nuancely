<script lang="ts">
  import { onMount, untrack } from "svelte";
  import type {
    BilingualBlockStyle,
    FloatingBallSide,
    NuancelySettings,
    PageTranslationMode,
    TargetLanguage,
    TranslateResult,
    TranslationStyle,
  } from "../lib/types.ts";
  import FloatingBall from "./FloatingBall.svelte";
  import SelectionPopover from "./SelectionPopover.svelte";

  export interface OverlayState {
    popover: {
      mode: "hidden" | "pill" | "card";
      x: number;
      anchorTop: number;
      anchorBottom: number;
      sourceText: string;
      loading: boolean;
      result: TranslateResult | null;
    };
    ball: {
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
    };
  }

  interface Props {
    initialState: OverlayState;
    registerUpdater: (fn: (next: OverlayState) => void) => void;
    onTranslateClick: () => void;
    onClosePopover: () => void;
    onToggleBilingual: () => void;
    onRescanPage: () => void;
    onRetryFailed: () => void;
    onToggleBallMenu: (open: boolean) => void;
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
    onUpdateBallPosition: (side: FloatingBallSide, topPercent: number) => void;
    onHideBallForSite: () => void;
    onOpenSettings: () => void;
  }

  let {
    initialState,
    registerUpdater,
    onTranslateClick,
    onClosePopover,
    onToggleBilingual,
    onRescanPage,
    onRetryFailed,
    onToggleBallMenu,
    onUpdatePagePrefs,
    onUpdateBallPosition,
    onHideBallForSite,
    onOpenSettings,
  }: Props = $props();

  let current = $state<OverlayState>(untrack(() => initialState));

  onMount(() => {
    registerUpdater((next) => {
      current = next;
    });
  });
</script>

<SelectionPopover
  mode={current.popover.mode}
  x={current.popover.x}
  anchorTop={current.popover.anchorTop}
  anchorBottom={current.popover.anchorBottom}
  sourceText={current.popover.sourceText}
  loading={current.popover.loading}
  result={current.popover.result}
  {onTranslateClick}
  onClose={onClosePopover}
/>

<FloatingBall
  visible={current.ball.visible}
  canHideForSite={current.ball.canHideForSite}
  side={current.ball.side}
  topPercent={current.ball.topPercent}
  bilingualActive={current.ball.bilingualActive}
  translating={current.ball.translating}
  failedCount={current.ball.failedCount}
  targetLang={current.ball.targetLang}
  translationStyle={current.ball.translationStyle}
  pageTranslationMode={current.ball.pageTranslationMode}
  bilingualBlockStyle={current.ball.bilingualBlockStyle}
  menuOpen={current.ball.menuOpen}
  {onToggleBilingual}
  {onRescanPage}
  {onRetryFailed}
  onToggleMenu={onToggleBallMenu}
  {onUpdatePagePrefs}
  onUpdatePosition={onUpdateBallPosition}
  onHideForSite={onHideBallForSite}
  {onOpenSettings}
/>
