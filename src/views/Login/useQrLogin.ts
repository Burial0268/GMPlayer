import { ref } from "vue";
import type { MessageReactive } from "naive-ui";
import { useI18n } from "vue-i18n";
import { checkQr, getLoginState, getQrKey } from "@/api/login";
import { userStore } from "@/store";
import type { LoginSession } from "./useLoginSession";

const POLL_MS = 1000;
/** What Netease says of a code: gone, not scanned yet, scanned, confirmed. */
const EXPIRED = 800;
const WAITING = 801;
const SCANNED = 802;
const CONFIRMED = 803;

/** The code to scan, a new one whenever the last ran out, until it is confirmed or stopped. */
export function useQrLogin(session: LoginSession) {
  const { t } = useI18n();
  const user = userStore();
  const url = ref<string | null>(null);
  const status = ref(t("login.loginStatus1"));

  let running = false;
  /** Bumped at every stop: an answer to an earlier run comes too late. */
  let run = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  let scanned: MessageReactive | null = null;

  function clearScanned() {
    scanned?.destroy();
    scanned = null;
  }

  function stop() {
    running = false;
    run += 1;
    clearInterval(timer);
    clearScanned();
  }

  function start() {
    stop();
    running = true;
    void showCode(run);
  }

  async function showCode(id: number) {
    try {
      const { profile } = (await getLoginState()).data;
      if (id !== run) return;
      if (profile && (user.cookie || window.localStorage.getItem("cookie"))) {
        stop();
        $message.info(t("login.loggedIn"));
        session.enter(profile);
        session.leave();
        return;
      }
      user.userLogOut();
      const res = await getQrKey();
      if (id !== run) return;
      if (res.code !== 200) {
        $message.error(t("login.loginStatus6"));
        return;
      }
      url.value = `https://music.163.com/login?codekey=${res.data.unikey}`;
      poll(res.data.unikey, id);
    } catch (err) {
      console.error(err);
    }
  }

  function poll(key: string, id: number) {
    let asking = false;
    timer = setInterval(async () => {
      if (!key || asking) return;
      asking = true;
      try {
        const res = await checkQr(key);
        if (id === run) onAnswer(res, id);
      } catch (err) {
        if (id === run) console.error(err);
      } finally {
        asking = false;
      }
    }, POLL_MS);
  }

  function onAnswer(res: any, id: number) {
    if (res.code === EXPIRED) {
      status.value = t("login.loginStatus2");
      start();
    } else if (res.code === WAITING) {
      clearScanned();
      status.value = t("login.loginStatus1");
    } else if (res.code === SCANNED) {
      status.value = t("login.loginStatus3");
      scanned ??= $message.loading(t("login.loginStatus3"), { duration: 0 });
    } else if (res.code === CONFIRMED) {
      clearInterval(timer);
      clearScanned();
      void signIn(res.cookie, id);
    }
  }

  async function signIn(cookie: unknown, id: number) {
    const outcome = await session.signIn(cookie, () => id === run);
    if (outcome === "in") {
      status.value = t("login.loginStatus4");
      stop();
    } else if (outcome === "refused" || (outcome === "failed" && id === run)) {
      start();
    } else if (outcome === "failed" && !session.isGone()) {
      $message.error(t("login.loginStatus5"));
    }
  }

  return { url, status, start, stop, isRunning: () => running };
}
