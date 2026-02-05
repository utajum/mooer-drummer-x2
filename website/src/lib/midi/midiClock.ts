// MOOER DRUMMER X2 - MIDI Clock Sync
// Uses Bresenham's line algorithm for drift-free MIDI clock timing

import { midiStore, getMidiState } from "../../stores/midiStore";
import { getDeviceState } from "../../stores/deviceStore";
import { PPQ, MIDI_SONG_POSITION } from "../protocol/constants";
import {
  sendMIDIClock,
  sendMIDIMessage,
  sendMIDIStart,
  sendMIDIStop,
  selectMIDIOutput,
} from "./midiConnection";
import { addOutput } from "../ui/log";
import { updateMIDIStatusUI, updateMIDIBpmDisplay } from "../ui/statusDisplay";

// Clock timing state
let clockTimer: number | null = null;
let clockBpm = 0;
let clockStartTime = 0;
let totalTicksSent = 0;

/**
 * Calculate expected tick count at a given elapsed time
 */
function expectedTicks(bpm: number, elapsedMs: number): number {
  // ticks = elapsed * (bpm * ppq) / 60000
  return Math.floor((elapsedMs * bpm * PPQ) / 60000);
}

/**
 * Clock tick function - uses time-based Bresenham approach
 * Calculates how many ticks SHOULD have been sent by now,
 * and sends any that are missing
 */
function clockTick(): void {
  const state = getMidiState();

  if (!state.clockRunning || !state.selectedOutput) {
    return;
  }

  const now = performance.now();
  const elapsed = now - clockStartTime;

  // Calculate how many ticks should have been sent by now
  const shouldHaveSent = expectedTicks(clockBpm, elapsed);

  // Send any missing ticks (Bresenham catch-up)
  while (totalTicksSent < shouldHaveSent) {
    sendMIDIClock();
    totalTicksSent++;
  }
}

/**
 * Start the MIDI clock at given BPM
 * Uses time-based Bresenham algorithm for drift-free timing
 */
export function startMIDIClock(bpm: number): void {
  const state = getMidiState();

  if (!state.selectedOutput) {
    addOutput("Cannot start clock: No MIDI output selected", "MIDI_ERROR");
    return;
  }

  // Stop any existing clock
  if (clockTimer) {
    clearInterval(clockTimer);
    clockTimer = null;
  }

  clockBpm = bpm;
  midiStore.getState().setCurrentMidiBpm(bpm);
  midiStore.getState().setClockRunning(true);
  midiStore.getState().setSyncing(true);

  // Initialize timing
  clockStartTime = performance.now();
  totalTicksSent = 0;

  // Use 2ms interval to ensure we catch up frequently
  // At 260 BPM max, we need ~104 ticks/sec (~9.6ms per tick)
  const timerInterval = 2;

  // Start the timer
  clockTimer = globalThis.setInterval(
    clockTick,
    timerInterval
  ) as unknown as number;

  // Send first tick immediately
  clockTick();

  updateMIDIStatusUI();
  updateMIDIBpmDisplay();

  const ticksPerSec = (bpm * PPQ) / 60;
  addOutput(
    `MIDI Clock started at ${bpm} BPM (${ticksPerSec.toFixed(1)} ticks/sec)`,
    "MIDI_INFO"
  );
}

/**
 * Stop the MIDI clock
 */
export function stopMIDIClock(): void {
  if (clockTimer) {
    clearInterval(clockTimer);
    clockTimer = null;
  }

  clockBpm = 0;
  totalTicksSent = 0;
  midiStore.getState().setClockRunning(false);
  midiStore.getState().setSyncing(false);

  updateMIDIStatusUI();

  addOutput("MIDI Clock stopped", "MIDI_INFO");
}

/**
 * Update MIDI clock tempo
 */
export function updateMIDIClockTempo(bpm: number): void {
  const state = getMidiState();

  if (!state.clockRunning) {
    return;
  }

  // Update BPM and reset timing for smooth transition
  clockBpm = bpm;
  midiStore.getState().setCurrentMidiBpm(bpm);

  // Reset timing but preserve tick count continuity
  clockStartTime = performance.now();
  totalTicksSent = 0;

  updateMIDIBpmDisplay();

  addOutput(`MIDI Clock tempo updated to ${bpm} BPM`, "MIDI_INFO");
}

/**
 * Send MIDI Song Position Pointer (0xF2)
 * Used to sync external gear to a specific position
 */
export function sendMIDISongPosition(position: number): void {
  const state = getMidiState();

  if (!state.selectedOutput) {
    return;
  }

  // SPP is 14-bit value split into 2 x 7-bit bytes (LSB first, then MSB)
  const lsb = position & 0x7f;
  const msb = (position >> 7) & 0x7f;
  sendMIDIMessage([MIDI_SONG_POSITION, lsb, msb]);
  addOutput(`Sent MIDI SPP (position: ${position})`, "MIDI_OUT");
}

/**
 * Sync handler: Called when DRUMMER X2 state changes
 * This is the main sync function that bridges drummer state to MIDI output
 */
