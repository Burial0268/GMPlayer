/**
 * Login API - 登录相关接口
 */

import request from "@/utils/ncm/request";

export const login = {
  /**
   * 生成二维码 key
   */
  getQrKey: () =>
    request<any>({
      method: "GET",
      hiddenBar: true,
      url: "/login/qr/key",
      params: { timestamp: Date.now() },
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
      params: { key, timestamp: Date.now() },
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
      method: "POST",
      hiddenBar: true,
      url: "/login/cellphone",
      params: { timestamp: Date.now() },
      data: { phone, captcha, ...extra },
    }),

  /**
   * 发送验证码
   */
  sendCaptcha: (phone: string) =>
    request<any>({
      method: "POST",
      url: "/captcha/sent",
      params: { timestamp: Date.now() },
      data: { phone },
    }),

  /**
   * 发送验证码（v1，eapi）。8830 之后的二次短信验证用它，与上游 #294 一致
   */
  sendCaptchaV1: (phone: string) =>
    request<any>({
      method: "POST",
      url: "/captcha/sent/v1",
      params: { timestamp: Date.now() },
      data: { phone },
    }),

  /**
   * 验证验证码
   */
  verifyCaptcha: (phone: string, captcha: string) =>
    request<any>({
      method: "POST",
      hiddenBar: true,
      url: "/captcha/verify",
      params: { timestamp: Date.now() },
      data: { phone, captcha },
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
   * 退出登录。cookie 由调用方给：请求真正发出时，store 里的已经清掉了。
   */
  logout: (cookie: string) =>
    request<any>({
      method: "GET",
      url: "/logout",
      params: { timestamp: Date.now() },
      data: { cookie },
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
