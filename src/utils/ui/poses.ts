import { spring } from "motion-v";
import { layerMotion } from "@/utils/navigation/motion";
import { prefersReducedMotion } from "./reducedMotion";

/**
 * What a moving surface may change. The first three run on the compositor; the next two repaint, so
 * they are for one small box each; a size is only for boxes that keep it while they move. One that is
 * left out is the stylesheet's, which has to be the `NEUTRAL` here where the rest of the way has it.
 */
export interface Pose {
  transform?: string;
  translate?: string;
  opacity?: number;
  borderRadius?: string;
  color?: string;
  width?: string;
  height?: string;
}
type Property = keyof Pose;
/** What the compositor can animate without the page. */
const COMPOSITED: readonly Property[] = ["transform", "translate", "opacity"];
const NEUTRAL: Pose = { transform: "none", translate: "none", opacity: 1, borderRadius: "0px" };

/** An axis' place, and the spring that has been moving it for `age` ms. */
interface Axis {
  value: number;
  velocity: number;
  spring?: { next: (ms: number) => { value: number; done: boolean }; to: number; age: number };
  /** Where the finger has had it lately. */
  trail: { at: number; value: number }[];
  /** Told when it has arrived. */
  done?: () => void;
}
interface Track {
  elements: () => Iterable<HTMLElement | null | undefined>;
  pose: (state: never) => Pose;
  /** What it has written to, and what: the same value is not written twice. */
  written: Map<HTMLElement, Pose>;
}

/** One keyframe a frame at 60 Hz: between two the compositor draws a straight line. */
const STEP = 1000 / 60;
/** A spring still going after this is over. */
const LONGEST = 1500;
/** What the finger did before this does not count for how fast it lets go: held still, it is 0. */
const TRAIL = 90;

/**
 * Moves elements by the place of one or more axes (a sheet's 0 closed, 1 open). Under a finger
 * (`set`) every element's pose is written once a frame. Let go (`settle`), the rest of the way is
 * worked out at once and handed to the compositor, so whatever the page then does, a store that
 * flips or a list that mounts, cannot make it stutter. Poses are functions of the axes and of
 * nothing else that moves; at rest an empty one leaves the element to its stylesheet.
 */
