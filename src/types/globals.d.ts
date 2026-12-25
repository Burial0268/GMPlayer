import type { MessageApi, NotificationApi, LoadingBarApi } from "naive-ui";
import type { ConfirmApi } from "@/utils/ui/confirmSheet";

declare global {
  interface Window {
    // Audio
    AudioContext: typeof AudioContext;
    webkitAudioContext: typeof AudioContext;

    // Naive UI (mounted by Provider component)
    $message: MessageApi;
    $notification: NotificationApi;
    $dialog: ConfirmApi;
    $loadingBar: LoadingBarApi;
    $setSiteThemeWithTransition?: (mode: "light" | "dark" | "system") => void;

    // App-level helpers (App.vue and components/Shell/)
    $setSiteTitle: (title: string) => void;
    $scrollToTop: () => void;
    $cleanAll: () => Promise<void>;
    $signIn: () => void;
    $getPlaySongData: (data: unknown) => void;
  }

  // Allow bare usage without window. prefix
  var $message: Window["$message"];
  var $notification: Window["$notification"];
  var $dialog: Window["$dialog"];
  var $loadingBar: Window["$loadingBar"];
  var $setSiteTitle: Window["$setSiteTitle"];
  var $scrollToTop: Window["$scrollToTop"];
  var $cleanAll: Window["$cleanAll"];
  var $signIn: Window["$signIn"];
  var $getPlaySongData: Window["$getPlaySongData"];
}

export {};
