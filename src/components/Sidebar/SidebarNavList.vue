<template>
  <n-virtual-list
    :class="['sidebar-scroll sidebar-virtual', mode]"
    :items="items"
    :item-size="38"
    key-field="key"
    :show-scrollbar="false"
    @scroll="$emit('scroll', $event)"
  >
    <template #default="{ item }">
      <div :class="['sidebar-virtual-row', mode, { 'type-section': item.type === 'section' }]">
        <SidebarItem
          v-if="item.type === 'route'"
          :to="item.to"
          :icon="item.icon"
          :label="item.label"
          :collapsed="folded"
        />
        <SidebarPlaylistItem
          v-else-if="item.type === 'playlist'"
          :id="item.id"
          :cover="item.cover"
          :name="item.name"
          :collapsed="folded"
          :active="item.id === openPlaylist"
          @navigate="$emit('navigate', $event)"
          @menu="$emit('menu', $event, item.id)"
        />
        <div
          v-else-if="item.type === 'section'"
          class="sidebar-section-header sidebar-virtual-section-header"
          @click="$emit('toggle', item.section)"
        >
          <button
            type="button"
            class="section-toggle"
            :aria-expanded="open[item.section]"
            @click.stop="$emit('toggle', item.section)"
          >
            <span class="s-label">{{ item.label }}</span>
          </button>
          <div class="section-actions">
            <HintTooltip v-if="item.canCreate" placement="top" :label="$t('menu.create')">
              <!-- Stopped: the header itself folds the section. -->
              <n-icon
                v-button
                :aria-label="$t('menu.create')"
                class="section-action"
                :size="15"
                :component="Plus"
                @click.stop="$emit('create')"
              />
            </HintTooltip>
            <n-icon
              class="section-chevron"
              :class="{ open: open[item.section] }"
              :size="13"
              :component="Right"
            />
          </div>
        </div>
        <n-skeleton
          v-else-if="item.type === 'skeleton'"
          :height="32"
          :width="folded ? 32 : '100%'"
          :round="true"
        />
        <div v-else-if="item.type === 'empty'" class="sidebar-empty">{{ item.label }}</div>
        <div v-else class="sidebar-virtual-divider" />
      </div>
    </template>
  </n-virtual-list>
</template>

<script setup lang="ts">
/** The sidebar's rows, wide or folded to icons. */
import { computed } from "vue";
import { NIcon, NSkeleton, NVirtualList } from "naive-ui";
import { Plus, Right } from "@icon-park/vue-next";
import HintTooltip from "@/components/Common/HintTooltip.vue";
import { vButton } from "@/utils/ui/buttonRole";
import SidebarItem from "./SidebarItem.vue";
import SidebarPlaylistItem from "./SidebarPlaylistItem.vue";
import type { NavItem, NavSection } from "./useNavItems";

const { items, open, openPlaylist, folded } = defineProps<{
  items: NavItem[];
  /** Which sections show their rows. */
  open: Record<NavSection, boolean>;
  /** The playlist that is the open page. */
  openPlaylist: number | null;
  folded: boolean;
}>();
defineEmits<{
  scroll: [event: Event];
  toggle: [section: NavSection];
  create: [];
  navigate: [id: number];
  menu: [event: MouseEvent, id: number];
}>();

const mode = computed(() => (folded ? "collapsed" : "expanded"));
</script>

<style lang="scss" scoped>
.sidebar-scroll {
  height: 100%;
  min-height: 0;
  max-height: 100%;
  min-width: 0;
  width: 100%;
  overflow: hidden;
  overscroll-behavior: contain;
}

.sidebar-virtual {
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
  overscroll-behavior: contain;
  scrollbar-width: none;
  touch-action: pan-y;

  :deep(.v-vl),
  :deep(.v-vl-items),
  :deep(.n-virtual-list) {
    overflow-x: hidden !important;
    overscroll-behavior: contain;
  }

  :deep(.v-vl) {
    scrollbar-width: none;
  }

  :deep(.v-vl::-webkit-scrollbar) {
    display: none;
  }

  &.expanded,
  &.expanded :deep(.v-vl),
  &.expanded :deep(.v-vl-items),
  &.expanded :deep(.n-virtual-list) {
    width: 100% !important;
    min-width: 0 !important;
    max-width: 100% !important;
  }

  &.collapsed,
  &.collapsed :deep(.v-vl),
  &.collapsed :deep(.v-vl-items),
  &.collapsed :deep(.n-virtual-list) {
    width: 56px !important;
    min-width: 56px !important;
    max-width: 56px !important;
  }
}

.sidebar-virtual-row {
  height: 38px;
  display: flex;
  align-items: center;
  overflow: hidden;
  box-sizing: border-box;

  &.expanded {
    width: 100%;
    min-width: 0;
    padding: 2px 8px;
    justify-content: stretch;
  }

  &.collapsed {
    width: 56px;
    min-width: 56px;
    max-width: 56px;
    padding-inline: 8px;
    justify-content: center;
  }

  &.type-section {
    padding-top: 4px;
  }
}

.sidebar-virtual-divider {
  width: 14px;
  height: 1px;
  border-radius: var(--radius-pill);
  background-color: var(--sidebar-divider);
}

.sidebar-section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 24px;
  color: var(--sidebar-text-secondary);
  padding: 1px 7px 3px 11px;
  white-space: nowrap;
  overflow: hidden;
  cursor: pointer;
  opacity: 1;
  position: relative;
  transition:
    color var(--duration-200),
    opacity 0.18s ease,
    padding 0.22s ease;

  .section-toggle {
    appearance: none;
    flex: 1;
    min-width: 0;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  span {
    opacity: 1;
    transition: opacity var(--duration-200) var(--ease-out);
  }

  .section-actions {
    display: flex;
    align-items: center;
    gap: 2px;
    flex-shrink: 0;
  }

  .section-action {
    // Only shown on hover/focus of the header: a permanently visible `+` in an
    // 11px uppercase label row reads as clutter. Kept at opacity 0 rather than
    // `display: none` so it does not reflow the header on hover.
    opacity: 0;
    padding: 2px;
    border-radius: var(--radius-sm, 4px);
    transition:
      opacity 0.18s ease,
      background-color 0.18s ease,
      color 0.18s ease;

    @media (hover: hover) {
      &:hover {
        color: var(--sidebar-text);
        background-color: var(--sidebar-item-hover, rgba(128, 128, 128, 0.16));
      }
    }
  }

  .section-chevron {
    opacity: 0.68;
    transition:
      opacity var(--duration-200),
      transform var(--duration-200);

    &.open {
      transform: rotate(90deg);
    }
  }

  @media (hover: hover) {
    &:hover {
      color: var(--sidebar-text);

      .section-chevron {
        opacity: 1;
      }

      .section-action {
        opacity: 0.72;
      }
    }
  }
}

// Touch has no hover, so the action would be unreachable there.
@media (hover: none) {
  .sidebar-section-header .section-action {
    opacity: 0.72;
  }
}

.sidebar-virtual-section-header {
  width: 100%;
  min-height: 32px;
  box-sizing: border-box;
}

.sidebar-empty {
  font-size: 12px;
  color: var(--sidebar-text-secondary);
  padding: 8px 12px;
  white-space: nowrap;
  overflow: hidden;
}
</style>
