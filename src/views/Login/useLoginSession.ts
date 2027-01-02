import { onBeforeUnmount, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute, useRouter } from "vue-router";
import { getLoginState, uploadDeviceName } from "@/api/login";
import { userStore } from "@/store";
import { pageCacheKey, useLayerNavigation } from "@/utils/navigation";
import type { RootEntry } from "@/utils/navigation/layers";
import { getDeviceName } from "@/utils/tauri/platform/deviceName";

export type LoginOutcome = "in" | "refused" | "failed" | "dropped";

/** What every way of logging in ends with. */
export function useLoginSession() {
  const { t } = useI18n();
  const router = useRouter();
  const route = useRoute();
  const navigation = useLayerNavigation();
  const user = userStore();

  const ownKey = pageCacheKey(route);
  let gone = false;
  onBeforeUnmount(() => (gone = true));

  // Leave the way the user came: a login the guard forced continues to the page that was asked
  // for, any other one goes back to the page that offered it.
  function leave() {
    // Confirmed on another device, the login can come while the player or the queue is over the page.
    const covered = () => navigation.current.value?.presentation !== "page";
    const proceed = () => {
      if (navigation.current.value?.pageKey === ownKey) moveOn();
    };
    if (covered()) watch(covered, proceed, { once: true });
    else proceed();
  }
  function moveOn() {
    const redirect = typeof route.query.redirect === "string" ? route.query.redirect : "";
    if (!redirect) return void navigation.closeTop();
    const root = router.resolve(redirect).meta.navigationRoot as RootEntry | undefined;
    // In place of the login, which would only send a back on again.
    if (root) void navigation.switchRoot(root, redirect, true);
    else void navigation.replacePage(redirect);
  }

  /** Takes over the account. Logging in flips `userLogin`, which loads the playlists by its uid. */
  function enter(profile: any) {
    user.setUserData(profile);
    user.userLogin = true;
  }

  /** Checks an accepted login by its cookie and enters with it, unless `wanted` has ended by then. */
  async function signIn(cookie: unknown, wanted: () => boolean): Promise<LoginOutcome> {
    try {
      if (typeof cookie !== "string" || !cookie) throw new Error("missing login cookie");
      user.setCookie(cookie.replace(/ HTTPOnly/g, ""));
      const { profile } = (await getLoginState()).data;
      if (!wanted()) return "dropped";
      if (!profile) {
        user.userLogOut();
        $message.error(t("login.loginStatus5"));
        return "refused";
      }
      enter(profile);
      // Name this login among the account's devices after the real device, as the official client does.
      void getDeviceName()
        .then((name) => name && uploadDeviceName(name))
        .catch((err) => console.warn("[Login] Failed to name this device:", err));
      $message.success(t("login.loginStatus4"));
      // 自动签到
      if ($signIn) $signIn();
      leave();
      return "in";
    } catch (err) {
      console.error(err);
      return "failed";
    }
  }

  return { isGone: () => gone, leave, enter, signIn };
}

export type LoginSession = ReturnType<typeof useLoginSession>;
