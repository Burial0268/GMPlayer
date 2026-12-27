<template>
  <div ref="bannerRoot" class="banner-shell" data-glide>
    <n-skeleton
      v-if="!bannerData[0]"
      :style="{ height: bannerHeight + 'px' }"
      width="100%"
      :sharp="false"
    />
    <Transition>
      <n-carousel
        v-if="bannerData[0]"
        :autoplay="active"
        draggable
        keyboard
        class="banner"
        dot-placement="bottom"
        :effect="bannerType"
        :show-arrow="showBannerArrow"
        :show-dots="bannerData.length > 1"
        :style="{ height: bannerHeight + 'px' }"
      >
        <n-carousel-item
          v-for="item in bannerData"
          :key="item"
          class="item"
          :style="bannerType == 'card' ? 'width:60%' : ''"
        >
          <img
            :src="item.imageUrl.replace(/^http:/, 'https:') + BANNER_SIZE"
            alt="banner"
            data-img-fallback="banner"
            role="link"
            tabindex="0"
            @click="bannerJump(item.targetType, item.targetId, item.url, $event)"
            @keydown.enter="bannerJump(item.targetType, item.targetId, item.url, $event)"
          />
        </n-carousel-item>
        <template #arrow="{ prev, next }">
          <button
            class="banner-arrow banner-arrow--prev"
            type="button"
            :aria-label="$t('home.banner.previous')"
            @click.stop="prev"
          >
            <n-icon size="20" :component="Left" />
          </button>
          <button
            class="banner-arrow banner-arrow--next"
            type="button"
            :aria-label="$t('home.banner.next')"
            @click.stop="next"
          >
            <n-icon size="20" :component="Right" />
          </button>
        </template>
        <template #dots="{ total, currentIndex, to }">
          <div
            class="banner-controls"
            role="group"
            :aria-label="$t('home.banner.controls')"
            :style="getBannerControlsStyle(total)"
          >
            <button
              v-for="index in total"
              :key="index"
              class="banner-control"
              :class="{ 'is-active': currentIndex === index - 1 }"
              type="button"
              :aria-label="$t('home.banner.switchTo', { index })"
              :aria-current="currentIndex === index - 1 ? 'true' : undefined"
              @click.stop="to(index - 1)"
            >
              <span />
            </button>
          </div>
        </template>
      </n-carousel>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { usePageShown } from "@/composables/usePageShown";
import { useLayerNavigation } from "@/utils/navigation";
import { getBanner } from "@/api/home";
import { useI18n } from "vue-i18n";
import { Left, Right } from "@icon-park/vue-next";
import { openExternalUrl } from "@/utils/app/openLink";

// The server keeps banners 1080 wide, a sharp screen's worth of the desktop's middle one.
const BANNER_SIZE =
  devicePixelRatio < 1.5 || innerWidth <= 768
    ? "?imageView&thumbnail=864x0&quality=89"
    : "?imageView&quality=89";

const { t } = useI18n();
const navigation = useLayerNavigation();
const bannerRoot = ref(null);
const active = ref(true);
usePageShown(
  () => {
    active.value = true;
    getBannerHeight();
  },
  () => {
    active.value = false;
  },
);
let bannerResizeObserver: ResizeObserver | null = null;
let bannerResizeFrame = 0;

// 轮播图高度
const bannerHeight = ref(0);
const mobileControlsHeight = 26;

// 轮播图数据
const bannerType = ref<"card" | "slide" | "fade" | "custom">("card");
const bannerData = ref([]);
const showBannerArrow = computed(() => bannerData.value.length > 1 && bannerType.value === "card");

const getBannerControlsStyle = (total) => {
  const count = Number(total) || 0;
  const inactiveWidth = 12;
  const activeWidth = bannerType.value === "slide" ? 30 : 40;
  const gap = 4;
  const horizontalChrome = 16;
  return {
    width: `${activeWidth + Math.max(count - 1, 0) * (inactiveWidth + gap) + horizontalChrome}px`,
  };
};

// 请求轮播图数据
const getBannerData = () => {
  getBanner().then((res) => {
    console.log("轮播图数据", res);
    bannerData.value = res.banners;
  });
};

// 轮播图点击事件
const bannerJump = (type, id, url, origin) => {
  switch (type) {
    case 1:
      // 歌曲页
      navigation.openPage(`/song?id=${id}`, { origin });
      break;
    case 10:
      // 专辑页
      navigation.openPage(`/album?id=${id}`, { origin });
      break;
    case 1000:
      // 歌单页
      navigation.openPage(`/playlist?id=${id}&page=1`, { origin });
      break;
    case 1004:
      // MV页
      navigation.openPage(`/video?id=${id}`, { origin });
      break;
    case 3000:
      // 站外链接
      const time = setTimeout(() => {
        void openExternalUrl(url);
      }, 2000);
      $message.loading(t("general.message.jumpOut"), {
        closable: true,
        duration: 2000,
        onClose: () => {
          clearTimeout(time);
        },
      });
      break;
    default:
      break;
  }
};

