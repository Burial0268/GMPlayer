import { asRawEntry } from "@/utils/rawEntry";

export const rowId = (row: unknown): number => Number((row as { id?: unknown } | null)?.id);

/** 重排 num。整体换条目对象——条目是 markRaw 的，就地改字段不会重渲染。 */
export const renumber = <T extends object>(rows: T[]): T[] =>
  rows.map((row, index) => asRawEntry({ ...row, num: index + 1 }));

/**
 * 歌单的有序 id 全集。Rust 侧的投影已经把它压成 `number[]`，remote 传输和 Web 拿回来的仍是
 * `[{ id, v, t, … }]`，两种都要认。
 */
export const trackIdsOf = (playlist: any): number[] =>
  Array.isArray(playlist?.trackIds)
    ? playlist.trackIds.map((entry: any) => Number(entry?.id ?? entry)).filter(Boolean)
    : [];

/** 本地已经改了、服务端还没认账的增删。网易写后读不一致，对账时要一直盖在它的答案之上。 */
export const createPendingDelta = () => {
  const removed = new Set<number>();
  const added = new Set<number>();

  return {
    clear() {
      removed.clear();
      added.clear();
    },
    note(addedIds: number[], removedIds: number[]) {
      for (const id of removedIds) {
        removed.add(id);
        added.delete(id);
      }
      for (const id of addedIds) {
        added.add(id);
        removed.delete(id);
      }
    },
    /** 划掉服务端已经认账的。返回是否全部对上了。 */
    settle(serverIds: number[]): boolean {
      const known = new Set(serverIds);
      for (const id of removed) if (!known.has(id)) removed.delete(id);
      for (const id of added) if (known.has(id)) added.delete(id);
      return !removed.size && !added.size;
    },
    /** 盖到 `rows` 上。新增插到头部：网易就是这么放的。 */
    apply<T>(rows: T[], addedRows: T[]): T[] {
      const kept = rows.filter((row) => !removed.has(rowId(row)));
      const present = new Set(kept.map(rowId));
      return [...addedRows.filter((row) => !present.has(rowId(row))), ...kept];
    },
  };
};
