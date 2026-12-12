<template>
  <n-tooltip placement="right" :disabled="!collapsed" :delay="300">
    <template #trigger>
      <div
        v-button
        :class="['sidebar-playlist-item', { collapsed, active }]"
        :aria-current="active ? 'page' : undefined"
        @click="$emit('navigate', id)"
        @contextmenu="$emit('menu', $event)"
      >
        <span class="sidebar-playlist-cover-slot">
          <img
            class="sidebar-playlist-cover"
            :src="
              cover
                ? cover.replace(/^http:/, 'https:') + '?param=50y50'
                : '/images/fallback/cover.svg'
            "
            alt="cover"
            loading="lazy"
          />
        </span>
        <span :class="['sidebar-playlist-name text-hidden', { hidden: collapsed }]">{{
          name
        }}</span>
      </div>
    </template>
    {{ name }}
  </n-tooltip>
</template>

<script setup lang="ts">
import { vButton } from "@/utils/ui/buttonRole";
import { NTooltip } from "naive-ui";

const {
  id,
  cover = "",
  name,
  collapsed = false,
  active = false,
} = defineProps<{
  id: number;
  cover?: string;
  name: string;
  collapsed?: boolean;
  /** This playlist is the open page. */
  active?: boolean;
}>();

defineEmits<{
  navigate: [id: number];
  menu: [event: MouseEvent];
}>();
</script>

<style lang="scss" scoped>
.sidebar-playlist-item {
  display: grid;
  grid-template-columns: var(--sidebar-item-slot, 40px) minmax(0, 1fr);
  align-items: center;
  width: 100%;
  min-height: 31px;
  padding: 0;
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: background-color var(--duration-200) var(--ease-out);
  overflow: hidden;
  white-space: nowrap;

  &.collapsed {
    grid-template-columns: var(--sidebar-item-slot, 40px) 0;
  }

  @media (hover: hover) {
    &:hover {
      background-color: var(--sidebar-hover-bg, var(--n-border-color));
    }
  }

  &:active {
    transform: scale(0.98);
  }

  // Same mark as SidebarItem's .router-link-active.
  &.active {
    background-color: var(
      --sidebar-active-bg,
      color-mix(in srgb, var(--main-color) 14%, transparent)
    );

    .sidebar-playlist-name {
      color: var(--sidebar-accent, var(--main-color));
      font-weight: 600;
    }
  }
}

.sidebar-playlist-cover-slot {
  width: var(--sidebar-item-slot, 40px);
  min-width: var(--sidebar-item-slot, 40px);
  height: 31px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.sidebar-playlist-cover {
  width: 22px;
  height: 22px;
  min-width: 22px;
  border-radius: var(--radius-sm);
  object-fit: cover;
  transition: border-radius var(--duration-200) var(--ease-out);

  .collapsed & {
    border-radius: var(--radius-pill);
  }
}

.sidebar-playlist-name {
  min-width: 0;
  padding-right: 10px;
  font-size: var(--font-size-footnote);
  line-height: 18px;
  color: var(--sidebar-text, var(--n-text-color));
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  opacity: 1;
  transform: translateX(0);
  transition:
    opacity var(--duration-200) ease var(--duration-100),
    transform var(--duration-300) ease;

  &.hidden {
    opacity: 0;
    transform: translateX(-4px);
    transition:
      opacity var(--duration-100) ease,
      transform var(--duration-300) ease;
  }
}
</style>
