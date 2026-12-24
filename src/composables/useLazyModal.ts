import { nextTick, ref, shallowRef, type Component } from "vue";

/**
 * Load a modal/sheet component on first use, wait for Vue to mount it, then
 * invoke an imperative method on its instance.
 *
 * Used instead of `defineAsyncComponent` when the component exposes an
 * imperative opener (`openAddToPlaylist`, `openDownloadModal`,
 * `openLyricSetting`, ...) via a template ref: `defineAsyncComponent` gives no
 * deterministic moment at which the resolved component's ref is populated.
 */
export const useLazyModal = <T>(load: () => Promise<{ default: Component }>) => {
  const component = shallowRef<Component | null>(null);
  const instance = ref<T | null>(null);
  let loading: Promise<Component> | null = null;

  /** Fetch the code only; the component is still created by the first `open`. */
  const preload = (): Promise<Component> =>
    (loading ??= load().then(
      (mod) => mod.default,
      (err) => {
        loading = null;
        throw err;
      },
    ));

  const open = async (run: (modal: T) => void): Promise<void> => {
    if (!component.value) {
      component.value = await preload();
      await nextTick();
    }
    if (instance.value) {
      run(instance.value as T);
    }
  };

  return { component, instance, preload, open };
};
