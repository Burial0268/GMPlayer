import { onBeforeUnmount, onMounted, type Ref } from "vue";
import type { MotionValue } from "motion-v";

/**
 * Writes a number that changes every frame to a custom property, and only when it differs. On the
 * one element that reads it the property is registered with `inherits: false`, so a page switch
 * restyles no subtree; on the parent of its readers, always a small one, with `inherits: true`.
 * Never `--x: inherit` in a reader: WebKit does not update it when the parent's value changes.
 */
export function useFrameVar(
  element: Ref<HTMLElement | null>,
  name: string,
  value: () => number,
  sources: MotionValue<number>[],
) {
  let written: number | undefined;
  const write = () => {
    const next = value();
    if (next === written || !element.value) return;
    written = next;
    element.value.style.setProperty(name, String(next));
  };
  const stops = sources.map((source) => source.on("change", write));
  onMounted(write);
  onBeforeUnmount(() => stops.forEach((stop) => stop()));
}
