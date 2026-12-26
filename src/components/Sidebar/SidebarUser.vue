<template>
  <ActionMenu
    trigger="click"
    placement="top-start"
    :disabled="!user.userLogin"
    :options="options"
    @select="onSelect"
  >
    <!-- Not HintTooltip: the dropdown hands its click to a naive popover directly inside it. -->
    <n-tooltip placement="right" :disabled="!collapsed || isTouchOnly()" :delay="300">
      <template #trigger>
        <div
          v-button
          :class="['sidebar-user', { collapsed }]"
          @click="!user.userLogin && router.push('/login')"
        >
          <n-avatar round :size="22" :src="avatar" :fallback-src="NO_AVATAR" />
          <span :class="['sidebar-user-name text-hidden', { hidden: collapsed }]">{{ name }}</span>
        </div>
      </template>
      {{ name }}
    </n-tooltip>
  </ActionMenu>
</template>

<script setup lang="ts">
/** The account at the sidebar's foot: the way to sign in, or its menu. */
import { computed, h, type Component } from "vue";
import { useI18n } from "vue-i18n";
import { useRouter } from "vue-router";
import { NAvatar, NIcon, NTooltip } from "naive-ui";
import { Logout, User } from "@icon-park/vue-next";
import ActionMenu from "@/components/Common/ActionMenu.vue";
import { userStore } from "@/store";
import { vButton } from "@/utils/ui/buttonRole";
import { isTouchOnly } from "@/utils/ui/touchOnly";

defineProps<{ collapsed: boolean }>();

const NO_AVATAR = "/images/ico/user-filling.svg";

const { t } = useI18n();
const router = useRouter();
const user = userStore();

const name = computed(() =>
  user.userLogin ? user.getUserData.nickname : t("nav.avatar.notLogin"),
);
const avatar = computed(() => {
  const url = user.getUserData.avatarUrl;
  return url ? url.replace(/^http:/, "https:") + "?param=60y60" : NO_AVATAR;
});

const icon = (component: Component) => () => h(NIcon, null, { default: () => h(component) });
const options = computed(() => [
  { key: "profile", label: t("nav.avatar.profile"), icon: icon(User) },
  { key: "logout", label: t("nav.avatar.logout"), icon: icon(Logout) },
]);

const logOut = () => {
  $dialog.warning({
    title: t("nav.avatar.logout"),
    content: t("nav.avatar.tip"),
    positiveText: t("nav.avatar.logout"),
    negativeText: t("general.dialog.cancel"),
    onPositiveClick: () => {
      user.userLogOut();
      $message.success(t("nav.avatar.success"));
      router.push("/");
    },
  });
};

const onSelect = (key: string) => {
  if (key === "profile") router.push("/user");
  else if (key === "logout") logOut();
};
</script>

<style lang="scss" scoped>
.sidebar-user {
  display: grid;
  grid-template-columns: var(--sidebar-item-slot) minmax(0, 1fr);
  align-items: center;
  width: 100%;
  margin-top: 4px;
  padding: 0;
  min-height: 32px;
  border-radius: var(--radius-md);
  background-color: var(--sidebar-hover-bg);
  cursor: pointer;
  transition: background-color var(--duration-200) var(--ease-out);
  overflow: hidden;
  white-space: nowrap;

  &.collapsed {
    grid-template-columns: var(--sidebar-item-slot) 0;
  }

  :deep(.n-avatar) {
    justify-self: center;
  }

  @media (hover: hover) {
    &:hover {
      background-color: var(--sidebar-active-bg);
    }
  }
}

.sidebar-user-name {
  min-width: 0;
  padding-right: 10px;
  font-size: 13px;
  color: var(--sidebar-text);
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
