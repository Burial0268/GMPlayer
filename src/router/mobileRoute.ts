import {
  defineComponent,
  h,
  inject,
  onMounted,
  provide,
  shallowRef,
  toRef,
  type Component,
} from "vue";
import { useRoute, useRouter } from "vue-router";
import PageLoadState from "@/components/Navigation/PageLoadState.vue";
import DetailPageSkeleton from "@/components/Navigation/DetailPageSkeleton.vue";
import { tabShownKey } from "@/composables/usePageShown";
import { pageCacheKey } from "@/utils/navigation/layers";
import { useLayerNavigation } from "@/utils/navigation";
import { pageSourceKey, sourceSnapshot } from "@/utils/navigation/sources";

type RouteModule = { default: Component };
let surfaceId = 0;

/** Commit a stable route surface before downloading the page module. */
export function mobileRoute(loader: () => Promise<RouteModule>, nested = false) {
  let resolved: Component | undefined;
  let pending: Promise<RouteModule> | undefined;
  const load = () =>
    (pending ??= loader()
      .then((module) => {
        resolved = module.default;
        return module;
      })
      .catch((error) => {
        pending = undefined;
        throw error;
      }));

  const Surface = defineComponent({
    name: `RouteSurface${++surfaceId}`,
    inheritAttrs: false,
    // Only a main tab that stays in the document has it.
    props: { tabShown: { type: Boolean, default: undefined } },
    setup(props, { attrs }) {
      const router = useRouter();
      // The page's own, which stands still while the page is hidden (AppLayerHost.vue).
      const route = useRoute();
      const key = pageCacheKey(route);
      const routeName = route.name;
      const component = shallowRef(resolved);
      const failed = shallowRef(false);
      const navigation = useLayerNavigation();
      if (!nested) provide(pageSourceKey, sourceSnapshot(navigation.current.value?.source));
      // A page inside a tab has it from the tab.
      const tabShown = nested ? inject(tabShownKey, undefined) : toRef(props, "tabShown");
      if (!nested && props.tabShown !== undefined) provide(tabShownKey, toRef(props, "tabShown"));
      let rendered = false;

      const resolve = async () => {
        failed.value = false;
        try {
          component.value = (await load()).default;
        } catch (error) {
          failed.value = true;
          console.warn("[navigation] page module failed to load", error);
        }
      };
      onMounted(() => {
        if (!component.value) void resolve();
      });

      return () => {
        const mayMount =
          rendered ||
          (pageCacheKey(router.currentRoute.value) === key &&
            (!nested || router.currentRoute.value.name === routeName) &&
            // Building a tab takes longer than the switch to it, and would hold that up.
            !(tabShown?.value && navigation.isTransitioning.value));
        let content;
        if (component.value && mayMount) {
          rendered = true;
          // No slots: given any, all of the page renders again each time a tab is left or comes back.
          content = h(component.value, attrs);
        } else if (tabShown?.value === false) {
          // Left before its code came. A placeholder's spinner would run on out of sight.
          content = undefined;
        } else if (!failed.value && !nested && route.meta.navigationDetail) {
          content = h(DetailPageSkeleton, { kind: route.meta.navigationDetail });
        } else {
          content = h(PageLoadState, {
            loading: !failed.value,
            error: failed.value,
            onRetry: resolve,
          });
        }
        return h(
          "div",
          {
            class: nested ? "route-tab-surface" : "route-surface",
            "data-route-key": nested ? undefined : key,
          },
          nested
            ? content
            : h(
                "div",
                { class: "route-surface-scroll" },
                h("div", { class: "route-surface-content" }, content),
              ),
        );
      };
    },
  });

  // Every width commits at once and the surface shows its placeholder. The download starts with
  // the navigation; on desktop the surface mounts only after the old page has faded out.
  return () => {
    load().catch(() => {}); // the surface reports the failure and retries
    return Promise.resolve(Surface);
  };
}
