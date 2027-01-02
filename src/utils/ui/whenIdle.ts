/** Once the app is up and has a moment. WebKit has no `requestIdleCallback`. */
export const whenIdle = (run: () => void): void => {
  if (typeof requestIdleCallback === "function") requestIdleCallback(run, { timeout: 3000 });
  else setTimeout(run, 1000);
};