export function createPoses<Name extends string>(initial: Record<Name, number>) {
  type State = Readonly<Record<Name, number>>;
  const names = Object.keys(initial) as Name[];
  const axes = Object.fromEntries(
    names.map((name) => [name, { value: initial[name], velocity: 0, trail: [] } satisfies Axis]),
  ) as unknown as Record<Name, Axis>;
  const tracks = new Set<Track>();
  const held = new Set<Name>();

  /** What the compositor is playing. */
  let run: { animations: Animation[]; since: number; ends: number } | undefined;
  let frame = 0;
  let ticked = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const place = (axis: Axis, ahead = 0) =>
    axis.spring ? axis.spring.next(axis.spring.age + ahead) : { value: axis.value, done: true };
  const stateIn = (ahead: number) =>
    Object.fromEntries(names.map((name) => [name, place(axes[name], ahead).value])) as State;
  const moving = () => names.some((name) => axes[name].spring);

  const apply = (element: HTMLElement, before: Pose, pose: Pose) => {
    for (const name of new Set([...Object.keys(before), ...Object.keys(pose)]) as Set<Property>) {
      if (before[name] !== pose[name]) element.style[name] = String(pose[name] ?? "");
    }
  };
  const write = (track: Track, state: State) => {
    const pose = track.pose(state as never);
    const { written } = track;
    track.written = new Map();
    for (const element of track.elements()) {
      if (!element) continue;
      apply(element, written.get(element) ?? {}, pose);
      written.delete(element);
      track.written.set(element, pose);
    }
    // No longer one of them: a row that has scrolled out of the ones that move.
    written.forEach((before, element) => apply(element, before, {}));
  };
  const render = () => {
    const state = stateIn(0);
    tracks.forEach((track) => write(track, state));
  };

  /** The springs go on from where they have got to, `ms` further. */
  const advance = (ms: number) => {
    for (const name of names) {
      const axis = axes[name];
      if (!axis.spring) continue;
      const { value, done } = place(axis, ms);
      axis.velocity = done ? 0 : (place(axis, ms + 1).value - value) * 1000;
      axis.spring.age += ms;
      axis.value = value;
      if (done) axis.spring = undefined;
    }
  };

  /** Takes the elements back from the compositor, where they are. */
  const halt = () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    frame = 0;
    if (!run) return;
    const { animations, since, ends } = run;
    run = undefined;
    // Its own clock: it starts with the frame that first shows it, however late that is.
    const time = animations.length
      ? Number(animations[0].currentTime ?? 0)
      : performance.now() - since;
    advance(Math.min(time, ends));
    render();
    animations.forEach((animation) => animation.cancel());
  };

  const announce = () => {
    for (const name of names) {
      const { spring: under, done } = axes[name];
      if (under || !done) continue;
      axes[name].done = undefined;
      done();
    }
  };

  const arrive = () => {
    halt();
    for (const name of names) {
      const axis = axes[name];
      if (axis.spring) axis.value = axis.spring.to;
      axis.spring = undefined;
      axis.velocity = 0;
    }
    render();
    announce();
  };

  /** Hands what is left of every spring to the compositor. */
  const play = () => {
    const states = [stateIn(0)];
    let ends = 0;
    while (ends < LONGEST && !names.every((name) => place(axes[name], ends).done)) {
      ends += STEP;
      states.push(stateIn(ends));
    }
    const animations: Animation[] = [];
    for (const track of tracks) {
      const poses = states.map((state) => track.pose(state as never));
      const names = [...new Set(poses.flatMap((pose) => Object.keys(pose)))] as Property[];
      const changing = names.filter((name) => poses.some((pose) => pose[name] !== poses[0][name]));
      write(track, states[0]);
      if (!changing.length) continue;
      // Apart, since one property that repaints keeps its whole animation on the main thread.
      const kinds = [
        changing.filter((name) => COMPOSITED.includes(name)),
        changing.filter((name) => !COMPOSITED.includes(name)),
      ].filter((kind) => kind.length);
      for (const kind of kinds) {
        const keyframes = Object.fromEntries(
          kind.map((name) => [name, poses.map((pose) => pose[name] ?? NEUTRAL[name]!)]),
        ) as PropertyIndexedKeyframes;
        for (const element of track.elements()) {
          if (element?.isConnected)
            animations.push(element.animate(keyframes, { duration: ends, fill: "forwards" }));
        }
      }
    }
    const mine = (run = { animations, since: performance.now(), ends });
    const over = () => run === mine && arrive();
    if (animations.length) void animations[0].finished.then(over, () => {});
    // A window out of sight draws no frame to finish them in.
    timer = setTimeout(over, ends + (animations.length ? 600 : 0));
  };

  /** Beside a finger a spring runs by the page's frames: the two meet in one pose. */
  const tick = (now: number) => {
    frame = 0;
    advance(now - ticked);
    ticked = now;
    render();
    announce();
    next();
  };
  const next = () => {
    if (frame || run) return;
    if (!moving()) return void (held.size || arrive());
    if (!held.size) return play();
    ticked = performance.now();
    frame = requestAnimationFrame(tick);
  };

  /** A finger has it: its spring stops where it is. */
  const hold = (name: Name) => {
    halt();
    Object.assign(axes[name], { spring: undefined, done: undefined, velocity: 0, trail: [] });
    held.add(name);
    next();
  };

  const set = (name: Name, value: number) => {
    const axis = axes[name];
    const now = performance.now();
    axis.value = value;
    axis.trail = [...axis.trail.filter(({ at }) => now - at < TRAIL), { at: now, value }];
    // The browser sends one move a frame, so this is a write a frame.
    if (!frame) render();
  };

  /** How fast it goes, per second. */
  const velocity = (name: Name) => {
    const axis = axes[name];
    if (!held.has(name)) return axis.velocity;
    const recent = axis.trail.filter(({ at }) => performance.now() - at < TRAIL);
    const [first, last] = [recent[0], recent.at(-1)];
    return first && last && last.at > first.at
      ? ((last.value - first.value) / (last.at - first.at)) * 1000
      : 0;
  };

  /**
   * Lets go: each of `targets` springs to its end, at the speed it has. `done` is told once they have
   * arrived, unless something takes them over before.
   */
  const settle = (targets: Partial<Record<Name, number>>, done?: () => void) => {
    const going = Object.keys(targets) as Name[];
    // Said again by the page it is on the way to: it just goes on.
    const underWay = going.every(
      (name) => !held.has(name) && (axes[name].spring?.to ?? axes[name].value) === targets[name],
    );
    if (underWay) {
      axes[going.at(-1)!].done = done ?? axes[going.at(-1)!].done;
      return announce();
    }
    halt();
    for (const name of going) {
      const axis = axes[name];
      const to = targets[name]!;
      axis.done = undefined;
      if (axis.spring?.to === to) continue;
      const speed = velocity(name);
      held.delete(name);
      const there = Math.abs(axis.value - to) < 1e-4 && Math.abs(speed) < 1e-2;
      const { next } = spring({
        ...layerMotion.settle,
        keyframes: [axis.value, to],
        velocity: speed,
      });
      axis.spring = there ? undefined : { next: next as never, to, age: 0 };
      if (there) axis.value = to;
    }
    axes[going.at(-1)!].done = done;
    if (prefersReducedMotion() || document.hidden) arrive();
    else next();
  };

  /** Puts axes there, without a way. */
  const jump = (to: Partial<Record<Name, number>>) => {
    halt();
    for (const name of Object.keys(to) as Name[]) {
      held.delete(name);
      Object.assign(axes[name], {
        value: to[name],
        velocity: 0,
        spring: undefined,
        done: undefined,
      });
    }
    render();
    next();
  };

  return {
    get: (name: Name) => {
      const axis = axes[name];
      if (!run || !axis.spring) return axis.value;
      return place(axis, Number(run.animations[0]?.currentTime ?? performance.now() - run.since))
        .value;
    },
    velocity,
    /** Where it is going, or is. */
    target: (name: Name) => axes[name].spring?.to ?? axes[name].value,
    hold,
    set,
    settle,
    jump,
    /** Again, where a pose depends on something that has just been measured. */
    refresh: () => {
      const playing = run !== undefined;
      halt();
      render();
      if (playing) next();
    },
    track: (elements: Track["elements"], pose: (state: State) => Pose) => {
      const track: Track = { elements, pose, written: new Map() };
      tracks.add(track);
      return () => void tracks.delete(track);
    },
    /** Out of the document: nothing more is written or told. */
    end: () => {
      names.forEach((name) => (axes[name].done = undefined));
      halt();
      tracks.clear();
    },
  };
}

export type Poses<Name extends string> = ReturnType<typeof createPoses<Name>>;
