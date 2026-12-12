import { computed, onScopeDispose, ref, watch, type Component, type Ref } from "vue";
import { useI18n } from "vue-i18n";
import { ContentCopyRound, DownloadRound, ImageRound, ShareRound } from "@vicons/material";
import { drawLyricCard, encodeLyricCard } from "@/utils/lyrics/shareCard";
import { getTauri, isTauri } from "@/utils/tauri/core/runtime";
import { isMobileDevice } from "@/utils/tauri/platform/mobile";
import type { DrawnCard } from "./useShareCard";
import type { ShareContext } from "./useShareContext";

// The share commands are registered for mobile builds, the saver for desktop.
const inTauri = isTauri();
const isMobileApp = inTauri && isMobileDevice();
const canShareImage = isMobileApp || (!inTauri && typeof navigator.canShare === "function");
// Mobile WebViews have no image clipboard; the share sheet covers it there.
const canCopyImage = !isMobileApp && typeof ClipboardItem !== "undefined";

const PRIMARY = { color: "#fff", textColor: "#111" };
const SECONDARY = { secondary: true };
// The browser saves through a link, which needs its URL before the click; made
// once the selection settles, not per tap.
const LINK_DELAY = 400;

export interface ShareAction {
  key: string;
  label: string;
  icon: Component;
  primary: boolean;
  /** `n-button` props. */
  button: typeof PRIMARY | typeof SECONDARY;
  loading: boolean;
  disabled: boolean;
  run?: () => void;
  /** The browser saves through a plain download link; Tauri goes through a native dialog. */
  href?: string;
  download?: string;
}

// Dismissing the browser share sheet rejects with AbortError; that is not a failure.
function ignoreAbort(error: unknown) {
  if (!(error instanceof DOMException && error.name === "AbortError")) throw error;
}

/** What can be done with the picked lines: copy them, and copy, save or share the card. */
export function useShareActions(
  ctx: ShareContext,
  options: { drawn: Readonly<Ref<DrawnCard | undefined>> },
) {
  const { isMobile, pickedRows, fileName, run } = ctx;
  const { drawn } = options;
  const { t } = useI18n();
  const busyKey = ref<string | null>(null);
  const imageUrl = ref("");
  // The PNG of the card as last drawn, encoded only when an action needs it.
  let imageBlob: Promise<Blob> | null = null;
  let linkTimer = 0;

  function clearImage() {
    clearTimeout(linkTimer);
    if (imageUrl.value) URL.revokeObjectURL(imageUrl.value);
    imageUrl.value = "";
    imageBlob = null;
  }

  /** The PNG being shared: the last draw, at full size. */
  function cardBlob(): Promise<Blob> {
    if (!imageBlob && drawn.value) {
      const { input, assets } = drawn.value;
      imageBlob = encodeLyricCard(drawLyricCard(input, assets), input, assets);
    }
    return imageBlob!;
  }

  watch(drawn, (card) => {
    clearImage();
    if (!card || inTauri) return;
    linkTimer = window.setTimeout(
      () =>
        run(async () => {
          const url = URL.createObjectURL(await cardBlob());
          if (drawn.value === card) imageUrl.value = url;
          else URL.revokeObjectURL(url);
        }),
      LINK_DELAY,
    );
  });
  ctx.onOpen(() => {
    clearImage();
    busyKey.value = null;
  });
  ctx.onHide(() => {
    clearTimeout(linkTimer);
    busyKey.value = null;
  });
  onScopeDispose(clearImage);

  async function runAction(key: string, task: () => Promise<unknown>) {
    if (busyKey.value) return;
    busyKey.value = key;
    try {
      await run(task);
    } finally {
      if (busyKey.value === key) busyKey.value = null;
    }
  }

  const copyText = () =>
    runAction("copy-text", async () => {
      const text = pickedRows.value
        .map(({ line }) => [line.text, ...line.subs].join("\n"))
        .join("\n");
      await navigator.clipboard.writeText(text);
      window.$message.success(t("general.message.copySuccess"));
    });

  const copyImage = () =>
    runAction("copy", async () => {
      // The promise, not the blob: awaiting the encode first would spend the click's activation.
      await navigator.clipboard.write([new ClipboardItem({ "image/png": cardBlob() })]);
      window.$message.success(t("general.message.copySuccess"));
    });

  const nativeImageCall = async (cmd: string) =>
    getTauri()!.core.invoke<boolean | null>(
      cmd,
      new Uint8Array(await (await cardBlob()).arrayBuffer()),
      { headers: { "x-share": new URLSearchParams({ name: fileName.value }).toString() } },
    );

  const saveImage = () =>
    runAction("save", async () => {
      if (await nativeImageCall("share_save_image")) {
        window.$message.success(t("player.share.saved"));
      }
    });

  const shareImage = () =>
    runAction("share", async () => {
      if (isMobileApp) {
        await nativeImageCall("share_image");
        return;
      }
      const file = new File([await cardBlob()], `${fileName.value || "lyrics"}.png`, {
        type: "image/png",
      });
      await navigator.share({ files: [file] }).catch(ignoreAbort);
    });

  const actions = computed<ShareAction[]>(() => {
    const busy = Boolean(busyKey.value);
    const action = (
      key: string,
      label: string,
      icon: Component,
      primary: boolean,
      ready: boolean,
      extra: Pick<ShareAction, "run" | "href" | "download">,
    ): ShareAction => ({
      key,
      label,
      icon,
      primary,
      button: primary ? PRIMARY : SECONDARY,
      loading: busyKey.value === key,
      disabled: !ready || busy,
      ...extra,
    });
    // Nothing to act on before the first draw, nor to link before its encode.
    const ready = Boolean(drawn.value);
    const save = t("player.share.saveImage");
    const list = [
      action(
        "copy-text",
        isMobile.value ? t("player.share.copy") : t("player.share.copyText"),
        ContentCopyRound,
        false,
        pickedRows.value.length > 0,
        { run: copyText },
      ),
    ];
    if (canCopyImage) {
      list.push(
        action("copy", t("player.share.copyImage"), ImageRound, false, ready, { run: copyImage }),
      );
    }
    if (!inTauri) {
      list.push(
        action("save", save, DownloadRound, !canShareImage, Boolean(imageUrl.value), {
          href: imageUrl.value,
          download: `${fileName.value || "lyrics"}.png`,
        }),
      );
    } else if (!isMobileApp) {
      list.push(action("save", save, DownloadRound, true, ready, { run: saveImage }));
    }
    if (canShareImage) {
      list.push(
        action("share", t("player.share.share"), ShareRound, true, ready, { run: shareImage }),
      );
    }
    return list;
  });

  return { actions };
}
