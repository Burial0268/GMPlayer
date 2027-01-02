import { onBeforeUnmount, type ObjectDirective } from "vue";

// 与 .feed-grid 的 grid-auto-rows / row-gap 保持一致
const ROW_HEIGHT = 8;
const ROW_GAP = 8;

/** `v-masonry-item`: an item of a grid of low rows spans as many of them as it is tall. */
export const useMasonry = () => {
  const pending = new Set<HTMLElement>();
  let frame = 0;

  // 先把所有卡片的高度读完再统一写 gridRowEnd。读写交替会让每次 write 使布局失效，
  // 于是下一次 getBoundingClientRect 触发一次同步重排——首页 33 张卡即 33 次重排。
  const flush = () => {
    frame = 0;
    const items = [...pending].filter((element) => element.isConnected);
    pending.clear();
    const heights = items.map((element) => element.getBoundingClientRect().height);
    items.forEach((element, index) => {
      if (heights[index] <= 0) return;
      const gridRowEnd = `span ${Math.ceil((heights[index] + ROW_GAP) / (ROW_HEIGHT + ROW_GAP))}`;
      // 值未变时不写，避免改动网格行高又反过来唤醒 ResizeObserver
      if (element.style.gridRowEnd !== gridRowEnd) element.style.gridRowEnd = gridRowEnd;
    });
  };
  const measure = (element: HTMLElement) => {
    if (!element.isConnected) return;
    pending.add(element);
    frame ||= requestAnimationFrame(flush);
  };

  const observer = new ResizeObserver((entries) => {
    for (const { target } of entries) measure(target as HTMLElement);
  });
  const vMasonryItem: ObjectDirective<HTMLElement> = {
    mounted(element) {
      observer.observe(element);
      measure(element);
    },
    updated: measure,
    unmounted(element) {
      observer.unobserve(element);
      pending.delete(element);
    },
  };

  onBeforeUnmount(() => {
    cancelAnimationFrame(frame);
    pending.clear();
    observer.disconnect();
  });

  return { vMasonryItem };
};
