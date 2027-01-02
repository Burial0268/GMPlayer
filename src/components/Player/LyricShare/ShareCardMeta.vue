<template>
  <!-- The image's footer: artwork, title and artist, the app mark. -->
  <div class="meta">
    <img class="cover" :src="cover" alt="" />
    <div class="text">
      <div class="title">{{ name }}</div>
      <div class="artist">{{ artists }}</div>
    </div>
    <div class="brand">
      <img src="/images/logo/favicon.png" alt="" />
      <span class="brand-name">GMPlayer</span>
    </div>
  </div>
</template>

<script setup lang="ts">
defineProps<{ name?: string; artists: string; cover: string }>();
</script>

<style lang="scss" scoped>
// Lengths are in the image's 1080-wide units (`--card-*`), at the phone card's size.
.meta {
  display: flex;
  align-items: center;
  gap: calc(28 * var(--card-unit));
  padding: calc(var(--card-gap) * var(--card-unit)) calc(var(--card-pad) * var(--card-unit))
    calc(var(--card-pad) * var(--card-unit));

  .cover {
    width: calc(var(--card-cover) * var(--card-unit));
    height: calc(var(--card-cover) * var(--card-unit));
    border-radius: calc(14 * var(--card-unit));
    object-fit: cover;
    box-shadow: 0 4px 12px rgb(0 0 0 / 0.3);
  }

  .text {
    flex: 1;
    min-width: 0;
  }

  .title,
  .artist {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .title {
    font-size: calc(38 * var(--card-unit));
    font-weight: 700;
    opacity: 0.8;
  }

  .artist {
    font-size: calc(30 * var(--card-unit));
    font-weight: 500;
    opacity: 0.7;
  }

  .brand {
    display: flex;
    align-items: center;
    gap: calc(12 * var(--card-unit));
    font-size: calc(28 * var(--card-unit));
    font-weight: 600;
    opacity: 0.8;

    img {
      width: calc(var(--card-logo) * var(--card-unit));
      height: calc(var(--card-logo) * var(--card-unit));
    }
  }
}

// Blended onto the card's own backdrop canvas, as its lines are. The cover stays source-over.
.text,
.brand-name {
  color: var(--main-cover-mix-color, rgb(239, 239, 239));
  mix-blend-mode: plus-lighter;
}
</style>
