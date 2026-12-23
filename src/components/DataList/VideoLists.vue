<template>
  <div class="videolists">
    <Transition mode="out-in">
      <n-grid
        id="list"
        x-gap="20"
        y-gap="26"
        cols="2 s:3 m:4 l:5"
        responsive="screen"
        v-if="listData[0]"
        key="data"
      >
        <n-gi
          class="item"
          v-for="item in listData"
          :key="item.id"
          role="link"
          tabindex="0"
          :data-navigation-identity="`video:${item.id}`"
          @click="openVideo(item.id, $event)"
          @keydown.enter="openVideo(item.id, $event)"
        >
          <div class="cover" data-navigation-cover>
            <n-avatar
              class="coverImg"
              lazy
              :intersection-observer-options="{
                root: '#list',
              }"
              :src="item.cover.replace(/^http:/, 'https:') + '?param=464y260'"
              fallback-src="/images/pic/pic.jpg"
            />
            <n-icon class="play" size="40">
              <PlayOne theme="filled" />
            </n-icon>
            <div class="num">
              <n-icon size="14" :component="Youtube" />
              <span>{{ item.playCount }}</span>
            </div>
            <div class="time">
              <span>{{ item.duration }}</span>
            </div>
          </div>
          <div class="title">
            <span class="name text-hidden" data-navigation-title>{{ item.name }}</span>
            <AllArtists class="text-hidden" :artistsData="item.artist" v-if="item.artist" />
          </div>
        </n-gi>
      </n-grid>
      <n-empty v-else-if="loading === false" key="empty" class="empty" />
      <n-grid
        v-else
        key="loading"
        class="loading"
        x-gap="20"
        y-gap="26"
        cols="2 s:3 m:4 l:5"
        responsive="screen"
      >
        <n-gi class="item" v-for="n in 30" :key="n">
          <n-skeleton class="pic" :sharp="false" />
          <n-skeleton text :repeat="1" />
          <n-skeleton text style="width: 60%" />
        </n-gi>
      </n-grid>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { PlayOne, Youtube } from "@icon-park/vue-next";
import { useLayerNavigation } from "@/utils/navigation";
import AllArtists from "./AllArtists.vue";

const navigation = useLayerNavigation();
const { listData = [], loading = null } = defineProps<{
  /** 列表数据 */
  listData?: Record<string, any>[];
  /** 加载状态（null=旧行为，false=加载完成可显示空状态） */
  loading?: boolean | null;
}>();

const openVideo = (id, origin) =>
  navigation.openPage(`/video?id=${id}`, { origin, kind: "cover", identity: `video:${id}` });
</script>

<style lang="scss" scoped>
.videolists {
  .v-enter-active,
  .v-leave-active {
    transition: opacity var(--duration-300) var(--ease-out);
  }

  .v-enter-from,
  .v-leave-to {
    opacity: 0;
  }
  .item {
    width: 100%;
    height: 100%;
    .cover {
      display: flex;
      align-items: center;
      justify-content: center;
      position: relative;
      overflow: hidden;
      border-radius: var(--radius-md);
      cursor: pointer;
      transition: all var(--duration-300) var(--ease-out);
      .coverImg {
        border-radius: var(--radius-md);
        width: 100%;
        height: 100%;
        transition: all var(--duration-300) var(--ease-out);
      }
      .play {
        opacity: 0;
        position: absolute;
        color: #fff;
        padding: 0.5vw;
        background-color: rgb(0 0 0 / var(--badge-tint, 0.06));
        -webkit-backdrop-filter: var(--badge-glass, blur(10px));
        backdrop-filter: var(--badge-glass, blur(10px));
        border-radius: 50%;
        transform: scale(0.8);
        transition: all var(--duration-300) var(--ease-out);
      }
      .num,
      .time {
        position: absolute;
        color: #fff;
        background-color: rgb(0 0 0 / var(--badge-tint, 0.19));
        font-size: 12px;
        -webkit-backdrop-filter: var(--badge-glass, blur(4px));
        backdrop-filter: var(--badge-glass, blur(4px));
        padding: 4px 8px;
        transition: all var(--duration-300) var(--ease-out);
      }
      .num {
        display: flex;
        align-items: center;
        top: 0;
        right: 0;
        border-bottom-left-radius: var(--radius-md);
        .n-icon {
          margin-right: 4px;
        }
      }
      .time {
        left: 0;
        bottom: 0;
        border-top-right-radius: var(--radius-md);
      }
      @media (hover: hover) {
        &:hover {
          transform: translateY(-2px);
          box-shadow: var(--shadow-3);
          .coverImg {
            filter: brightness(0.72);
            transform: scale(1.08);
          }
          .play {
            transform: scale(1);
            opacity: 1;
          }
          .description {
            opacity: 0;
          }
        }
      }
      &:active {
        transform: translateY(0) scale(0.98);
      }
    }
    .title {
      display: flex;
      flex-direction: column;
      margin-top: 12px;
      .name {
        // font-size: 2vh;
        font-size: 15px;
        -webkit-line-clamp: 2;
        transition: all var(--duration-300) var(--ease-out);
        cursor: pointer;
        @media (hover: hover) {
          &:hover {
            opacity: 1;
            color: var(--main-color);
          }
        }
      }
      .by {
        font-size: 12px;
        opacity: 0.6;
        transition: all var(--duration-300) var(--ease-out);
        cursor: pointer;
        @media (hover: hover) {
          &:hover {
            opacity: 1;
            color: var(--main-color);
          }
        }
      }
      .artists {
        font-size: 12px;
      }
    }
  }
  .loading {
    .pic {
      height: 120px;
      width: 100%;
      border-radius: var(--radius-md) !important;
      margin-bottom: 12px;
    }
  }
  .empty {
    margin: 40px 0;
  }
}
</style>
