<template>
  <n-tooltip placement="right" :disabled="!collapsed" :delay="300">
    <template #trigger>
      <router-link :to="to" :class="['sidebar-item', { collapsed }]" @click="$emit('navigate')">
        <span class="sidebar-item-icon-slot">
          <n-icon class="sidebar-item-icon" :size="16" :component="icon" />
          <span v-if="badge" class="sidebar-item-badge" />
        </span>
        <span :class="['sidebar-item-label', { hidden: collapsed }]">{{ label }}</span>
      </router-link>
    </template>
    {{ label }}
  </n-tooltip>
</template>

<script setup lang="ts">
import type { Component } from "vue";
import type { RouteLocationRaw } from "vue-router";
import { NIcon, NTooltip } from "naive-ui";

const {
  to,
  icon,
  label,
  collapsed = false,
  badge = false,
} = defineProps<{
  to: RouteLocationRaw;
  icon: Component;
  label: string;
  collapsed?: boolean;
  badge?: boolean;
}>();

defineEmits<{
  navigate: [];
}>();
</script>

<style lang="scss" scoped>
.sidebar-item {
  display: grid;
  grid-template-columns: var(--sidebar-item-slot, 40px) minmax(0, 1fr);
  align-items: center;
  width: 100%;
  min-height: 32px;
  padding: 0;
  border-radius: var(--radius-sm);
  text-decoration: none;
  color: var(--sidebar-text, var(--n-text-color));
  transition:
    background-color var(--duration-150) var(--ease-out),
    color var(--duration-150) var(--ease-out);
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;

  &.collapsed {
    grid-template-columns: var(--sidebar-item-slot, 40px) 0;
  }

  @media (hover: hover) {
    &:hover {
      background-color: var(--sidebar-hover-bg, var(--n-border-color));
    }
  }

  &:active {
    transform: scale(0.97);
    transition: transform var(--duration-150) var(--ease-out);
  }

  &.router-link-active {
    color: var(--sidebar-accent, var(--main-color));
    background-color: var(
      --sidebar-active-bg,
      color-mix(in srgb, var(--main-color) 14%, transparent)
    );
    font-weight: 600;

    .sidebar-item-icon {
      color: var(--sidebar-accent, var(--main-color));
    }
  }
}

.sidebar-item-icon-slot {
  position: relative;
  width: var(--sidebar-item-slot, 40px);
  min-width: var(--sidebar-item-slot, 40px);
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.sidebar-item-badge {
  position: absolute;
  top: 7px;
  right: 10px;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background-color: #f53f3f;
  box-shadow: 0 0 0 2px var(--app-shell-bg, var(--layout-bg, #fff));
}

.sidebar-item-icon {
  transition:
    color var(--duration-150) var(--ease-out),
    transform var(--duration-300) var(--ease-out);
}

.sidebar-item-label {
  min-width: 0;
  padding-right: 10px;
  font-size: var(--font-size-footnote);
  line-height: 18px;
  overflow: hidden;
  text-overflow: ellipsis;
  text-align: left;
  opacity: 1;
  transform: translateX(0);
  transition:
    opacity var(--duration-200) var(--ease-out) var(--duration-100),
    transform var(--duration-300) var(--ease-out);

  &.hidden {
    opacity: 0;
    transform: translateX(-4px);
    transition:
      opacity var(--duration-100) var(--ease-out),
      transform var(--duration-300) var(--ease-out);
  }
}
</style>
