<template>
  <div :class="['user-row', { 'user-row--self': self }]">
    <div class="user-avatar" :style="{ backgroundColor }">
      <!-- The letter behind shows when the picture does not load. -->
      <img
        :src="member.avatarUrl + '?param=60y60'"
        class="avatar-img"
        data-img-fallback="none"
        @error="hide"
        alt=""
      />
      <span class="avatar-letter">{{ (member.nickname || "?")[0].toUpperCase() }}</span>
    </div>
    <span class="user-nickname text-hidden">{{ member.nickname }}</span>
    <div v-if="self || host" class="user-tags">
      <n-tag v-if="self" size="tiny" type="info" :bordered="false" round>
        {{ $t("other.listenTogether.me") }}
      </n-tag>
      <n-tag v-if="host" size="tiny" type="primary" :bordered="false" round>
        <template #icon>
          <n-icon :component="StarRound" size="10" />
        </template>
        {{ $t("other.listenTogether.host") }}
      </n-tag>
    </div>
  </div>
</template>

<script setup lang="ts">
import { StarRound } from "@vicons/material";
import { useUserDataStore } from "@/store";

const props = defineProps<{
  member: { userId: number; nickname: string; avatarUrl: string };
  host?: boolean;
}>();

const user = useUserDataStore();
const self = computed(() => props.member.userId === user.userData?.userId);

/** Hues a golden angle apart; dark enough for white text in both themes. */
const HUE_STEP = 137.508;
const backgroundColor = computed(
  () => `hsl(${Math.round((props.member.userId * HUE_STEP) % 360)}, 55%, 50%)`,
);

const hide = (event: Event) => {
  (event.target as HTMLElement).style.display = "none";
};
</script>

<style lang="scss" scoped>
.user-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 10px;
  border-radius: var(--radius-md);
  transition: background-color var(--duration-150) var(--ease-out);

  @media (hover: hover) {
    &:hover {
      background-color: var(--sheet-fill);
    }
  }

  &.user-row--self {
    background-color: color-mix(in srgb, var(--main-color) 7%, transparent);

    @media (hover: hover) {
      &:hover {
        background-color: color-mix(in srgb, var(--main-color) 12%, transparent);
      }
    }
  }
}

.user-avatar {
  position: relative;
  flex-shrink: 0;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;

  .avatar-img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    border-radius: 50%;
    z-index: 1;
  }

  .avatar-letter {
    font-size: 14px;
    font-weight: 700;
    color: #fff;
    user-select: none;
    z-index: 0;
  }
}

.user-nickname {
  flex: 1;
  font-size: 14px;
  min-width: 0;
}

.user-tags {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}
</style>
