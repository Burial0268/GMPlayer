let visible = true;

/** Whether anyone can see the page. Set by `visibility.ts`; the loops here read it. */
export const isPageVisible = (): boolean => visible;

export const markPageVisible = (value: boolean): void => {
  visible = value;
};
