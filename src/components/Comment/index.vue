<template>
  <Transition mode="out-in" :css="animated">
    <n-card
      v-if="Object.keys(commentData).length"
      :class="['comment', { preview }]"
      :hoverable="!preview"
      :bordered="!preview"
    >
      <!-- The fades are for the big player's list (CommentRows); on a page they are not there. -->
      <div class="user">
        <ListEdgeFade>
          <div v-button class="avatar" @click="goToUser(commentData.user.userId)">
            <img
              class="avatarImg"
              :src="
                commentData.user.avatarUrl
                  ? commentData.user.avatarUrl.replace(/^http:/, 'https:') + '?param=50y50'
                  : '/images/ico/user-filling.svg'
              "
              alt="avatar"
              data-img-fallback="avatar"
            />
            <HintTooltip
              v-if="!preview && commentData.user.vipRights?.redVipAnnualCount > 0"
              :label="$t('profile.musician')"
            >
              <img
                class="musicPackage"
                :src="commentData.user.vipRights.musicPackage.iconUrl.replace(/^http:/, 'https:')"
                :alt="$t('profile.musician')"
                data-img-fallback="hide"
              />
            </HintTooltip>
          </div>
          <div class="associator" v-if="!preview && commentData.user.vipRights?.redVipLevel > 0">
            <HintTooltip v-if="commentData.user.vipRights.associator" :label="$t('profile.vip')">
              <img
                :src="commentData.user.vipRights.associator.iconUrl.replace(/^http:/, 'https:')"
                :alt="$t('profile.vip')"
                data-img-fallback="hide"
              />
            </HintTooltip>
          </div>
        </ListEdgeFade>
      </div>
      <div class="review">
        <ListEdgeFade>
          <div class="content">
            <n-text v-button role="link" class="name" @click="goToUser(commentData.user.userId)">
              {{ commentData.user.nickname }}：
            </n-text>
            <n-text class="text selectable long-text">{{ shown(commentData.content) }}</n-text>
          </div>
          <div class="beReplied" v-if="commentData.beReplied?.[0]">
            <n-text
              v-button
              role="link"
              class="name"
              @click="goToUser(commentData.beReplied[0].user.userId)"
            >
              @{{ commentData.beReplied[0].user.nickname }}：
            </n-text>
            <n-text class="text selectable long-text">{{
              shown(commentData.beReplied[0].content)
            }}</n-text>
          </div>
          <div class="thing">
            <div class="item">
              <n-icon v-if="!preview" size="14" :depth="3" :component="Time" />
              <n-text :depth="3">{{ getCommentTime(commentData.time) }}</n-text>
            </div>
            <div class="item" v-if="commentData.ipLocation?.location">
              <n-icon v-if="!preview" size="14" :depth="3" :component="Local" />
              <n-text :depth="3">{{ commentData.ipLocation.location }}</n-text>
            </div>
            <div
              :class="['like', 'touch-target', { liked: commentData.liked }]"
              role="button"
              tabindex="0"
              :aria-pressed="commentData.liked"
              @click="toLikeComment"
              @keydown.enter.prevent="toLikeComment"
              @keydown.space.prevent="toLikeComment"
            >
              <n-icon>
                <ThumbsUp :theme="commentData.liked ? 'filled' : 'outline'" />
              </n-icon>
              {{ formatNumber(commentData.likedCount) }}
            </div>
          </div>
        </ListEdgeFade>
      </div>
    </n-card>
    <n-skeleton v-else class="skeleton" />
  </Transition>
</template>

<script setup lang="ts">
import HintTooltip from "@/components/Common/HintTooltip.vue";
import ListEdgeFade from "@/components/Common/ListEdgeFade.vue";
import type { CommentResourceType } from "@/api/types";
import { vButton } from "@/utils/ui/buttonRole";
import { getCommentTime, formatNumber } from "@/utils/timeTools";
import { Local, Time, ThumbsUp } from "@icon-park/vue-next";
import { userStore } from "@/store";
import { useRouter } from "vue-router";
import { likeComment } from "@/api/comment";
import { useI18n } from "vue-i18n";

const { t } = useI18n();
const user = userStore();
const router = useRouter();
const props = withDefaults(
  defineProps<{
    /** 评论数据 */
    commentData?: Record<string, any>;
    /** 评论所属资源；播放器内嵌评论不依赖当前路由参数 */
    resourceId?: number | string | null;
    /** 评论所属资源类型，点赞接口按它区分歌曲 / MV */
    resourceType?: CommentResourceType;
    /** 嵌入虚拟列表时关闭逐条淡入，避免大量评论同时触发过渡。 */
    animated?: boolean;
    /** 只露前几行，空行合并，没有卡片和会员铭牌；全文在评论页。 */
    preview?: boolean;
  }>(),
  {
    commentData: () => ({}),
    resourceId: null,
    resourceType: "music",
    animated: true,
  },
);

// 有人用盲文空格（U+2800）撑出空行，`\s` 不含它。
const shown = (text?: string) => (props.preview ? text?.replace(/[\s\u2800]+/g, " ").trim() : text);

// 前往用户主页
const goToUser = (userId) => {
  if (!userId) return;
  router.push({ path: "/profile", query: { id: userId } });
};

