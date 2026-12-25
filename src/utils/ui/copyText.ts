import { tGlobal } from "@/locale";

/** Copies `text` and tells the user how it went. */
export const copyText = async (text: string | number): Promise<void> => {
  if (!navigator.clipboard) {
    $message.error(tGlobal("general.message.notSupported"));
    return;
  }
  try {
    await navigator.clipboard.writeText(String(text));
    $message.success(tGlobal("general.message.copySuccess"));
  } catch (err) {
    console.error(tGlobal("general.message.copyFailure"), err);
    $message.error(tGlobal("general.message.copyFailure"));
  }
};

/** Copies the link of a page on music.163.com. */
export const copyNeteaseLink = (
  page: "song" | "playlist" | "album" | "artist",
  id: string | number,
) => copyText(`https://music.163.com/#/${page}?id=${id}`);
