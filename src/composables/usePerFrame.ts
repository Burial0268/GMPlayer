import { onScopeDispose, shallowRef, watch, type ShallowRef } from "vue";

/**
 * `source`, but once it has changed it does not change again until the page has drawn a frame. For
 * a picture whose old copy goes away only as frames are drawn (a crossfade, AMLL's background): a
 * minimized window draws none while songs go on changing, and kept every one of them.
 */
export function usePerFrame<T>(source: () => T): Readonly<ShallowRef<T>> {
  const value = shallowRef(source()) as ShallowRef<T>;
  let frame = 0;
  watch(source, (next) => {
    if (frame) return;
    value.value = next;
    frame = requestAnimationFrame(() => {
      frame = 0;
      value.value = source();
    });
  });
  onScopeDispose(() => cancelAnimationFrame(frame));
  return value;
}
