import { onBeforeUnmount, ref, shallowRef, watch, type Ref } from "vue";
import { getSearchHot, getSearchSuggest } from "@/api/search";

export interface HotSearch {
  searchWord: string;
  content: string;
  iconUrl?: string;
  iconType?: number;
}

const SUGGEST_DELAY_MS = 250;

/** The hot searches, fetched once, and the suggestions for what is typed while the layer is open. */
export const useSearchData = (term: Ref<string>, active: Ref<boolean>) => {
  const hot = shallowRef<HotSearch[]>([]);
  const suggest = shallowRef<Record<string, any>>({});
  const loadingHot = ref(false);

  const loadHot = async () => {
    if (loadingHot.value || hot.value.length) return;
    loadingHot.value = true;
    try {
      hot.value = (await getSearchHot()).data ?? [];
    } catch (error) {
      console.warn("[search] hot searches failed", error);
    } finally {
      loadingHot.value = false;
    }
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Tells an answer from one to an older query. */
  let generation = 0;
  const loadSuggest = async (query: string, own: number) => {
    let result: Record<string, any> = {};
    try {
      result = (await getSearchSuggest(query)).result ?? {};
    } catch (error) {
      console.warn("[search] suggestions failed", error);
    }
    if (own === generation) suggest.value = result;
  };
  watch(
    [term, active],
    ([value, open]) => {
      clearTimeout(timer);
      const own = ++generation;
      const query = value.trim();
      if (!query) suggest.value = {};
      else if (open) timer = setTimeout(() => void loadSuggest(query, own), SUGGEST_DELAY_MS);
    },
    { immediate: true },
  );
  onBeforeUnmount(() => {
    clearTimeout(timer);
    generation++;
  });

  return { hot, suggest, loadHot };
};