// 获取宽度计算轮播图高度
const getBannerHeight = () => {
  if (!bannerRoot.value?.isConnected) return;
  const width = bannerRoot.value.clientWidth;
  if (width <= 0) return;
  if (width > 680) {
    bannerType.value = "card";
    const nextHeight = Math.round(Math.min(300, Math.max(170, width / 4.8)));
    if (bannerHeight.value !== nextHeight) bannerHeight.value = nextHeight;
  } else {
    bannerType.value = "slide";
    const nextHeight = Math.round(Math.max(140, width / 3 + mobileControlsHeight));
    if (bannerHeight.value !== nextHeight) bannerHeight.value = nextHeight;
  }
};

const scheduleBannerHeight = () => {
  if (bannerResizeFrame) return;
  bannerResizeFrame = requestAnimationFrame(() => {
    bannerResizeFrame = 0;
    getBannerHeight();
  });
};

onMounted(() => {
  getBannerData();
  getBannerHeight();
  bannerResizeObserver = new ResizeObserver(scheduleBannerHeight);
  if (bannerRoot.value) bannerResizeObserver.observe(bannerRoot.value);
});

onBeforeUnmount(() => {
  if (bannerResizeFrame) cancelAnimationFrame(bannerResizeFrame);
  bannerResizeFrame = 0;
  bannerResizeObserver?.disconnect();
  bannerResizeObserver = null;
});
</script>

<style lang="scss" scoped>
.banner-shell {
  container-type: inline-size;
  width: 100%;
  min-width: 0;
}

.banner {
  position: relative;
  // max-width: 1200px;
  // margin: 0 auto;
  .item {
    border-radius: var(--radius-md);
    img {
      margin: 0 auto;
      width: 100%;
      height: 100%;
      object-fit: cover;
      cursor: pointer;
    }
  }
}

// 左右两侧导航箭头 — 玻璃拟态，悬停显现，与全站悬浮控件统一视觉
.banner-arrow {
  position: absolute;
  top: calc(50% - 21px);
  z-index: 3;
  width: 42px;
  height: 42px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #fff;
  border: 1px solid rgb(255 255 255 / 18%);
  border-radius: var(--radius-pill);
  background: rgb(0 0 0 / 28%);
  -webkit-backdrop-filter: blur(var(--blur-md)) saturate(150%);
  backdrop-filter: blur(var(--blur-md)) saturate(150%);
  box-shadow: var(--shadow-3);
  cursor: pointer;
  opacity: 0;
  transform: scale(0.85);
  pointer-events: none;
  transition:
    opacity var(--duration-300) var(--ease-out),
    transform var(--duration-300) var(--ease-out),
    background-color var(--duration-200) var(--ease-out);

  &.banner-arrow--prev {
    left: 14px;
  }

  &.banner-arrow--next {
    right: 14px;
  }

  @media (hover: hover) {
    &:hover {
      background: rgb(0 0 0 / 42%);
    }
  }

  &:focus-visible {
    outline: 2px solid rgb(255 255 255 / 76%);
    outline-offset: 2px;
  }
}

.banner-arrow:focus-visible {
  opacity: 1;
  transform: scale(1);
  pointer-events: auto;
}

@media (hover: hover) {
  .banner:hover .banner-arrow {
    opacity: 1;
    transform: scale(1);
    pointer-events: auto;
  }
}

.banner-arrow:focus-visible:active {
  transform: scale(0.92);
}

@media (hover: hover) {
  .banner:hover .banner-arrow:active {
    transform: scale(0.92);
  }
}

.banner-controls {
  position: absolute;
  left: 50%;
  bottom: 12px;
  z-index: 2;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 5px 7px;
  border: 1px solid rgb(255 255 255 / 18%);
  border-radius: var(--radius-pill);
  overflow: hidden;
  background: rgb(0 0 0 / 28%);
  -webkit-backdrop-filter: blur(var(--blur-md)) saturate(150%);
  backdrop-filter: blur(var(--blur-md)) saturate(150%);
  transform: translateX(-50%);
}

.banner-control {
  width: 12px;
  height: 16px;
  border: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  background: transparent;
  cursor: pointer;
  transition: width var(--duration-300) var(--ease-out);

  span {
    width: 100%;
    height: 4px;
    border-radius: var(--radius-xs);
    background-color: rgb(255 255 255 / 40%);
    box-shadow: 0 1px 4px rgb(0 0 0 / 20%);
    transition: background-color var(--duration-300) var(--ease-in-out);
  }

  &:focus-visible {
    outline: 2px solid rgb(255 255 255 / 76%);
    outline-offset: 2px;
    border-radius: var(--radius-pill);
  }

  @media (hover: hover) {
    &:hover span {
      background-color: rgb(255 255 255 / 68%);
    }
  }

  &.is-active {
    width: 40px;

    span {
      background: #fff;
    }
  }
}

@media (max-width: 680px) {
  .banner {
    :deep(.n-carousel__slides) {
      height: calc(100% - 26px);
    }
  }

  .banner-arrow {
    display: none;
  }

  .banner-controls {
    bottom: 3px;
    padding: 4px 6px;
  }

  .banner-control {
    width: 12px;

    &.is-active {
      width: 30px;
    }
  }
}

@media (prefers-reduced-motion: reduce) {
  .banner-arrow,
  .banner-control,
  .banner-control span {
    transition: none;
  }
}

.v-enter-active,
.v-leave-active {
  transition: opacity var(--duration-300) var(--ease-out);
}
.v-enter-from,
.v-leave-to {
  opacity: 0;
}
</style>
