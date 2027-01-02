<template>
  <section class="multi-actions">
    <p class="hint">{{ $t("other.listenTogether.followHint") }}</p>
    <div class="actions">
      <n-button
        secondary
        round
        type="primary"
        :disabled="!canAdd || leaving"
        :aria-expanded="panel === 'song'"
        @click="toggle('song')"
      >
        {{ $t("other.listenTogether.addSong") }}
      </n-button>
      <n-button
        secondary
        round
        :disabled="!room.canSkipMulti || leaving"
        @click="room.skipMultiSong()"
      >
        {{ $t("other.listenTogether.skipSong") }}
      </n-button>
      <n-button
        secondary
        round
        :disabled="leaving"
        :aria-expanded="inviting"
        @click="toggle('user')"
      >
        {{ $t("other.listenTogether.inviteFriends") }}
      </n-button>
    </div>
    <div v-if="status" class="permissions" role="status">
      <span v-if="!canAdd">{{ $t("other.listenTogether.noAddPermission") }}</span>
      <span v-else-if="seconds">{{ $t("other.listenTogether.cooldown", { seconds }) }}</span>
      <span v-if="!status.canSkip">{{ $t("other.listenTogether.noSkipPermission") }}</span>
    </div>
    <template v-if="panel && (inviting || canAdd)">
      <form class="search" @submit.prevent="search">
        <n-input
          v-model:value="query"
          clearable
          :placeholder="
            $t(
              inviting
                ? 'other.listenTogether.userPlaceholder'
                : 'other.listenTogether.searchPlaceholder',
            )
          "
        />
        <n-button attr-type="submit" secondary :disabled="!query.trim()" :loading="loading">
          {{ $t("navigation.search") }}
        </n-button>
      </form>
      <p v-if="failure" role="alert" class="hint">{{ $t("other.listenTogether.searchFailed") }}</p>
      <p v-else-if="results && !results.length" class="hint">
        {{ $t(inviting ? "other.listenTogether.noUsers" : "other.listenTogether.noResults") }}
      </p>
      <n-scrollbar v-else-if="results?.length" style="max-height: 216px">
        <div v-for="item in results" :key="item.id" class="result">
          <img :src="coverUrl(item.cover, 80)" alt="" loading="lazy" />
          <div class="info">
            <div class="text-hidden">{{ item.name }}</div>
            <div class="text-hidden artist">{{ item.subtitle }}</div>
          </div>
          <n-button
            size="small"
            round
            secondary
            :aria-label="actionLabel + ' ' + item.name"
            :disabled="
              leaving || room.multi?.busy || (inviting ? unavailable(item.id) : seconds > 0)
            "
            @click="select(item)"
          >
            {{ actionLabel }}
          </n-button>
        </div>
      </n-scrollbar>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, shallowRef, watch } from "vue";
import { getSearchData } from "@/api/search";
import { useI18n } from "vue-i18n";
import { useListenTogetherStore, useUserDataStore } from "@/store";
import { coverUrl } from "@/utils/ncm/coverUrl";
import { songEntry } from "@/utils/ncm/transformSongData";

const props = defineProps<{ leaving: boolean }>();
const { t } = useI18n();
const user = useUserDataStore();
const room = useListenTogetherStore();
const status = computed(() => room.multi?.status);
const canAdd = computed(() => !!status.value?.canAdd);
const seconds = ref(0);
watch(
  () => status.value?.addAfter,
  (until, _, onCleanup) => {
    const update = () => {
      seconds.value = Math.max(0, Math.ceil(((until ?? 0) - Date.now()) / 1000));
    };
    update();
    if (seconds.value === 0) return;
    const timer = setInterval(() => {
      update();
      if (seconds.value === 0) clearInterval(timer);
    }, 1000);
    onCleanup(() => clearInterval(timer));
  },
  { immediate: true },
);

type Panel = "song" | "user";
type Item = { id: number; name: string; cover?: string; subtitle: string };
type Profile = { userId: number; nickname: string; avatarUrl: string };
const panel = ref<Panel | null>(null);
const inviting = computed(() => panel.value === "user");
const actionLabel = computed(() =>
  t(inviting.value ? "other.listenTogether.invite" : "other.listenTogether.addSong"),
);
const unavailable = (id: number) =>
  id === Number(user.userData?.userId) ||
  room.roomInfo?.roomUsers.some((member) => member.userId === id);
const query = ref("");
const results = shallowRef<Item[] | null>(null);
function toggle(mode: Panel) {
  panel.value = mode === panel.value ? null : mode;
  query.value = "";
}
const loading = ref(false);
const failure = ref(false);
let generation = 0;
watch(
  [query, panel],
  () => {
    generation++;
    loading.value = false;
    failure.value = false;
    results.value = null;
  },
  { flush: "sync" },
);

async function search() {
  const keywords = query.value.trim();
  if (!keywords || loading.value) return;
  const own = ++generation;
  loading.value = true;
  failure.value = false;
  try {
    const { code, result } = await getSearchData(keywords, 20, 0, inviting.value ? 1002 : 1, {
      hiddenBar: true,
    });
    if (generation !== own) return;
    if (code !== 200 || !result) failure.value = true;
    else if (inviting.value)
      results.value = (result.userprofiles ?? []).map((profile: Profile) => ({
        id: Number(profile.userId),
        name: profile.nickname,
        cover: profile.avatarUrl,
        subtitle: `UID ${profile.userId}`,
      }));
    else
      results.value = (result.songs ?? []).map((raw: Parameters<typeof songEntry>[0]) => {
        const song = songEntry(raw);
        return {
          id: song.id,
          name: song.name,
          cover: song.album?.picUrl,
          subtitle: song.artist?.map((a) => a.name).join(" / ") ?? "",
        };
      });
  } catch {
    if (generation === own) failure.value = true;
  } finally {
    if (generation === own) loading.value = false;
  }
}

async function select(item: Item) {
  const own = generation;
  if (!inviting.value) {
    if ((await room.requestMultiSong(item.id)) && own === generation) panel.value = null;
    return;
  }
  const session = room.roomSessionGeneration;
  $dialog.warning({
    title: t("other.listenTogether.inviteFriends"),
    content: t("other.listenTogether.inviteConfirm", { name: item.name, id: String(item.id) }),
    positiveText: t("other.listenTogether.invite"),
    negativeText: t("general.dialog.cancel"),
    onPositiveClick: async () => {
      if (props.leaving || room.roomSessionGeneration !== session || own !== generation) return;
      if ((await room.inviteMultiUser(item.id)) && own === generation) panel.value = null;
    },
  });
}
</script>

<style lang="scss" scoped>
.multi-actions {
  display: grid;
  gap: 10px;
  min-width: 0;
}

.hint,
.permissions {
  margin: 0;
  color: var(--text-secondary);
  font-size: 12px;
}

.permissions {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;

  &:empty {
    display: none;
  }
}

.actions,
.search {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

.search {
  grid-template-columns: minmax(0, 1fr) auto;
}

.result {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 4px;

  img {
    width: 40px;
    height: 40px;
    border-radius: var(--radius-md);
  }

  .info {
    flex: 1;
    min-width: 0;
    font-size: 13px;
  }

  .artist {
    color: var(--text-tertiary);
    font-size: 12px;
  }
}
</style>