// 点赞评论
let liking = false;
const toLikeComment = () => {
  if (!user.userLogin) {
    $message.error(t("general.message.needLogin"));
    return;
  }
  if (liking) return;
  const resourceId = Number(props.resourceId ?? router.currentRoute.value.query.id);
  if (!Number.isFinite(resourceId)) return;
  const type: 0 | 1 = props.commentData.liked ? 0 : 1;
  liking = true;
  likeComment(resourceId, props.commentData.commentId, type, props.resourceType)
    .then((res) => {
      if (res.code === 200) {
        const nextLiked = Boolean(type);
        if (props.commentData.liked !== nextLiked) {
          props.commentData.liked = nextLiked;
          props.commentData.likedCount += type ? 1 : -1;
        }
      } else {
        $message.error(t("general.message.operationFailed"));
      }
    })
    .catch((err) => {
      console.error("[comment] like failed", err);
      $message.error(t("general.message.operationFailed"));
    })
    .finally(() => {
      liking = false;
    });
};
</script>

<style lang="scss" scoped>
.v-enter-active,
.v-leave-active {
  transition: opacity var(--duration-300) var(--ease-out);
}

.v-enter-from,
.v-leave-to {
  opacity: 0;
}
.comment {
  margin-bottom: 12px;
  border-radius: var(--radius-md);
  :deep(.n-card__content) {
    display: flex;
    flex-direction: row;
    .user {
      min-width: 60px;
      width: 60px;
      display: flex;
      flex-direction: column;
      align-items: center;
      margin-right: 16px;
      .avatar {
        position: relative;
        width: 54px;
        height: 54px;
        border-radius: 50%;
        box-shadow: 0 6px 8px -2px rgb(0 0 0 / 16%);
        cursor: pointer;
        transition: transform var(--duration-150) var(--ease-out);
        &:active {
          transform: scale(0.94);
        }
        .avatarImg {
          border-radius: 50%;
          width: 100%;
          height: 100%;
        }
        .musicPackage {
          height: 16px;
          position: absolute;
          right: 0;
          bottom: 0;
          background-color: #fff;
          border-radius: 50%;
        }
      }
      .associator {
        display: flex;
        flex-direction: column;
        margin-top: 12px;
        justify-content: space-evenly;
        align-items: center;
        img {
          height: 16px;
          &:nth-of-type(1) {
            margin-bottom: 6px;
          }
        }
      }
      @media (max-width: 578px) {
        min-width: 48px;
        width: 48px;
        .avatar {
          width: 40px;
          height: 40px;
          .musicPackage {
            height: 12px;
          }
        }
      }
    }
    .review {
      width: 100%;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      .content {
        .name {
          font-weight: 700;
          cursor: pointer;
          transition: all var(--duration-300) var(--ease-out);
          @media (hover: hover) {
            &:hover {
              color: var(--main-color);
            }
          }
        }
      }
      .beReplied {
        width: 100%;
        padding: 4px 8px;
        border-radius: var(--radius-md);
        background-color: var(--n-border-color);
        font-size: 13px;
        margin-top: 6px;
        box-sizing: border-box;
        .name {
          font-weight: 700;
          cursor: pointer;
          transition: all var(--duration-300) var(--ease-out);
          @media (hover: hover) {
            &:hover {
              color: var(--main-color);
            }
          }
        }
      }
      .thing {
        margin-top: 12px;
        display: flex;
        align-items: center;
        .item {
          margin-right: 12px;
          font-size: 13px;
          .n-icon {
            margin-right: 4px;
          }
          .n-text {
            transform: translateY(0.5px);
            display: inline-block;
          }
        }
        .like {
          margin-left: auto;
          cursor: pointer;
          transition: all var(--duration-300) var(--ease-out);
          opacity: 0.6;
          @media (hover: hover) {
            &:hover {
              color: var(--main-color);
              opacity: 1;
            }
          }
          &:active {
            transform: scale(0.95);
          }
          &.liked {
            color: var(--main-color);
            opacity: 1;
          }
        }
        .n-icon {
          font-size: 16px;
          transform: translateY(3px);
        }
      }
    }
  }
}
.comment.preview {
  margin: 0;
  background: none;

  :deep(.n-card__content) {
    padding: 0 !important;
    font-size: 14px;

    .user {
      min-width: 40px;
      width: 40px;

      .avatar {
        width: 40px;
        height: 40px;
        box-shadow: none;
      }
    }

    .thing {
      margin-top: 8px;

      :is(.item, .like) {
        font-size: 12px;
      }
    }

    :is(.content, .beReplied) {
      display: -webkit-box;
      overflow: hidden;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 3;
    }
  }
}
// 列表形态：评论连成一组条纹行，首尾圆角（歌曲页、评论页、MV 页共用）。
// 写成 `.comment-stack > .comment`，作用域属性落在 .comment 上，优先级高于上面的卡片样式。
.comment-stack > .comment {
  margin-bottom: 0;
  border: 0;
  border-radius: 0;
  box-shadow: none;

  &:nth-child(odd) {
    background-color: color-mix(in srgb, var(--n-text-color) 3%, transparent);
  }

  &:nth-child(even) {
    background-color: color-mix(in srgb, var(--n-text-color) 6%, transparent);
  }

  &:first-child {
    border-radius: var(--radius-md) var(--radius-md) 0 0;
  }

  &:last-child {
    border-radius: 0 0 var(--radius-md) var(--radius-md);
  }

  &:only-child {
    border-radius: var(--radius-md);
  }

  @media (hover: hover) {
    &:hover {
      background-color: color-mix(in srgb, var(--n-text-color) 10%, transparent);
      box-shadow: none;
    }
  }

  :deep(.n-card__content) {
    min-height: 82px;
    padding: 12px !important;

    @media (max-width: 768px) {
      min-height: 76px;
      padding: 11px 8px !important;
    }
  }
}

.skeleton {
  width: 100%;
  height: 120px;
  border-radius: var(--radius-md);
  margin-bottom: 12px;
}
</style>
