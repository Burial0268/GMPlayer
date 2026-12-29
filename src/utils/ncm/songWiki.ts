export interface SongFact {
  type: string;
  label: string;
  values: string[];
}

export interface SongWiki {
  facts: SongFact[];
  songIds: number[];
  playlists: { id: number; cover: string; name: string; playCount: number }[];
}

const FACTS = ["songTag", "language", "bpm", "songAward", "entertainment"];

/** A genre comes with its parent, "摇滚-前卫摇滚"; an award with "获" or "提名", and for what. */
const factValues = (creative: any): string[] => [
  ...(creative.resources ?? []).map(({ uiElement }: any) =>
    [
      uiElement?.mainTitle?.title?.replace(/^\p{Script=Han}+-/u, ""),
      (uiElement?.subTitles ?? []).map((sub: any) => sub.title).join(" "),
    ]
      .filter(Boolean)
      .join(" · "),
  ),
  ...(creative.uiElement?.textLinks ?? []).map((link: any) => link.text),
];

/** What `/song/wiki/summary` says of a song, out of the blocks the official app lays out. */
export const parseSongWiki = (response: any): SongWiki => {
  const creatives = (code: string): any[] =>
    response?.data?.blocks?.find((block: any) => block.code === `SONG_PLAY_ABOUT_${code}`)
      ?.creatives ?? [];
  const resources = (code: string): any[] =>
    creatives(code).flatMap((creative) => creative.resources ?? []);
  const basic = creatives("SONG_BASIC");

  return {
    facts: FACTS.flatMap((type) => {
      const creative = basic.find((item) => item.creativeType === type);
      const values = creative ? factValues(creative).filter(Boolean) : [];
      // Their label, not ours: an award is "获奖成就" if the song has it, "专辑荣誉" if the album.
      return values.length ? [{ type, label: creative.uiElement.mainTitle.title, values }] : [];
    }),
    songIds: resources("SIMILAR_SONG").map((item) => Number(item.resourceId)),
    playlists: resources("RELATED_PLAYLIST").map((item) => ({
      id: Number(item.resourceId),
      cover: item.uiElement?.images?.[0]?.imageUrl,
      name: item.uiElement?.mainTitle?.title,
      playCount: item.resourceExt?.playCount ?? 0,
    })),
  };
};
