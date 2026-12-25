import { computed } from "vue";
import { musicStore } from "@/store";

/**
 * The cover, title and artists travel between the artwork and the comment panel under these. Scoped
 * to the song, so a track change never scales the old artwork or text into the new song's geometry.
 */
export const useSharedLayoutIds = () => {
  const music = musicStore();
  return computed(() => {
    const song = music.getPlaySongData?.id ?? "empty";
    return {
      cover: `desktop-player-cover-${song}`,
      title: `desktop-player-title-${song}`,
      artists: `desktop-player-artists-${song}`,
    };
  });
};

/**
 * How the cover, title and artists travel between the two stages. No rest thresholds of its own:
 * a layout spring runs from 0 to 1000, and 0.001 kept it, and the leaving stage with it, going for
 * two seconds after everything stood still.
 */
export const sharedContentTransition = {
  type: "spring",
  stiffness: 180,
  damping: 42,
  mass: 1.35,
} as const;

/**
 * A stage's pose, as CSS variables: a stage with an opacity or a transform of its own would isolate
 * the plus-lighter of what it holds, so each box in it takes the pose itself. Motion only sets the
 * variables, once; the boxes' CSS transitions do the moving, on the compositor. Written on every
 * frame they restyled the whole stage each time (18 ms with comments up, in WebKit).
 */
export const stagePose = (opacity: number, x: number, y = 0, scale = 1) => ({
  "--stage-opacity": opacity,
  "--stage-x": x,
  "--stage-y": y,
  "--stage-scale": scale,
  "--stage-hold": 0,
});

/** Late enough for the entering stage to be drawn in its first pose, or nothing would transition. */
export const stageTransition = { duration: 0, delay: 0.04 } as const;

/** Leaving also ends `--stage-hold`, which keeps the stage mounted until its boxes have faded. */
export const stageExit = (pose: ReturnType<typeof stagePose>) => ({
  ...pose,
  "--stage-hold": 1,
  transition: { ...stageTransition, "--stage-hold": { duration: 0, delay: 0.6 } },
});
