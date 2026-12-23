import { onScopeDispose, ref, watch, type Ref, type WatchSource } from "vue";

/**
 * True for `ms` after `source` changes, starting with the render that shows the change. For a CSS
 * transition on a property that must otherwise follow its value at once (a fade that also tracks
 * the scroll).
 */
export function useRecentChange(source: WatchSource, ms: number): Ref<boolean> {
  const recent = ref(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  watch(source, () => {
    recent.value = true;
    clearTimeout(timer);
    timer = setTimeout(() => (recent.value = false), ms);
  });
  onScopeDispose(() => clearTimeout(timer));
  return recent;
}
