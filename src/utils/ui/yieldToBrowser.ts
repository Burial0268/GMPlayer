/**
 * 让出主线程一帧。
 *
 * rAF 里再套一个 `setTimeout(0)`：rAF 的回调在绘制**前**跑，挂在它后面的宏任务才
 * 落在这一帧提交之后，于是后面的活不会和刚提交的内容挤在同一个长任务里。
 *
 * 兜底的定时器是必须的：页面不可见时（最小化、切到托盘）rAF 根本不回调，等它的
 * 活会就此停住。
 */
export const yieldToBrowser = (): Promise<void> =>
  new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    requestAnimationFrame(() => setTimeout(finish, 0));
    setTimeout(finish, 32);
  });

/** Once the frame being built is on screen. The timer is for a hidden window, which gets no frames. */
export const frameShown = () =>
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    setTimeout(resolve, 400);
  });
