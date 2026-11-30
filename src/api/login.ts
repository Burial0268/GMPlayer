/**
 * Login API - 登录相关接口
 */

import request, { getNcmTransport } from "@/utils/ncm/request";
import { neteaseRemoteIdentity, type NeteaseLoginMethod } from "@/utils/ncm/neteaseClient";

// On the deployed API a login names its client itself, one per method from the first request to
// the last; left to the server, SMS went as a Mac browser with a Windows cookie and QR as an iPhone.
// The embedded layer names it there (IDENTITY in build-ncm-protocol.mjs).
const loginAs = (method: NeteaseLoginMethod) =>
  getNcmTransport() === "remote" ? neteaseRemoteIdentity(method, "") : {};

export const login = {
  /**
   * 生成二维码 key
   */
  getQrKey: () =>
    request<any>({
      method: "GET",
      hiddenBar: true,
      url: "/login/qr/key",
      params: { ...loginAs("qr"), timestamp: Date.now() },
    }),

  /**
   * 生成二维码
   */
  createQr: (key: string, qrimg = true) =>
    request<any>({
      method: "GET",
      hiddenBar: true,
      url: "/login/qr/create",
      params: { key, qrimg, timestamp: Date.now() },
    }),

  /**
   * 检查二维码状态
   */
  checkQr: (key: string) =>
    request<any>({
      method: "GET",
      hiddenBar: true,
      url: "/login/qr/check",
      params: { ...loginAs("qr"), key, timestamp: Date.now() },
    }),

  /**
   * 手机号登录
   * @param extra.sca 易盾滑块的 validate（8821/8810 之后重试时带上）
   * @param extra.tu 8830 下发的 MUSIC_TU，二次短信验证时带上（仅内嵌链路认得）
   * @param extra.antiCheatToken 易盾 Watchman 反作弊 token（PC 客户端登录带上）
   */
  byPhone: (
    phone: string,
    captcha: string,
    extra: { sca?: string; tu?: string; antiCheatToken?: string } = {},
  ) =>
    request<any>({
      method: "GET",
      hiddenBar: true,
      url: "/login/cellphone",
      params: { ...loginAs("sms"), phone, captcha, ...extra, timestamp: Date.now() },
    }),

  /**
   * 发送验证码
   */
  sendCaptcha: (phone: string) =>
    request<any>({
      method: "GET",
      url: "/captcha/sent",
      params: { ...loginAs("sms"), phone, timestamp: Date.now() },
    }),

  /**
   * 发送验证码（v1，eapi）。8830 之后的二次短信验证用它，与上游 #294 一致
   */
  sendCaptchaV1: (phone: string) =>
    request<any>({
      method: "GET",
      url: "/captcha/sent/v1",
      params: { phone, timestamp: Date.now() },
    }),

  /**
   * 验证验证码
   */
  verifyCaptcha: (phone: string, captcha: string) =>
    request<any>({
      method: "GET",
      hiddenBar: true,
      url: "/captcha/verify",
      params: { ...loginAs("sms"), phone, captcha, timestamp: Date.now() },
    }),

  /**
   * 获取登录状态
   */
  getStatus: () =>
    request<any>({
      method: "GET",
      hiddenBar: true,
      url: "/login/status",
      params: { timestamp: Date.now() },
    }),

  /**
   * 刷新登录
   */
  refresh: () =>
    request<any>({
      method: "GET",
      hiddenBar: true,
      url: "/login/refresh",
      params: { timestamp: Date.now() },
    }),

  /**
   * 退出登录
   */
  logout: () =>
    request<any>({
      method: "GET",
      url: "/logout",
      params: { timestamp: Date.now() },
    }),

  /**
   * 设置当前登录设备在「登录设备管理」里显示的名称（官方 PC 端登录后也会调用）
   */
  uploadDeviceName: (deviceName: string) =>
    request<any>({
      method: "GET",
      hiddenBar: true,
      url: "/deviceinfo/center/upload",
      params: { deviceName, timestamp: Date.now() },
    }),
};

export default login;

// Legacy exports
export const getQrKey = login.getQrKey;
export const qrCreate = login.createQr;
export const checkQr = login.checkQr;
export const toLogin = login.byPhone;
export const sentCaptcha = login.sendCaptcha;
export const sentCaptchaV1 = login.sendCaptchaV1;
export const verifyCaptcha = login.verifyCaptcha;
export const getLoginState = login.getStatus;
export const uploadDeviceName = login.uploadDeviceName;
export const refreshLogin = login.refresh;
export const userLogOut = login.logout;
