import { onBeforeUnmount } from "vue";
import { createPoses } from "@/utils/ui/poses";
import { createVerticalDrag, scrollTopWithin } from "@/utils/ui/verticalDrag";
import { yieldToBrowser } from "@/utils/ui/yieldToBrowser";
import { BACK_PREVIEW_DEPTH, type BackPreview } from "./useBackPreview";

/** Let go slowly, a sheet closes from below this much of its way. */
const DISMISS_PROGRESS = 0.65;
/** Ways per second: a faster release goes on the way it was going. */
const FLING_VELOCITY = 0.6;

type Box = () => HTMLElement | null | undefined;

/**
 * How a bottom sheet comes, goes and follows a finger, shared by `GlassSheet` and the queue's sheet.
 * It is pulled down by its grip, or from anywhere once the list in it is at its top. Whether it is
 * there at all stays with its component.
 */
export function useSheetMotion(options: {
  panel: Box;
  scrim: Box;
  /** The list in it: a pull down is the sheet's only while this is at its top. */
  scroller: string;
  /** Pulled far enough, tapped on its grip: answer with `close`, or with `open` to stay. */
  dismiss: () => void;
  /** Wide layouts: a panel in the middle, which grows a little instead of sliding. */
  centred?: () => boolean;
}) {
  const { panel, scrim } = options;
  const motion = createPoses({ open: 0 });
  onBeforeUnmount(motion.end);
  motion.track(
    () => [panel()],
    ({ open }) =>
      options.centred?.()
        ? { opacity: Math.min(1, open), transform: `scale(${0.96 + 0.04 * open})` }
        : { transform: `translate3d(0, ${(1 - Math.min(1, open)) * 100}%, 0)` },
  );
  motion.track(
    () => [scrim()],
    ({ open }) => ({ opacity: Math.min(1, open) }),
  );

  let swallowClick = false;
  const settleOpen = (done?: () => void) => motion.settle({ open: 1 }, done);
  const drag = createVerticalDrag(
    ({ down, target, scrollTop }) => {
      const grip = Boolean(target?.closest(".sheet-grip"));
      if (options.centred?.() || !down || !(grip || scrollTop <= 4)) return;
      swallowClick = grip;
      const height = panel()?.clientHeight || window.innerHeight;
      motion.hold("open");
      const from = motion.get("open");
      return {
        move: (distance) =>
          motion.set("open", Math.min(1, Math.max(0, from - Math.max(0, distance) / height))),
        end: () => {
          const speed = motion.velocity("open");
          const closes =
            Math.abs(speed) > FLING_VELOCITY ? speed < 0 : motion.get("open") < DISMISS_PROGRESS;
          if (closes) options.dismiss();
          else settleOpen();
        },
        cancel: settleOpen,
      };
    },
    { scrollTopAt: (target) => scrollTopWithin(target, options.scroller) },
  );
  const listen = drag.listen("sheet", { holdScroll: true });

  let turn = 0;
  return {
    listeners: {
      ...listen,
      onTouchstartPassive: (event: TouchEvent) => {
        swallowClick = false;
        listen.onTouchstartPassive(event);
      },
    },
    /** A drag by the grip may still end in a click on it. */
    onGripClick: () => {
      if (!swallowClick) options.dismiss();
      swallowClick = false;
    },
    drag,
    /** Up from where it is; `fresh` from its first frame in the document. */
    open: async (fresh: boolean, done?: () => void) => {
      const own = ++turn;
      if (fresh) {
        motion.jump({ open: 0 });
        // Its first frame, drawn out of sight, is the slow one.
        await yieldToBrowser();
      }
      if (own === turn) settleOpen(done);
    },
    close: (done: () => void) => {
      turn++;
      drag.forget();
      motion.settle({ open: 0 }, done);
    },
    /** There or gone, without a way. */
    rest: (open: boolean) => {
      turn++;
      drag.forget();
      motion.jump({ open: open ? 1 : 0 });
    },
    /** The system's back gesture has it. */
    preview: (shown: () => boolean): BackPreview => {
      turn++;
      motion.hold("open");
      return {
        move: (value) => shown() && motion.set("open", 1 - value * BACK_PREVIEW_DEPTH),
        cancel: () => shown() && settleOpen(),
      };
    },
  };
}
