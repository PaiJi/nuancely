<script lang="ts">
  interface Props {
    size?: number;
    class?: string;
  }

  let { size = 32, class: className = "" }: Props = $props();
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 128 128"
  fill="none"
  aria-hidden="true"
  class={className}
  style="display: block; flex-shrink: 0;"
>
  <rect width="128" height="128" rx="28" fill="#0F2B46" />
  <path
    d="M94 108L45 108A5 5 0 0 1 40 103L40 99.5Q40 96 42.5 93.5L93.5 42.5Q96 40 99.5 40L103 40A5 5 0 0 1 108 45L108 94A14 14 0 0 1 94 108Z"
    fill="#1D5B96"
  />
  <path
    d="M88 48L93.5 42.5Q96 40 99.5 40L103 40A5 5 0 0 1 108 45L108 94A14 14 0 0 1 94 108L45 108A5 5 0 0 1 40 103L40 99.5Q40 96 42.5 93.5L48 88L74 88A14 14 0 0 0 88 74Z"
    fill="#5BA4E6"
  />
  <path
    d="M34 20L83 20A5 5 0 0 1 88 25L88 28.5Q88 32 85.5 34.5L34.5 85.5Q32 88 28.5 88L25 88A5 5 0 0 1 20 83L20 34A14 14 0 0 1 34 20Z"
    fill="#F8FAFC"
  />
</svg>
