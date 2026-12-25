import { computed, ref, useTemplateRef, watch } from "vue";
import type { FormInst, FormRules } from "naive-ui";
import { useI18n } from "vue-i18n";
import { sentCaptcha, sentCaptchaV1, toLogin, verifyCaptcha } from "@/api/login";
import { userStore } from "@/store";
import { openExternalUrl } from "@/utils/app/openLink";
import { isAndroid } from "@/utils/app/platform";
import { getNcmTransport } from "@/utils/ncm/request";
import { SLIDER_CODE, antiCheatToken } from "@/utils/ncm/yidun";
import { formRules } from "@/utils/ui/formRules";
import { logLoginStep } from "./loginLog";
import type { LoginSession } from "./useLoginSession";
import { useSlider } from "./useSlider";

/** Netease pauses the account's logins and names its verification page. */
const PAUSED_CODE = 8810;
/** The login waits for a second SMS code. */
const SECOND_CODE = 8830;
const RESEND_AFTER_S = 60;

// The embedded layer presents the PC client on the desktop (IDENTITY in build-ncm-protocol.mjs),
// whose login carries the anti-cheat token and sends its second code through the v1 endpoint.
const presentsPcClient = () => getNcmTransport() === "local" && !isAndroid;

/** 手机号登录：短信码 →（8821 滑块 → 带 sca 重试）→（8830 二次短信 + MUSIC_TU）→ 200；8810 交给网易云自己的验证页 */
export function usePhoneLogin(session: LoginSession) {
  const { t } = useI18n();
  const user = userStore();
  const slider = useSlider();

  const form = useTemplateRef<FormInst>("phoneForm");
  const data = ref<{ phone: string | null; captcha: string }>({ phone: null, captcha: "" });
  // An 8830 answer's MUSIC_TU: the login waits for a second SMS code, which has 6 digits (#294).
  const pendingTu = ref("");
  // The ticket belongs to the number that drew it.
  watch(
    () => data.value.phone,
    () => (pendingTu.value = ""),
  );
  const captchaLength = computed(() => (pendingTu.value ? 6 : 4));

  const rules: FormRules = {
    phone: formRules().mobileRule,
    captcha: {
      required: true,
      validator(_rule, value) {
        if (value?.length !== captchaLength.value || !/^\d+$/.test(value)) {
          return new Error(t("login.codePlaceholder"));
        }
        return true;
      },
      trigger: ["input", "blur"],
    },
  };
  const valid = async (only?: string) =>
    form.value!.validate(undefined, only ? (rule) => rule?.key === only : undefined).then(
      () => true,
      () => false,
    );

  // Strip spaces/non-digits instead of rejecting, so pasted SMS codes with spaces work cleanly.
  function onCaptchaInput(value: string) {
    data.value.captcha = value.replace(/\D+/g, "").slice(0, captchaLength.value);
  }

  // ── The code by SMS ─────────────────────────────────────────────────

  const sendText = ref(t("login.getCode"));
  const sendDisabled = ref(false);
  let countdown: ReturnType<typeof setInterval> | undefined;

  function clearCountdown() {
    clearInterval(countdown);
    if (!sendDisabled.value) return;
    sendDisabled.value = false;
    sendText.value = t("login.getCode");
  }

  function startCountdown() {
    let left = RESEND_AFTER_S;
    countdown = setInterval(() => {
      left--;
      sendText.value = `${left}s`;
      if (left > 0) return;
      clearInterval(countdown);
      sendText.value = t("login.getCodeAgain");
      sendDisabled.value = false;
    }, 1000);
  }

  async function sendCode() {
    clearInterval(countdown);
    const { phone } = data.value;
    if (!(await valid("phone"))) {
      $message.error(t("general.message.needCheck"));
      return;
    }
    sendDisabled.value = true;
    try {
      const send = pendingTu.value && presentsPcClient() ? sentCaptchaV1 : sentCaptcha;
      const res = await send(phone!);
      if (session.isGone()) return;
      if (res.code === 200) {
        $message.success(t("login.codeSuccess"));
        startCountdown();
        return;
      }
      logLoginStep("send code", res);
    } catch (err) {
      logLoginStep("send code", err);
      if (session.isGone()) return;
      sendText.value = t("login.getCodeAgain");
    }
    sendDisabled.value = false;
    $message.error(t("login.codeError"));
  }

  // ── The login ───────────────────────────────────────────────────────

  const submitting = ref(false);

  // One login attempt. A refused login (8821, 8830…) is not a 2xx, so Netease's answer rides on the
  // error; it is returned like a success so the flow below can act on its code.
  async function attempt(phone: string, captcha: string, sca?: string): Promise<any> {
    const token = presentsPcClient() ? await antiCheatToken() : "";
    try {
      return await toLogin(phone, captcha, {
        ...(sca ? { sca } : {}),
        ...(pendingTu.value ? { tu: pendingTu.value } : {}),
        ...(token ? { antiCheatToken: token } : {}),
      });
    } catch (err) {
      const body = (err as { response?: { data?: { code?: number } } })?.response?.data;
      if (body?.code) return body;
      throw err;
    }
  }

  // Retrying a paused login only deepens the pause, so the verification page is opened for the
  // user to clear it there. It comes off the network, so only a Netease https page is opened.
  function openVerification(url: unknown) {
    try {
      const { protocol, hostname, href } = new URL(String(url));
      if (protocol === "https:" && /(^|\.)163\.com$/.test(hostname)) void openExternalUrl(href);
    } catch {
      // No page to open.
    }
  }

  function onPaused(res: any) {
    logLoginStep("login", res);
    $message.warning(t("login.loginPaused"), { duration: 8000 });
    openVerification(res.redirectUrl);
    data.value.captcha = "";
  }

  async function login(phone: string, captcha: string) {
    // The second-stage code comes from the v1 endpoint and is checked by the login itself.
    if (!pendingTu.value) {
      const res = await verifyCaptcha(phone, captcha);
      if (session.isGone()) return;
      if (res.code !== 200) {
        logLoginStep("verify code", res);
        $message.error(t("login.loginStatus5"));
        return;
      }
    }

    let res = await attempt(phone, captcha);
    if (session.isGone()) return;
    if (Number(res?.code) === SLIDER_CODE) {
      const sca = await slider.pass();
      if (session.isGone() || !sca) return;
      res = await attempt(phone, captcha, sca);
      if (session.isGone()) return;
    }

    const code = Number(res?.code);
    if (code === PAUSED_CODE) return onPaused(res);
    // Only the embedded PC transport supports the 6-digit v1 second code + MUSIC_TU flow;
    // entering `pendingTu` on other transports would deadlock validation against 4-digit codes.
    if (code === SECOND_CODE && res.MUSIC_TU && presentsPcClient()) {
      pendingTu.value = String(res.MUSIC_TU);
      data.value.captcha = "";
      clearCountdown();
      sendText.value = t("login.getCodeAgain");
      $message.warning(t("login.needSecondCode"));
      return;
    }
    if (!res?.profile) {
      logLoginStep("login", res);
      user.userLogOut();
      $message.error(t("login.loginStatus5"));
      data.value.captcha = "";
      return;
    }
    pendingTu.value = "";
    const outcome = await session.signIn(res.cookie, () => !session.isGone());
    if (outcome === "failed" && !session.isGone()) $message.error(t("login.loginStatus5"));
  }

  async function submit() {
    if (submitting.value) return;
    if (!(await valid())) {
      $loadingBar.error();
      $message.error(t("general.message.needCheck"));
      return;
    }
    if (submitting.value) return;
    submitting.value = true;
    try {
      await login(data.value.phone!, data.value.captcha);
    } catch (err) {
      logLoginStep("login", err);
      $loadingBar.error();
      $message.error(t("login.loginStatus5"));
    } finally {
      submitting.value = false;
    }
  }

  return {
    data,
    rules,
    captchaLength,
    onCaptchaInput,
    sendText,
    sendDisabled,
    sendCode,
    submitting,
    submit,
    sliderActive: slider.active,
    abortSlider: slider.abort,
    clearCountdown,
  };
}