export function syncDrummerToMIDI(): void {
  const midiState = getMidiState();
  const deviceState = getDeviceState();

  // Only sync if MIDI output is selected
  if (!midiState.selectedOutput) {
    return;
  }

  const drummerRunning = deviceState.currentState === "RUNNING";
  const drummerBpm = deviceState.currentBpm;

  // Handle start/stop
  if (drummerRunning && !midiState.clockRunning) {
    // Drummer started - send SPP(0) first to reset position, then MIDI Start
    addOutput("Drummer started - sending SPP(0) + MIDI Start", "MIDI_INFO");
    sendMIDISongPosition(0);
    sendMIDIStart();
    if (drummerBpm) {
      startMIDIClock(drummerBpm);
    } else {
      addOutput("Warning: No BPM available, clock not started", "MIDI_WARN");
    }
  } else if (!drummerRunning && midiState.clockRunning) {
    // Drummer stopped - send MIDI Stop and stop clock
    addOutput("Drummer stopped - sending MIDI Stop", "MIDI_INFO");
    sendMIDIStop();
    stopMIDIClock();
  }

  // Handle BPM change while running
  if (
    drummerRunning &&
    midiState.clockRunning &&
    drummerBpm &&
    drummerBpm !== midiState.currentMidiBpm
  ) {
    updateMIDIClockTempo(drummerBpm);
  }
}

/**
 * Called when DRUMMER X2 state changes (start/stop)
 */
export function onDrummerStateChange(newState: "RUNNING" | "STOPPED"): void {
  syncDrummerToMIDI();
}

/**
 * Called when DRUMMER X2 BPM changes
 */
export function onDrummerBpmChange(newBpm: number): void {
  syncDrummerToMIDI();
}

/**
 * Handle MIDI output device selection change
 */
export function onMIDIOutputChange(event: Event): void {
  const target = event.target as HTMLSelectElement;
  const deviceId = target.value;
  const midiState = getMidiState();
  const deviceState = getDeviceState();

  // Stop clock if running before switching
  if (midiState.clockRunning) {
    sendMIDIStop();
    stopMIDIClock();
  }

  if (deviceId) {
    selectMIDIOutput(deviceId);
  } else {
    // Clear selection
    midiStore.getState().setSelectedOutput(null, null, null);
    localStorage.removeItem("midiOutputDeviceId");
    localStorage.removeItem("midiOutputDeviceName");
    updateMIDIStatusUI();
  }

  // Update button state
  const connectBtn = document.getElementById("midiConnectBtn");

  if (deviceId && getMidiState().isConnected) {
    // Device selected and connected
    if (connectBtn) {
      connectBtn.textContent = "Disconnect";
      connectBtn.className = "btn-danger";
    }

    // If drummer is already running, start syncing
    if (deviceState.currentState === "RUNNING" && deviceState.currentBpm) {
      addOutput(
        `Drummer already running at ${deviceState.currentBpm} BPM - starting sync`,
        "MIDI_INFO"
      );
      sendMIDISongPosition(0);
      sendMIDIStart();
      startMIDIClock(deviceState.currentBpm);
    }
  } else if (connectBtn) {
    // No device selected
    connectBtn.textContent = "Connect";
    connectBtn.className = "btn-primary";
  }
}

/**
 * Disconnect MIDI output device
 */
export function disconnectMIDIOutput(): void {
  const state = getMidiState();

  // Stop clock if running
  if (state.clockRunning) {
    sendMIDIStop();
    stopMIDIClock();
  }

  // Clear selected output and localStorage
  midiStore.getState().setSelectedOutput(null, null, null);
  localStorage.removeItem("midiOutputDeviceId");
  localStorage.removeItem("midiOutputDeviceName");

  // Reset dropdown
  const select = document.getElementById(
    "midiOutputSelect"
  ) as HTMLSelectElement | null;
  if (select) {
    select.value = "";
  }

  // Update button state
  const connectBtn = document.getElementById("midiConnectBtn");
  if (connectBtn) {
    connectBtn.textContent = "Connect";
    connectBtn.className = "btn-primary";
  }

  // Update UI
  updateMIDIStatusUI();

  addOutput("MIDI output disconnected", "MIDI_INFO");
}

/**
 * Toggle MIDI connect/disconnect
 */
export function toggleMIDIConnect(): void {
  const select = document.getElementById(
    "midiOutputSelect"
  ) as HTMLSelectElement | null;
  const connectBtn = document.getElementById("midiConnectBtn");
  const state = getMidiState();
  const deviceState = getDeviceState();

  if (!select) return;

  // If currently connected, disconnect
  if (state.isConnected && state.selectedOutputId) {
    disconnectMIDIOutput();
    return;
  }

  // Get selected device
  const selectedId = select.value;
  if (!selectedId) {
    addOutput("Please select a MIDI device first", "MIDI_WARN");
    return;
  }

  // Connect to selected device
  selectMIDIOutput(selectedId);

  // Update button state
  if (connectBtn) {
    connectBtn.textContent = "Disconnect";
    connectBtn.className = "btn-danger";
  }

  // If drummer is already running, start syncing
  if (deviceState.currentState === "RUNNING" && deviceState.currentBpm) {
    addOutput(
      `Drummer already running at ${deviceState.currentBpm} BPM - starting sync`,
      "MIDI_INFO"
    );
    sendMIDISongPosition(0);
    sendMIDIStart();
    startMIDIClock(deviceState.currentBpm);
  }
}
