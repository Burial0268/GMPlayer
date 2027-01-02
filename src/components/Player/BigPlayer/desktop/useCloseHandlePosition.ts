import { onBeforeUnmount, watch, type Ref } from "vue";
import { settingStore } from "@/store";

// 用 offset* 量布局位置而不是 getBoundingClientRect：入场和舞台切换都在舞台上挂 transform，
// 动画途中量到的是缩放/位移后的盒子，而之后不会再有尺寸变化来纠正它。
const offsetWithin = (el: HTMLElement, ancestor: HTMLElement) => {
  let x = 0;
  let y = 0;
  let node: HTMLElement | null = el;
  while (node && node !== ancestor) {
    x += node.offsetLeft;
    y += node.offsetTop;
    node = node.offsetParent as HTMLElement | null;
  }
  return node === ancestor ? { x, y } : null;
};

const artworkStage = (root: HTMLElement) =>
  root.querySelector<HTMLElement>(".cover-stage, .record-stage");

/**
 * 关闭手柄跟随封面/唱片舞台：取「舞台顶部上方 1.5rem」那一点作为手柄中心，写到手柄自己身上（写在
 * `column` 上会让整列重算样式），从而切到评论面板手柄纹丝不动、全屏也精确对齐。
 *
 * 只在 ResizeObserver 回调里量：播放器收起后（content-visibility: hidden）主动去量，会量到切歌时
 * 没有歌词的整宽布局，而再打开时尺寸和观察器上次报告的一样，不会再有回调来纠正。
 */
export function useCloseHandlePosition(
  column: Ref<HTMLElement | null>,
  handle: () => HTMLElement | undefined,
  commentsOpen: () => boolean,
) {
  const setting = settingStore();

  const place = () => {
    const root = column.value;
    if (!root) return;
    // 评论视图没有舞台时，用评论面板自身几何（同样顶部上方 1.5rem、水平居中）。
    const stage = artworkStage(root) ?? root.querySelector<HTMLElement>(".desktop-comment-panel");
    if (!stage?.offsetWidth || !stage.offsetHeight) return;
    const offset = offsetWithin(stage, root);
    if (!offset) return;
    const style = handle()?.style;
    style?.setProperty("--close-handle-x", `${Math.round(offset.x + stage.offsetWidth / 2)}px`);
    style?.setProperty("--close-handle-y", `${Math.max(16, Math.round(offset.y - 24))}px`);
  };

  const observer = new ResizeObserver((entries) => {
    // 评论打开期间手柄停在封面原位（离场的舞台被移除也会触发），只有 column 真变了才改按面板量。
    if (!commentsOpen() || entries.some((entry) => entry.target === column.value)) place();
  });

  // 舞台的位置不止随 column 变：歌名换行、控件区变高会把居中的舞台上下推，而 column 尺寸不变，
  // 所以连舞台和它的容器一起观察。
  const observe = () => {
    observer.disconnect();
    const root = column.value;
    if (!root) return;
    const stage = artworkStage(root);
    for (const el of [root, stage, stage?.parentElement]) if (el) observer.observe(el);
  };

  // 舞台随样式和评论的开关重建，沉浸模式连 column 一起换掉。
  watch([column, () => setting.playerStyle], observe, { flush: "post" });
  watch(commentsOpen, (open) => !open && observe(), { flush: "post" });
  onBeforeUnmount(() => observer.disconnect());
}
