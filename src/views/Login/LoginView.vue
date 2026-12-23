<template>
  <div class="login">
    <div class="title">
      <img src="/images/logo/favicon.png" alt="logo" />
      <n-text>{{ $t("login.login", { name: siteTitle }) }}</n-text>
    </div>
    <n-tabs
      v-model:value="activeTab"
      animated
      class="content"
      type="segment"
      justify-content="space-evenly"
      :pane-style="{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        paddingTop: '30px',
      }"
      @update:value="tabChange"
    >
      <n-tab-pane name="qr" :tab="$t('login.qr')">
        <n-card class="qr-img">
          <n-skeleton v-if="!qrImg" style="min-width: 180px" height="180px" width="180px" />
          <QrcodeVue
            v-else
            class="qr"
            :value="qrImg"
            :size="180"
            level="H"
            background="#00000000"
            :foreground="setting.themeData.primaryColor"
          />
        </n-card>
        <span class="tip">{{ loginStatus }}</span>
      </n-tab-pane>
      <n-tab-pane name="phone" :tab="$t('login.phone')">
        <n-form
          class="phone"
          ref="phoneFormRef"
          :model="phoneFormData"
          :rules="phoneFormRules"
          :show-label="false"
        >
          <n-form-item path="phone">
            <n-input
              :placeholder="$t('login.phonePlaceholder')"
              v-model:value="phoneFormData.phone"
            >
              <template #prefix>
                <n-icon :component="PhoneAndroidRound" />
              </template>
            </n-input>
          </n-form-item>
          <n-form-item class="captcha-item" path="captcha">
            <div class="captcha-field">
              <!-- One field, not a box per digit: moving focus per keystroke restarts the Android
                   keyboard's connection, and a digit typed meanwhile landed in the previous box. -->
              <n-input
                class="captcha-input"
                :value="phoneFormData.captcha"
                :maxlength="captchaLength"
                :input-props="{ inputmode: 'numeric', autocomplete: 'one-time-code' }"
                :placeholder="$t('login.codePlaceholder')"
                @update:value="onCaptchaInput"
              >
                <template #prefix>
                  <n-icon :component="SmsRound" />
                </template>
              </n-input>
              <n-button
                class="send-btn"
                type="primary"
                :disabled="captchaDisabled"
                @click="getCaptcha(phoneFormData.phone)"
              >
                {{ captchaText }}
              </n-button>
            </div>
          </n-form-item>
          <n-form-item>
            <n-button
              style="width: 100%"
              type="primary"
              :loading="phoneSubmitting"
              :disabled="phoneSubmitting"
              @click="phoneLogin"
            >
              {{ $t("login.login") }}
            </n-button>
          </n-form-item>
          <!-- 易盾 slider for an 8821 answer; the SDK renders into it. -->
          <div v-show="sliderActive" ref="sliderHost" class="slider-host" />
        </n-form>
      </n-tab-pane>
      <n-tab-pane name="email" :tab="$t('login.email')">
        <n-alert style="width: 100%; margin-top: -20px; margin-bottom: 12px" type="warning">
          {{ $t("login.canNotUse") }}
        </n-alert>
      </n-tab-pane>
    </n-tabs>
  </div>
</template>

<script setup lang="ts">
import { userStore, musicStore, settingStore } from "@/store";
import {
  getLoginState,
  getQrKey,
  checkQr,
  toLogin,
  sentCaptcha,
  sentCaptchaV1,
  verifyCaptcha,
  uploadDeviceName,
} from "@/api/login";
import { getDeviceName } from "@/utils/tauri/platform/deviceName";
import { useRoute, useRouter } from "vue-router";
import { useLayerNavigation } from "@/utils/navigation";
import type { RootEntry } from "@/utils/navigation/layers";
import { PhoneAndroidRound, SmsRound } from "@vicons/material";
import { formRules } from "@/utils/ui/formRules";
import { useI18n } from "vue-i18n";
import QrcodeVue from "qrcode.vue";
import type { FormRules } from "naive-ui";
import { getNcmTransport } from "@/utils/ncm/request";
import { SLIDER_CODE, antiCheatToken, solveSlider } from "@/utils/ncm/yidun";
import { openExternalUrl } from "@/utils/app/openLink";
import { isAndroid } from "@/utils/app/platform";
import { logNative } from "@/utils/tauri/core/nativeLog";

const { t } = useI18n();
const router = useRouter();
const route = useRoute();
const navigation = useLayerNavigation();

