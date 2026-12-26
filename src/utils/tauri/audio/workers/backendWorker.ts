import type { BackendRequest } from "./protocol";
import { serve } from "./serve";

serve<BackendRequest>((backend, request) => {
  switch (request.type) {
    case "init":
      return undefined;
    case "sendMessage":
      return backend.sendMessageJson(JSON.stringify(request.envelope));
    case "applyLoadedTrack":
      return backend.applyLoadedTrack(
        request.duration,
        request.sampleRate,
        request.channels,
        request.bitrate,
      );
    case "applyPlaybackState":
      return backend.applyPlaybackState(request.isPlaying);
    case "applyPlayPosition":
      return backend.applyPlayPosition(request.position);
    case "applyPlaybackFinished":
      return backend.applyPlaybackFinished();
    case "applyVolume":
      return backend.applyVolume(request.volume);
    case "applyLoadError":
      return backend.applyLoadError(request.error);
    case "applyPlayError":
      return backend.applyPlayError(request.error);
  }
});
