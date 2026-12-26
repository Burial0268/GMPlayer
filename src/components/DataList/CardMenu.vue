<template>
  <ActionMenu
    v-model:show="show"
    manual
    :sheet="asSheet"
    style="--n-font-size: 14px; --n-border-radius: var(--radius-sm)"
    placement="bottom-start"
    size="large"
    :x="x"
    :y="y"
    :options="options"
    :on-clickoutside="close"
    @select="close"
  >
    <template v-if="head" #header>
      <div class="sheet-song">
        <img class="sheet-cover" :src="getCoverUrl(head.cover, 128)" alt="" />
        <div class="sheet-song-text">
          <div class="sheet-song-name text-hidden">{{ head.name }}</div>
        </div>
      </div>
    </template>
  </ActionMenu>
</template>

<script setup lang="ts">
/** The right-click (or long press) menu of a playlist, album or artist: one for a whole list. */
import { nextTick, ref, shallowRef } from "vue";
import type { DropdownOption } from "naive-ui";
import ActionMenu from "@/components/Common/ActionMenu.vue";
import getCoverUrl from "@/utils/ncm/getCoverUrl";
import { isTouchContextMenu } from "@/utils/ui/touchOnly";

const show = ref(false);
// A long press gets the tray whatever the width (a touch tablet is wider than the mobile layout).
const asSheet = ref(false);
const x = ref(0);
const y = ref(0);
const options = shallowRef<DropdownOption[] | null>(null);
/** What the tray names at its top. */
const head = shallowRef<{ name: string; cover: string } | null>(null);

const close = () => {
  show.value = false;
};

const open = async (
  event: MouseEvent,
  build: () => DropdownOption[],
  item: { name: string; cover: string } | null = null,
) => {
  event.preventDefault();
  head.value = item;
  asSheet.value = isTouchContextMenu(event);
  // Closed first, so that a second right-click opens it at the new point.
  close();
  await nextTick();
  options.value = build();
  x.value = event.clientX;
  y.value = event.clientY;
  show.value = true;
};

defineExpose({ open });
</script>