// Leave the way the user came: a login the guard forced continues to the page that was asked
// for, any other one goes back to the page that offered it.
const leaveLogin = () => {
  const redirect = typeof route.query.redirect === "string" ? route.query.redirect : "";
  if (!redirect) return void navigation.closeTop();
  const root = router.resolve(redirect).meta.navigationRoot as RootEntry | undefined;
  if (root) void navigation.switchRoot(root, redirect);
  else void navigation.replacePage(redirect);
};
const user = userStore();
const music = musicStore();
const setting = settingStore();
const siteTitle = import.meta.env.VITE_SITE_TITLE;
const { mobileRule } = formRules();

// 二维码数据
const qrImg = ref(null);
const loginStatus = ref(t("login.loginStatus1"));

interface PhoneFormData {
  phone: string | null;
  captcha: string;
}

// 手机号登录数据
const phoneFormRef = ref(null);
const phoneFormData = ref<PhoneFormData>({
  phone: null,
  captcha: "",
});
const phoneFormRules: FormRules = {
  phone: mobileRule,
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
// An 8830 answer's MUSIC_TU: the login waits for a second SMS code, which has 6 digits (#294).
const pendingTu = ref("");
// The ticket belongs to the number that drew it.
watch(
  () => phoneFormData.value.phone,
  () => (pendingTu.value = ""),
);
const activeTab = ref<"qr" | "phone" | "email">("qr");
const phoneSubmitting = ref(false);
let sliderAbort: AbortController | null = null;
const abortSlider = () => {
  sliderAbort?.abort();
  sliderAbort = null;
  sliderActive.value = false;
  sliderHost.value?.replaceChildren();
};

const captchaLength = computed(() => (pendingTu.value ? 6 : 4));
const sliderActive = ref(false);
const sliderHost = ref<HTMLElement | null>(null);
// The embedded layer presents the PC client on the desktop (IDENTITY in build-ncm-protocol.mjs),
// whose login carries the anti-cheat token and sends its second code through the v1 endpoint.
const presentsPcClient = () => getNcmTransport() === "local" && !isAndroid;
let captchaTimeOut: ReturnType<typeof setInterval> | null = null;
const clearCaptchaCountdown = () => {
  if (captchaTimeOut !== null) {
    clearInterval(captchaTimeOut);
    captchaTimeOut = null;
  }
  if (captchaDisabled.value) {
    captchaDisabled.value = false;
    captchaText.value = t("login.getCode");
  }
};

// A login step's outcome, for GMPlayer.log: `console` never leaves the WebView, and ncm-core only
// logs what upstream counts as an HTTP failure (Netease's 400/502 bodies come back as successes).
// Netease's code and message only: strip URLs/queries so transport errors never log secrets.
const logLoginStep = (step: string, outcome: unknown) => {
  const response = (outcome as { response?: { status?: number; data?: unknown } })?.response;
  const body = (response?.data ?? (outcome instanceof Error ? null : outcome)) as {
    code?: unknown;
    message?: string;
    msg?: string;
  } | null;
  let detail: string;
  if (body && body.code !== undefined) {
    detail = `code ${body.code} ${body.message ?? body.msg ?? ""}`;
  } else if (response?.status) {
    detail = `HTTP ${response.status}`;
  } else if (outcome instanceof Error) {
    // Strip URLs (which may include query params on some HTTP clients).
    const safeMsg = outcome.message.replace(/https?:\/\/\S+/gi, "[url]");
    detail = `${outcome.name}: ${safeMsg}`;
  } else {
    detail = "unknown error";
  }
  logNative("warn", `[login] ${step}: ${detail}`.trim());
};
const captchaText = ref(t("login.getCode"));
const captchaDisabled = ref(false);

// Strip spaces/non-digits instead of rejecting, so pasted SMS codes with spaces work cleanly.
const onCaptchaInput = (value: string) => {
  phoneFormData.value.captcha = value.replace(/\D+/g, "").slice(0, captchaLength.value);
};

// 二维码轮询会话
let qrCheckInterval: ReturnType<typeof setInterval> | null = null;
let qrSessionId = 0;
let qrCheckInFlight = false;
let qrTabActive = false;

// 登陆状态弹窗
const loginStateMessage = ref(null);

// 是否已卸载
let isUnmounted = false;

const clearLoginStateMessage = () => {
  loginStateMessage.value?.destroy?.();
  loginStateMessage.value = null;
};

const clearQrPollingTimer = () => {
  if (qrCheckInterval !== null) {
    clearInterval(qrCheckInterval);
    qrCheckInterval = null;
  }
  qrCheckInFlight = false;
};

// 使旧的二维码请求和轮询响应失效，避免 keep-alive 页面留下孤儿定时器
const stopQrPolling = () => {
  qrSessionId += 1;
  clearQrPollingTimer();
  clearLoginStateMessage();
};

const isQrSessionActive = (sessionId: number) =>
  !isUnmounted && qrTabActive && sessionId === qrSessionId;

const startQrPollingSession = () => {
  if (isUnmounted || !qrTabActive) return;
  stopQrPolling();
  void getQrKeyData(qrSessionId);
};

const activateLoginPage = () => {
  if (isUnmounted) return;
  music.setPlayBarState(false);
  if (activeTab.value === "qr" && !qrTabActive) {
    qrTabActive = true;
    startQrPollingSession();
  }
};

// 储存登录信息
const saveLoginData = async (data, sessionId?: number) => {
  // 验证用户登录信息
  try {
    if (typeof data?.cookie !== "string" || !data.cookie) {
      throw new Error("missing login cookie");
    }
    data.cookie = data.cookie.replaceAll(" HTTPOnly", "");
    user.setCookie(data.cookie);
    const res = await getLoginState();
    if (isUnmounted || (sessionId !== undefined && !isQrSessionActive(sessionId))) return;
    if (res.data.profile) {
      stopQrPolling();
      user.setUserData(res.data.profile);
      user.userLogin = true;
      // Name this login among the account's devices after the real device, as the official client does.
      void getDeviceName()
        .then((name) => name && uploadDeviceName(name))
        .catch((err) => console.warn("[Login] Failed to name this device:", err));
      loginStatus.value = t("login.loginStatus4");
      $message.success(t("login.loginStatus4"));
      // 自动签到
      if ($signIn) $signIn();
      leaveLogin();
    } else {
      user.userLogOut();
      $message.error(t("login.loginStatus5"));
      if (sessionId !== undefined) startQrPollingSession();
    }
  } catch (err) {
    console.error(err);
    if (sessionId !== undefined && isQrSessionActive(sessionId)) {
      startQrPollingSession();
    } else if (!isUnmounted) {
      $message.error(t("login.loginStatus5"));
    }
  }
};

// 获取二维码登录 key
const getQrKeyData = async (sessionId = qrSessionId) => {
  if (!isQrSessionActive(sessionId)) return;
  try {
    // 检测是否登录
    const stateRes = await getLoginState();
    if (!isQrSessionActive(sessionId)) return;
    if (stateRes.data.profile && (user.cookie || window.localStorage.getItem("cookie"))) {
      stopQrPolling();
      $message.info(t("login.loggedIn"));
      // Logging in flips userLogin, which loads the playlists; they need the uid.
      user.setUserData(stateRes.data.profile);
      user.userLogin = true;
      leaveLogin();
    } else {
      user.userLogOut();
      clearQrPollingTimer();
      const qrRes = await getQrKey();
      if (!isQrSessionActive(sessionId)) return;
      if (qrRes.code === 200) {
        qrImg.value = `https://music.163.com/login?codekey=${qrRes.data.unikey}`;
        checkQrState(qrRes.data.unikey, sessionId);
      } else {
        $message.error(t("login.loginStatus6"));
      }
    }
  } catch (err) {
    console.error(err);
  }
};

// 检测二维码登陆状态
const checkQrState = (key, sessionId: number) => {
  if (!isQrSessionActive(sessionId)) return;
  clearQrPollingTimer();
  qrCheckInterval = setInterval(() => {
    if (!key || !isQrSessionActive(sessionId) || qrCheckInFlight) return;
    qrCheckInFlight = true;
    checkQr(key)
      .then((res) => {
        if (!isQrSessionActive(sessionId)) return;
        if (res.code === 800) {
          stopQrPolling();
          loginStatus.value = t("login.loginStatus2");
          startQrPollingSession();
        } else if (res.code === 801) {
          clearLoginStateMessage();
          loginStatus.value = t("login.loginStatus1");
        } else if (res.code === 802) {
          loginStatus.value = t("login.loginStatus3");
          if (!loginStateMessage.value) {
            loginStateMessage.value = $message.loading(t("login.loginStatus3"), {
              duration: 0,
            });
          }
        } else if (res.code === 803) {
          clearQrPollingTimer();
          clearLoginStateMessage();
          saveLoginData(res, sessionId);
        }
      })
      .catch((err) => {
        if (isQrSessionActive(sessionId)) console.error(err);
      })
      .finally(() => {
        if (sessionId === qrSessionId) qrCheckInFlight = false;
      });
  }, 1000);
};

// 获取验证码
const getCaptcha = (data) => {
  clearInterval(captchaTimeOut);
  phoneFormRef.value?.validate(
    async (errors) => {
      if (errors) {
        $message.error(t("general.message.needCheck"));
      } else {
        captchaDisabled.value = true;
        try {
          const res = await (pendingTu.value && presentsPcClient()
            ? sentCaptchaV1(data)
            : sentCaptcha(data));
          if (isUnmounted) return;
          if (res.code === 200) {
            $message.success(t("login.codeSuccess"));
            let countDown = 60;
            captchaTimeOut = setInterval(() => {
              countDown--;
              captchaText.value = countDown + "s";
              if (countDown === 0) {
                clearInterval(captchaTimeOut);
                captchaText.value = t("login.getCodeAgain");
                captchaDisabled.value = false;
              }
            }, 1000);
          } else {
            logLoginStep("send code", res);
            captchaDisabled.value = false;
            $message.error(t("login.codeError"));
          }
        } catch (err) {
          logLoginStep("send code", err);
          if (isUnmounted) return;
          captchaDisabled.value = false;
          captchaText.value = t("login.getCodeAgain");
          $message.error(t("login.codeError"));
        }
      }
    },
    (rule) => {
      return rule?.key === "phone";
    },
  );
};

// One login attempt. A refused login (8821, 8830…) is not a 2xx, so Netease's answer rides on the
// error; it is returned like a success so the flow below can act on its code.
const attemptPhoneLogin = async (phone: string, captcha: string, sca?: string) => {
  const token = presentsPcClient() ? await antiCheatToken() : "";
  try {
    return await toLogin(phone, captcha, {
      ...(sca ? { sca } : {}),
      ...(pendingTu.value ? { tu: pendingTu.value } : {}),
      ...(token ? { antiCheatToken: token } : {}),
    });
  } catch (err) {
    const body = (err as { response?: { data?: { code?: number } } })?.response?.data;
    if (body?.code) return body as any;
    throw err;
  }
};

// The slider's validate for an 8821, or null if it could not be passed.
const passSlider = async (): Promise<string | null> => {
  abortSlider();
  const controller = new AbortController();
  sliderAbort = controller;
  sliderActive.value = true;
  $message.info(t("login.needSlider"));
  await nextTick();
  try {
    const host = sliderHost.value;
    return host ? await solveSlider(host, host.clientWidth || 320, controller.signal) : null;
  } catch (err) {
    if (controller.signal.aborted || (err as { name?: string })?.name === "AbortError") {
      return null;
    }
    logLoginStep("slider", err);
    $message.error(t("login.sliderFailed"));
    return null;
  } finally {
    if (sliderAbort === controller) {
      sliderAbort = null;
      sliderActive.value = false;
    }
  }
};

// 8810 pauses logins for this account and names Netease's verification page. Retrying only deepens
// it, so the page is opened for the user to clear it there. It comes off the network, so only a
// Netease https page is opened.
const openLoginVerification = (url: unknown): boolean => {
  try {
    const parsed = new URL(String(url));
    if (parsed.protocol !== "https:" || !/(^|\.)163\.com$/.test(parsed.hostname)) return false;
    void openExternalUrl(parsed.href);
    return true;
  } catch {
    return false;
  }
};

const handlePausedLogin = (loginRes: any): boolean => {
  if (Number(loginRes?.code) !== 8810) return false;
  logLoginStep("login", loginRes);
  $message.warning(t("login.loginPaused"), { duration: 8000 });
  openLoginVerification(loginRes.redirectUrl);
  phoneFormData.value.captcha = "";
  return true;
};

// 手机号登录：短信码 →（8821 滑块 → 带 sca 重试）→（8830 二次短信 + MUSIC_TU）→ 200；8810 交给网易云自己的验证页
const phoneLogin = async (e) => {
  e.preventDefault();
  if (phoneSubmitting.value) return;
  phoneFormRef.value?.validate(async (errors) => {
    if (!errors) {
      if (phoneSubmitting.value) return;
      phoneSubmitting.value = true;
      try {
        const phone = phoneFormData.value.phone;
        const captcha = phoneFormData.value.captcha;
        // The second-stage code comes from the v1 endpoint and is checked by the login itself.
        if (!pendingTu.value) {
          const verifyRes = await verifyCaptcha(phone, captcha);
          if (isUnmounted) return;
          if (verifyRes.code !== 200) {
            logLoginStep("verify code", verifyRes);
            $message.error(t("login.loginStatus5"));
            return;
          }
        }
        let loginRes = await attemptPhoneLogin(phone, captcha);
        if (isUnmounted) return;
        if (handlePausedLogin(loginRes)) return;
        if (Number(loginRes?.code) === SLIDER_CODE) {
          const sca = await passSlider();
          if (isUnmounted || !sca) return;
          loginRes = await attemptPhoneLogin(phone, captcha, sca);
          if (isUnmounted) return;
          if (handlePausedLogin(loginRes)) return;
        }
        // Only the embedded PC transport supports the 6-digit v1 second code + MUSIC_TU flow;
        // entering `pendingTu` on other transports would deadlock validation against 4-digit codes.
        if (Number(loginRes?.code) === 8830 && loginRes.MUSIC_TU && presentsPcClient()) {
          pendingTu.value = String(loginRes.MUSIC_TU);
          phoneFormData.value.captcha = "";
          clearCaptchaCountdown();
          captchaText.value = t("login.getCodeAgain");
          $message.warning(t("login.needSecondCode"));
          return;
        }
        if (loginRes?.profile) {
          pendingTu.value = "";
          await saveLoginData(loginRes);
        } else {
          logLoginStep("login", loginRes);
          user.userLogOut();
          $message.error(t("login.loginStatus5"));
          phoneFormData.value.captcha = "";
        }
      } catch (err) {
        logLoginStep("login", err);
        $loadingBar.error();
        $message.error(t("login.loginStatus5"));
      } finally {
        phoneSubmitting.value = false;
      }
    } else {
      $loadingBar.error();
      $message.error(t("general.message.needCheck"));
    }
  });
};

// Tab 切换
const tabChange = (val: "qr" | "phone" | "email") => {
  activeTab.value = val;
  if (val === "qr") {
    abortSlider();
    qrTabActive = true;
    startQrPollingSession();
  } else {
    qrTabActive = false;
    stopQrPolling();
    if (val !== "phone") abortSlider();
  }
};

onMounted(() => {
  $setSiteTitle(t("login.login"));
  activateLoginPage();
});

onActivated(() => {
  // keep-alive 复用时仅在二维码页重新获取二维码；首次激活由 onMounted 的幂等保护接管
  activateLoginPage();
});

onDeactivated(() => {
  qrTabActive = false;
  // keep-alive 缓存时恢复控制条并清除定时器与滑块
  music.setPlayBarState(true);
  stopQrPolling();
  abortSlider();
  clearCaptchaCountdown();
});

onBeforeUnmount(() => {
  isUnmounted = true;
  qrTabActive = false;
  // 恢复控制条
  music.setPlayBarState(true);
  // 清除定时器与滑块
  stopQrPolling();
  abortSlider();
  clearCaptchaCountdown();
});
</script>

<style lang="scss" scoped>
.login {
  margin-top: 40px;
  display: flex;
  flex-direction: column;
  align-items: center;
  .title {
    display: flex;
    flex-direction: column;
    align-items: center;
    img {
      width: 80px;
      height: 80px;
      margin-bottom: 20px;
    }
    span {
      font-size: 26px;
      font-weight: 700;
    }
  }
  .content {
    width: 300px;
    margin-top: 30px;
    .qr-img {
      width: 220px;
      height: 220px;
      border-radius: var(--radius-md);
      background-color: #fff;
      :deep(.n-card__content) {
        display: flex;
        align-items: center;
        justify-content: center;
        .n-skeleton {
          border-radius: var(--radius-md);
        }
      }
    }
    .tip {
      margin: 12px 0;
      opacity: 0.8;
    }
    .phone {
      width: 100%;
      padding: 0 4px;
      box-sizing: border-box;
      .slider-host {
        display: flex;
        justify-content: center;
        width: 100%;
        min-height: 40px;
      }
      .captcha-field {
        width: 100%;
        display: flex;
        flex-direction: row;
        align-items: center;
        gap: 12px;
        .captcha-input {
          flex: 1;
          min-width: 0;
        }
        .send-btn {
          flex: none;
          white-space: nowrap;
        }
      }
    }
    :deep(.n-input) {
      .n-input__prefix {
        margin-right: 8px;
      }
    }
  }
}
</style>
