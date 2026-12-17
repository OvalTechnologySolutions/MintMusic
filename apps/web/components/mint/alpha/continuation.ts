// Only called with an authorized full stream. Keep the preview audible during
// metadata loading and range requests, then recheck its moving playhead.
export function prepareContinuation(preview: HTMLAudioElement, full: HTMLAudioElement, url: string,
  offsetMs: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    const timeout = window.setTimeout(fail, 30000);
    function cleanup() {
      window.clearTimeout(timeout);
      listeners.abort();
    }
    function fail() {
      cleanup();
      reject(new Error('Full song could not load. Tap play to retry.'));
    }
    function align() {
      if (!full.readyState || full.seeking) return;
      const position = offsetMs / 1000 + preview.currentTime;
      // If the artist chose the outro and it already finished, play from the top.
      const target = position >= full.duration ? 0 : position;
      if (Math.abs(full.currentTime - target) > 0.04) {
        full.currentTime = target;
        return;
      }
      if (full.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) return;
      cleanup();
      resolve();
    }
    signal.addEventListener('abort', fail, options);
    full.addEventListener('error', fail, options);
    full.addEventListener('loadedmetadata', align, options);
    full.addEventListener('seeked', align, options);
    full.addEventListener('canplay', align, options);
    full.src = url;
  });
}

export function listenedMs(audio: HTMLAudioElement) {
  // Count actual playback ranges. A seek into an artist-selected region
  // must not count the intro or the preview towards the full session.
  const ranges = audio.played;
  let seconds = 0;
  for (let i = 0; i < ranges.length; i++) seconds += ranges.end(i) - ranges.start(i);
  return Math.floor(seconds * 1000);
}
