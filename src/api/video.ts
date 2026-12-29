/**
 * Video API - 视频相关接口
 */

import request from "@/utils/ncm/request";

export const video = {
  /**
   * 获取MV详情
   */
  getDetail: (mvid: number) =>
    request<any>({
      method: "GET",
      url: "/mv/detail",
      params: { mvid },
    }),

  /**
   * 获取MV播放地址
   */
  getUrl: (id: number, r: string | null = null) =>
    request<any>({
      method: "GET",
      hiddenBar: true,
      url: "/mv/url",
      params: { id, r },
    }),
};

export default video;

// Legacy exports
export const getVideoDetail = video.getDetail;
export const getVideoUrl = video.getUrl;
