import { nextTick, onBeforeUnmount, onMounted, watch, type Ref } from "vue";
import { musicStore, settingStore } from "@/store";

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

/**
 * 关闭手柄跟随封面/唱片舞台：取「舞台顶部上方 1.5rem」那一点作为手柄中心，写到手柄自己身上（写在
 * `column` 上会让整列重算样式），从而切到评论面板手柄纹丝不动、全屏也精确对齐。
 */
export function useCloseHandlePosition(
  column: Ref<HTMLElement | null>,
  handle: () => HTMLElement | undefined,
  commentsOpen: () => boolean,
) {
  const music = musicStore();
  const setting = settingStore();
  let frame = 0;
  let observer: ResizeObserver | null = null;
  let anchor: HTMLElement | null = null;

  // 舞台的位置不止随 column 变：歌名换行、控件区变高会把居中的舞台上下推，而 column 尺寸不变。
  // 所以连舞台和它的容器一起观察；舞台随切歌、切样式、开关评论重建时换目标。
  const observeAnchor = (next: HTMLElement | null) => {
    if (!observer || next === anchor) return;
    for (const el of [anchor, anchor?.parentElement]) if (el) observer.unobserve(el);
    anchor = next;
    for (const el of [anchor, anchor?.parentElement]) if (el) observer.observe(el);
  };

  const place = () => {
    const root = column.value;
    if (!root) return;
    // 评论视图没有舞台时，用评论面板自身几何（同样顶部上方 1.5rem、水平居中）。
    const stage =
      root.querySelector<HTMLElement>(".cover-stage, .record-stage") ??
      root.querySelector<HTMLElement>(".desktop-comment-panel");
    observeAnchor(stage);
    if (!stage?.offsetWidth || !stage.offsetHeight) return;
    const offset = offsetWithin(stage, root);
    if (!offset) return;
    const style = handle()?.style;
    style?.setProperty("--close-handle-x", `${Math.round(offset.x + stage.offsetWidth / 2)}px`);
    style?.setProperty("--close-handle-y", `${Math.max(16, Math.round(offset.y - 24))}px`);
  };

  const schedule = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(place);
  };

  const detach = () => {
    observer?.disconnect();
    observer = null;
    anchor = null;
  };

  // column 在切换播放器样式时会整块卸载重建，观察器必须跟着换目标，
  // 否则从沉浸模式切回封面/唱片后手柄会冻在旧坐标。
  const attach = () => {
    detach();
    const root = column.value;
    if (root) {
      observer = new ResizeObserver((entries) => {
        // 评论打开期间手柄停在封面原位（离场的舞台被移除也会触发），只有 column 真变了才改按面板量。
        if (commentsOpen() && !entries.some((entry) => entry.target === root)) return;
        schedule();
      });
      observer.observe(root);
    }
    schedule();
  };

  onMounted(attach);
  onBeforeUnmount(() => {
    cancelAnimationFrame(frame);
    detach();
  });
  watch(commentsOpen, (open) => {
    if (!open) nextTick(schedule);
  });
  watch(
    () => music.getPlaySongData,
    () => nextTick(schedule),
  );
  watch(
    () => setting.playerStyle,
    () => nextTick(attach),
  );
}
