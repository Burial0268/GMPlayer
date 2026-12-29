<template>
  <!-- 只有一个分区（播放器里的歌词设置、手机上的一页） -->
  <div v-if="section" class="settings-single">
    <SettingsBack v-if="!paged" :section="single" @back="(key) => emit('open', key)" />
    <SettingsCards :items="single?.items ?? []" @open="(key) => emit('open', key)" />
  </div>

  <!-- 完整面板：左侧分区导航 + 右侧内容 -->
  <div v-else class="settings-panel">
    <aside class="settings-sidebar">
      <SettingsSearch v-model="query" />
      <SettingsNav :sections="roots" :active="search ? undefined : rootKey" @select="open" />
    </aside>

    <section class="settings-main" :data-direction="direction">
      <Transition name="settings-content" mode="out-in">
        <div :key="search ? 'search' : current?.key" class="settings-scroll">
          <SettingsBack v-if="!search" :section="current" @back="open" />
          <n-scrollbar>
            <SettingsCards :items="search ? found : (current?.items ?? [])" @open="open" />
          </n-scrollbar>
        </div>
      </Transition>
    </section>
  </div>
</template>

<script setup lang="ts">
import SettingsBack from "./SettingsBack.vue";
import SettingsCards from "./SettingsCards.vue";
import SettingsNav from "./SettingsNav.vue";
import SettingsSearch from "./SettingsSearch.vue";
import { useSettingText } from "./useSettingText";
import type { SettingsSection } from "./types";

const props = defineProps<{
  sections: SettingsSection[];
  /** 只显示这一个分区 */
  section?: string;
  /** 这个分区自成一页，标题和返回都在外面 */
  paged?: boolean;
}>();
const emit = defineEmits<{ open: [section: string] }>();
/** 完整面板里打开的分区 */
const active = defineModel<string>("active");

const { resolve } = useSettingText();

const find = (key?: string) => props.sections.find((section) => section.key === key);
const single = computed(() => find(props.section));

const roots = computed(() => props.sections.filter(({ parent }) => !parent));
// An address can name a section that is not there, on the web a download one.
const current = computed(() => find(active.value) ?? roots.value[0]);
const rootKey = computed(() => current.value?.parent ?? current.value?.key);

watch([active, current], () => (active.value = current.value?.key), { immediate: true });

/** Which way the next section comes in: `down` and `up` the navigation, `in` and `out` of a link. */
const direction = ref<"down" | "up" | "in" | "out">("down");

function open(key: string) {
  query.value = "";
  const from = current.value;
  const to = find(key);
  if (!to || to === from) return;
  if (to.parent) direction.value = "in";
  else if (from?.parent === key) direction.value = "out";
  else {
    const at = (name?: string) => roots.value.findIndex((root) => root.key === name);
    direction.value = at(key) > at(rootKey.value) ? "down" : "up";
  }
  active.value = key;
}

const query = ref("");
const search = computed(() => query.value.trim().toLocaleLowerCase());
/** What the search finds, a card for each section, with where it is for a title. */
const found = computed(() => {
  const holds = (text: string) => text.toLocaleLowerCase().includes(search.value);
  return props.sections.flatMap(({ label, parent, items }) => {
    const title = [find(parent)?.label, label].filter(Boolean).map(resolve).join(" · ");
    return items
      .filter(
        ({ label, tip, keywords, key }) =>
          holds(title) || [label, tip, keywords, key].map(resolve).some(holds),
      )
      .map((item, index) => ({ ...item, group: index ? undefined : title }));
  });
});
</script>

<style lang="scss" scoped>
.settings-panel {
  display: grid;
  grid-template-columns: clamp(192px, 24%, 228px) minmax(0, 1fr);
  gap: clamp(20px, 3cqi, 40px);
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;

  .settings-sidebar {
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 14px;
    overflow: hidden;
  }

  .settings-main {
    container: settings-content / inline-size;
    min-width: 0;
    min-height: 0;
    overflow: hidden;

    .settings-scroll {
      display: flex;
      flex-direction: column;
      height: 100%;

      // Wider, a name and its control are too far apart to be read as one line.
      > * {
        max-width: 760px;
      }
    }

    .settings-cards {
      padding-bottom: 24px;
    }
  }
}

.settings-single {
  container: settings-content / inline-size;
}

.settings-content-enter-active,
.settings-content-leave-active {
  transition:
    opacity 0.16s var(--ease-out),
    translate 0.16s var(--ease-out);
}

.settings-content-enter-from,
.settings-content-leave-to {
  opacity: 0;
}

.settings-main {
  &[data-direction="down"] {
    --enter: 0 7px;
    --leave: 0 -4px;
  }

  &[data-direction="up"] {
    --enter: 0 -7px;
    --leave: 0 4px;
  }

  &[data-direction="in"] {
    --enter: 14px 0;
    --leave: -8px 0;
  }

  &[data-direction="out"] {
    --enter: -14px 0;
    --leave: 8px 0;
  }
}

.settings-content-enter-from {
  translate: var(--enter);
}

.settings-content-leave-to {
  translate: var(--leave);
}

@container settings-workspace (max-width: 680px) {
  .settings-panel {
    grid-template-columns: 1fr;
    grid-template-rows: auto minmax(0, 1fr);
    gap: 14px;
  }
}
</style>
