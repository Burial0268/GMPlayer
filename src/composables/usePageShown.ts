import { inject, onActivated, onDeactivated, watch, type InjectionKey, type Ref } from "vue";

/** Provided by a main tab that stays in the document (`createPageStack`): whether it is on screen. */
export const tabShownKey: InjectionKey<Readonly<Ref<boolean | undefined>>> = Symbol("tab-shown");

/**
 * `onActivated` and `onDeactivated` for what can be on a main tab as well: those two never run when
 * a tab that stays in the document is left or comes back.
 */
export function usePageShown(shown: () => void, hidden: () => void) {
  const tab = inject(tabShownKey, undefined);
  // Of the pages inside a tab, one put away by its own KeepAlive stays so when the tab comes back.
  let active = true;
  onActivated(() => {
    active = true;
    if (tab?.value !== false) shown();
  });
  onDeactivated(() => {
    active = false;
    hidden();
  });
  if (tab)
    watch(
      tab,
      (now) => {
        if (active) (now ? shown : hidden)();
      },
      { flush: "post" },
    );
}
