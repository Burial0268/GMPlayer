/**
 * The touch with this identifier, if the list holds it. A gesture follows the finger that started
 * it; `changedTouches[0]` is whichever finger moved, which with two down may be the other one.
 */
export const touchById = (list: TouchList, id: number): Touch | undefined =>
  Array.from(list).find((touch) => touch.identifier === id);
