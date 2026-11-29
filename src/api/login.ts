/**
 * Login API - 登录相关接口
 */

import request, { getNcmTransport } from "@/utils/ncm/request";
import { withCookie } from "@/utils/ncm/localTransport";
import { buildNeteaseAndroidCookie, NETEASE_ANDROID_USER_AGENT } from "@/utils/ncm/neteaseClient";

// Without an `os` upstream logs in as the PC client, so a phone showed up among the account's
// devices as a computer, while the listen report claims the Android client on that session.
// Embedded transport only: on `remote` the session cookie lives in the jar, and a `cookie` param
// would put MUSIC_U into the deployed API's URL.
const clientIdentity = (): Record<string, string> =>
  /Android/i.test(navigator.userAgent) && getNcmTransport() === "local"
    ? {
        cookie: buildNeteaseAndroidCookie(withCookie({}).cookie as string | undefined),
        ua: NETEASE_ANDROID_USER_AGENT,
      }
    : {};

export const login = {
  /**
   * 生成二维码 key
   */
  getQrKey: () =>
    request<any>({
      method: "GET",
      hiddenBar: true,
      url: "/login/qr/key",
      params: { timestamp: Date.now(), ...clientIdentity() },
    }),

  /**
   * 生成二维码
   */
  createQr: (key: string, qrimg = true) =>
    request<any>({
      method: "GET",
      hiddenBar: true,
      url: "/login/qr/create",
      params: { key, qrimg, timestamp: Date.now(), ...clientIdentity() },
    }),

  /**
   * 检查二维码状态
   */
  checkQr: (key: string) =>
    request<any>({
      method: "GET",
      hiddenBar: true,
      url: "/login/qr/check",
      params: { key, timestamp: Date.now(), ...clientIdentity() },
    }),

  /**
   * 手机号登录
   */
  byPhone: (phone: string, captcha: string) =>
    request<any>({
      method: "GET",
      hiddenBar: true,
      url: "/login/cellphone",
      params: { phone, captcha, timestamp: Date.now(), ...clientIdentity() },
    }),

  /**
   * 发送验证码
   */
  sendCaptcha: (phone: string) =>
    request<any>({
      method: "GET",
      url: "/captcha/sent",
      params: { phone, timestamp: Date.now(), ...clientIdentity() },
    }),

  /**
   * 验证验证码
   */
  verifyCaptcha: (phone: string, captcha: string) =>
    request<any>({
      method: "GET",
      hiddenBar: true,
      url: "/captcha/verify",
      params: { phone, captcha, timestamp: Date.now(), ...clientIdentity() },
    }),

  /**
   * 获取登录状态
   */
  getStatus: () =>
    request<any>({
      method: "GET",
      hiddenBar: true,
      url: "/login/status",
      params: { timestamp: Date.now(), ...clientIdentity() },
    }),

  /**
   * 刷新登录
   */
  refresh: () =>
    request<any>({
      method: "GET",
      hiddenBar: true,
      url: "/login/refresh",
      params: { timestamp: Date.now(), ...clientIdentity() },
    }),

  /**
   * 退出登录
   */
  logout: () =>
    request<any>({
      method: "GET",
      url: "/logout",
      params: { timestamp: Date.now(), ...clientIdentity() },
    }),

  /**
   * 设置当前登录设备在「登录设备管理」里显示的名称（官方 PC 端登录后也会调用）
   */
  uploadDeviceName: (deviceName: string) =>
    request<any>({
      method: "GET",
      hiddenBar: true,
      url: "/deviceinfo/center/upload",
      params: { deviceName, timestamp: Date.now(), ...clientIdentity() },
    }),
};

export default login;

// Legacy exports
export const getQrKey = login.getQrKey;
export const qrCreate = login.createQr;
export const checkQr = login.checkQr;
export const toLogin = login.byPhone;
export const sentCaptcha = login.sendCaptcha;
export const verifyCaptcha = login.verifyCaptcha;
export const getLoginState = login.getStatus;
export const uploadDeviceName = login.uploadDeviceName;
export const refreshLogin = login.refresh;
export const userLogOut = login.logout;
