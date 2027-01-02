const SHARE_PAGE = "https://st.music.163.com/listen-together/share/";

export interface ListenTogetherInvite {
  roomId: string;
  inviterId?: number;
  multi?: true;
}

export const createMultiShareLink = (roomId: string, userId: number): string => {
  const query = new URLSearchParams({
    roomId,
    inviterUid: String(userId),
    isFLT: "false",
    roomType: "MULTI_MATCH_SONG",
  });
  return `https://st.music.163.com/listen-together/multishare/index.html?${query}`;
};

export const createListenTogetherShareLink = (
  roomId: string,
  inviterId: number | null,
  songId: number | string | null | undefined,
): string => {
  const query = new URLSearchParams();
  if (songId !== null && songId !== undefined && String(songId)) {
    query.set("songId", String(songId));
  }
  query.set("roomId", roomId);
  if (inviterId) query.set("inviterId", String(inviterId));
  return `${SHARE_PAGE}?${query}`;
};

export const parseListenTogetherInvite = (input: string): ListenTogetherInvite | null => {
  const normalized = input.trim().replace(/&amp;/g, "&");
  const value = normalized.split(/\s+/).find((token) => /[?&]roomId=/i.test(token)) ?? normalized;
  if (!value) return null;

  const urlLike = /^https?:\/\//i.test(value) || /^st\.music\.163\.com\//i.test(value);
  if (!urlLike) return /[\s?&]|:\/\//.test(value) ? null : { roomId: value };

  try {
    const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    if (url.hostname.toLowerCase() !== "st.music.163.com") return null;
    const path = /^\/listen-together\/(multi)?share(?:\/(?:index\.html)?)?$/i.exec(url.pathname);
    if (!path) return null;
    const roomId = url.searchParams.get("roomId")?.trim();
    if (!roomId) return null;

    if (path[1]) {
      const inviter = Number(url.searchParams.get("inviterUid"));
      if (
        !Number.isSafeInteger(inviter) ||
        inviter <= 0 ||
        url.searchParams.get("isFLT")?.toLowerCase() === "true" ||
        url.searchParams.get("roomType") === "FOLLOW_LISTEN"
      )
        return null;
      return { roomId, inviterId: inviter, multi: true };
    }
    const inviter = Number(url.searchParams.get("inviterId") ?? url.searchParams.get("inviterUid"));
    return {
      roomId,
      inviterId: Number.isSafeInteger(inviter) && inviter > 0 ? inviter : undefined,
    };
  } catch {
    return null;
  }
};
