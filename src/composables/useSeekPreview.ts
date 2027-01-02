import { ref } from "vue";

/**
 * The time in seconds the player's progress bar is held at, null while it is not. The bar and what
 * previews it sit in different branches of the player. Not the play time: the song plays on where
 * it is until the bar is let go, so it stays out of the store.
 */
export const seekPreview = ref<number | null>(null);
