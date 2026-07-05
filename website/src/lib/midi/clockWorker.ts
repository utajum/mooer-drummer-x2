// MOOER DRUMMER X2 - MIDI Clock Ticker Worker
//
// WHY A WORKER: Browsers throttle main-thread timers to >=1s in hidden tabs,
// which makes outgoing MIDI clock stutter in bursts when the tab is in the
// background. Dedicated workers are exempt from that throttling.
//
// The worker is ONLY a tick source - it posts "tick" messages at a fixed
// rate. The Bresenham catch-up and actual MIDI sends stay on the main thread
// because the Web MIDI API is not available in workers.

const TICK_INTERVAL_MS = 2;

// In a module worker `self` is DedicatedWorkerGlobalScope, but this project's
// tsconfig uses the DOM lib (where `self` is Window) - cast to the small
// surface we actually use.
const workerScope = self as unknown as {
  postMessage: (message: unknown) => void;
  onmessage: ((event: MessageEvent) => void) | null;
};

let intervalId: ReturnType<typeof setInterval> | null = null;

workerScope.onmessage = (event: MessageEvent) => {
  const command = event.data as "start" | "stop";

  if (command === "start") {
    if (intervalId !== null) clearInterval(intervalId);
    intervalId = setInterval(
      () => workerScope.postMessage("tick"),
      TICK_INTERVAL_MS
    );
  } else if (command === "stop" && intervalId !== null) {
    clearInterval(intervalId);
    intervalId = null;
  }
};
