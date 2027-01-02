<template>
  <!-- Crisp sliders glyph matching the right-rail player controls (plus-lighter). -->
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path
      d="M3.5 6.5H6.3M11.7 6.5H20.5M3.5 12H12.3M17.7 12H20.5M3.5 17.5H7.3M12.7 17.5H20.5"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
    />
    <circle cx="9" cy="6.5" r="2.4" stroke="currentColor" stroke-width="2" />
    <circle cx="15" cy="12" r="2.4" stroke="currentColor" stroke-width="2" />
    <circle cx="10" cy="17.5" r="2.4" stroke="currentColor" stroke-width="2" />
  </svg>
</template>

<style scoped>
svg,
path,
circle {
  mix-blend-mode: plus-lighter;
}
</style>
