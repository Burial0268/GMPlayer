<template>
  <div class="login">
    <div class="title">
      <img src="/images/logo/favicon.png" alt="logo" />
      <n-text>{{ $t("login.login", { name: siteTitle }) }}</n-text>
    </div>
    <n-tabs
      :value="tab"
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
      @update:value="onTab"
    >
      <n-tab-pane name="qr" :tab="$t('login.qr')">
        <n-card class="qr-img">
          <n-skeleton v-if="!qrUrl" style="min-width: 180px" height="180px" width="180px" />
          <QrcodeVue
            v-else
            class="qr"
            :value="qrUrl"
            :size="180"
            level="H"
            background="#00000000"
            :foreground="setting.themeData.primaryColor"
          />
        </n-card>
        <span class="tip">{{ qrStatus }}</span>
      </n-tab-pane>
      <n-tab-pane name="phone" :tab="$t('login.phone')">
        <n-form class="phone" ref="phoneForm" :model="phone" :rules="rules" :show-label="false">
          <n-form-item path="phone">
            <n-input :placeholder="$t('login.phonePlaceholder')" v-model:value="phone.phone">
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
                :value="phone.captcha"
                :maxlength="captchaLength"
                :input-props="{ inputmode: 'numeric', autocomplete: 'one-time-code' }"
                :placeholder="$t('login.codePlaceholder')"
                @update:value="onCaptchaInput"
              >
                <template #prefix>
                  <n-icon :component="SmsRound" />
                </template>
              </n-input>
              <n-button class="send-btn" type="primary" :disabled="sendDisabled" @click="sendCode">
                {{ sendText }}
              </n-button>
            </div>
          </n-form-item>
          <n-form-item>
            <n-button
              style="width: 100%"
              type="primary"
              :loading="submitting"
              :disabled="submitting"
              @click.prevent="submit"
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
import { onActivated, onBeforeUnmount, onDeactivated, onMounted, ref } from "vue";
import { PhoneAndroidRound, SmsRound } from "@vicons/material";
import QrcodeVue from "qrcode.vue";
import { useI18n } from "vue-i18n";
import { musicStore, settingStore } from "@/store";
import { useLoginSession } from "./useLoginSession";
import { usePhoneLogin } from "./usePhoneLogin";
import { useQrLogin } from "./useQrLogin";

type Tab = "qr" | "phone" | "email";

const { t } = useI18n();
const music = musicStore();
const setting = settingStore();
const siteTitle = import.meta.env.VITE_SITE_TITLE;

const session = useLoginSession();
const qr = useQrLogin(session);
const { url: qrUrl, status: qrStatus } = qr;
const {
  data: phone,
  rules,
  captchaLength,
  onCaptchaInput,
  sendText,
  sendDisabled,
  sendCode,
  submitting,
  submit,
  sliderActive,
  abortSlider,
  clearCountdown,
} = usePhoneLogin(session);

const tab = ref<Tab>("qr");

function onTab(next: Tab) {
  tab.value = next;
  if (next === "qr") qr.start();
  else qr.stop();
  if (next !== "phone") abortSlider();
}

// The page is kept alive, so it wakes and sleeps besides mounting: both come at the first opening.
function wake() {
  music.setPlayBarState(false);
  if (tab.value === "qr" && !qr.isRunning()) qr.start();
}

function sleep() {
  music.setPlayBarState(true);
  qr.stop();
  abortSlider();
  clearCountdown();
}

onMounted(() => {
  $setSiteTitle(t("login.login"));
  wake();
});
onActivated(wake);
onDeactivated(sleep);
onBeforeUnmount(sleep);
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
