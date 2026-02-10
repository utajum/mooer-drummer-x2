// MOOER DRUMMER X2 - MIDI Input Handling
// Receives MIDI clock from external sources and controls drummer tempo/transport
//
// SYNC STRATEGY: Two-Time-Constant Frequency-Locked Loop (FLL)
//
// This is NOT a PLL - we don't have reliable continuous phase feedback.
// Instead, we use a FLL that:
// 1. Anchors phase at MIDI START (only reliable phase reference)
// 2. Follows tempo changes with fast response (α)
// 3. Corrects long-term drift with slow integrator (β)
//
// State Variables:
//   ω_cmd   = commanded tempo from MIDI (measured from tick intervals)
//   ω_local = local tempo sent to drummer (smoothed)
//   drift   = long-term drift integrator
//
// Algorithm (on each tempo measurement):
//   error = ω_cmd - ω_local
//   ω_local += α * error        // fast follow (intentional changes)
//   drift += β * error          // slow correction (crystal drift)
//   ω_local += drift
//
// This is the same approach used in loop pedals, grooveboxes, and live clocks.
// Reference: FLL/tap-tempo clock discipline

import { midiStore, getMidiState } from "../../stores/midiStore";
import { deviceStore, getDeviceState } from "../../stores/deviceStore";
import {
  PPQ,
  MIDI_CLOCK,
  MIDI_START,
  MIDI_STOP,
  MIDI_CONTINUE,
} from "../protocol/constants";
import { sendBpmChange, sendPlayCommand, sendStopCommand } from "../device/deviceCommunication";
import { addOutput } from "../ui/log";
import { updateMIDIInputStatusUI, updateMIDIInputBpmDisplay, updateSyncStatusDisplay } from "../ui/statusDisplay";

// =============================================================================
// CONSTANTS
// =============================================================================

// EMA alpha for BPM smoothing (0.1 = slower response, more stable)
const BPM_ALPHA = 0.1;

// Minimum ticks before we start calculating BPM (need samples for accuracy)
const MIN_TICKS_FOR_BPM = 24; // 1 full beat at 24 PPQ

// Minimum time between BPM commands to device (ms) - prevent oscillation
const BPM_COMMAND_DEBOUNCE_MS = 200;

// Minimum time between STOP commands (ms) - debounce multiple MIDI STOPs
const STOP_COMMAND_DEBOUNCE_MS = 100;

// =============================================================================
// FLL CONSTANTS (Two-Time-Constant Frequency-Locked Loop)
// =============================================================================
// These control how the local tempo tracks the MIDI tempo.
//
// α (ALPHA_FAST): Fast tempo follow - responds to intentional BPM changes
//   Higher = faster response but more jitter
//   0.1 means ~10 samples to converge (at 24 PPQ, ~0.4 beats)
//
// β (BETA_SLOW): Slow drift correction - removes crystal/scheduler drift
//   Much smaller than α - corrects over minutes, not seconds
//   0.0005 means ~2000 samples for full correction (~83 beats)

const FLL_ALPHA = 0.1;      // Fast tempo follow
const FLL_BETA = 0.0005;    // Slow drift correction (very slow!)

// Deadband for BPM changes - don't send if change is less than this
// Prevents oscillation between integer BPM values
const FLL_BPM_DEADBAND = 0.5;

// =============================================================================
// STATE
// =============================================================================

// Smoothed BPM value from MIDI clock (using EMA)
let smoothedBpm: number | null = null;

// FLL State
let ω_local: number = 0;      // Local tempo in BPS (beats per second)
let driftIntegral: number = 0; // Long-term drift correction

// Last BPM sent to drummer
let lastSentBpm: number | null = null;

// Last time we sent a BPM command (ms)
let lastBpmCommandTime = 0;

// Last time we sent a STOP command (ms)
let lastStopCommandTime = 0;

// Track if we've sent the initial play command for this transport cycle
let playCommandSent = false;

// Track if we need to send play on next clock tick (for resync)
let playOnNextTick = false;

// =============================================================================
// BPM CALCULATION
// =============================================================================

/**
 * Calculate BPM from tick interval using Exponential Moving Average
 */
function calculateBpm(now: number): void {
  const state = getMidiState();
  const lastTickTime = state.lastTickTime;

  if (lastTickTime === null) {
    midiStore.getState().setLastTickTime(now);
    return;
  }

  const tickInterval = now - lastTickTime;
  midiStore.getState().setLastTickTime(now);

  // Sanity check - ignore unreasonable intervals
  // At 280 BPM: interval = 60000 / (280 * 24) = ~8.9ms
  // At 30 BPM: interval = 60000 / (30 * 24) = ~83.3ms
  if (tickInterval < 5 || tickInterval > 150) {
    return;
  }

  // Calculate instantaneous BPM from tick interval
  // BPM = 60000ms / (tickInterval * PPQ)
  const instantBpm = 60000 / (tickInterval * PPQ);

  // Apply EMA smoothing
  if (smoothedBpm === null) {
    smoothedBpm = instantBpm;
  } else {
    smoothedBpm = BPM_ALPHA * instantBpm + (1 - BPM_ALPHA) * smoothedBpm;
  }

  // Update store with smoothed BPM
  midiStore.getState().setInputBpm(Math.round(smoothedBpm * 10) / 10);

  // Run FLL to update local tempo
  updateFLL(now);

  updateMIDIInputBpmDisplay();
}

// =============================================================================
// FREQUENCY-LOCKED LOOP (FLL)
// =============================================================================

/**
 * Initialize FLL state - call on MIDI START
 * This is our only phase anchor point
 */
function initializeFLL(): void {
  if (smoothedBpm !== null) {
    ω_local = smoothedBpm / 60; // Convert BPM to BPS
  } else {
    ω_local = 0;
  }
  driftIntegral = 0;
  lastSentBpm = null;
  
  console.log(`[FLL] Phase anchor: ω_local = ${(ω_local * 60).toFixed(1)} BPM`);
}

/**
 * Reset FLL state - call on disconnect or mode change
 */
function resetFLL(): void {
  ω_local = 0;
  driftIntegral = 0;
  lastSentBpm = null;
  midiStore.getState().setSyncCorrection(0);
}

/**
 * Update FLL - run on each tempo measurement
 * 
 * Two-time-constant algorithm:
 *   error = ω_cmd - ω_local
 *   ω_local += α * error        // fast follow
 *   drift += β * error          // slow correction  
 *   ω_local += drift
 */
function updateFLL(now: number): void {
  const state = getMidiState();
  
  // Skip if not enabled or no valid tempo
  if (state.midiInputMode !== "enabled" || smoothedBpm === null) {
    return;
  }

  // Need minimum ticks for stable BPM
  if (state.midiInputTickCount < MIN_TICKS_FOR_BPM) {
    return;
  }

  // Initialize ω_local if needed (first run after START)
  if (ω_local === 0) {
    ω_local = smoothedBpm / 60;
  }

  // Commanded tempo from MIDI (in BPS)
  const ω_cmd = smoothedBpm / 60;

  // Calculate error
  const error = ω_cmd - ω_local;

  // Fast tempo follow (responds to intentional changes)
  ω_local += FLL_ALPHA * error;

  // Slow drift correction (removes crystal/scheduler drift)
  driftIntegral += FLL_BETA * error;
  ω_local += driftIntegral;

  // Convert to BPM and send if changed
  const targetBpm = ω_local * 60;
  const roundedBpm = Math.round(targetBpm);

  // Calculate correction for display (difference from commanded)
  const correction = roundedBpm - Math.round(smoothedBpm);
  midiStore.getState().setSyncCorrection(correction);

  // Rate limit and deadband check
  if (now - lastBpmCommandTime < BPM_COMMAND_DEBOUNCE_MS) {
    return;
  }

  // Only send if BPM actually changed
  if (roundedBpm !== lastSentBpm) {
    const deviceState = getDeviceState();
    
    // Don't spam if device already at this BPM
    if (roundedBpm !== deviceState.currentBpm) {
      lastSentBpm = roundedBpm;
      lastBpmCommandTime = now;
      
      // Send BPM (bypass MIDI input check, skip state request for speed)
      sendBpmChange(roundedBpm, true, true);
      
      // Log significant corrections
      if (Math.abs(correction) > 0) {
        const sign = correction > 0 ? "+" : "";
        addOutput(`FLL Sync: ${roundedBpm} BPM (${sign}${correction})`, "MIDI_IN");
        console.log(`[FLL] ω_local=${targetBpm.toFixed(2)} drift=${(driftIntegral * 60 * 1000).toFixed(3)}mBPM correction=${sign}${correction}`);
      }
    }
  }

  // Update sync status display
  updateSyncStatusDisplay();
}

// =============================================================================
// MIDI MESSAGE HANDLERS
// =============================================================================

/**
 * Handle MIDI Clock tick (0xF8)
 */
function handleMIDIClock(): void {
  const state = getMidiState();

  if (state.midiInputMode !== "enabled") {
    return;
  }

  const now = performance.now();

  // Update tick count
  midiStore.getState().incrementTickCount();

  // Mark as running if not already
  if (!state.isInputRunning) {
    midiStore.getState().setInputRunning(true);
    updateMIDIInputStatusUI();
    addOutput("MIDI Input: Clock active", "MIDI_IN");
  }

  // Handle deferred play command (after resync)
  if (playOnNextTick) {
    playOnNextTick = false;
    const deviceState = getDeviceState();
    if (deviceState.device?.opened && deviceState.currentState !== "RUNNING") {
      console.log("[MIDI SYNC] Sending deferred PLAY command");
      sendPlayCommand(true);
      playCommandSent = true;
    }
  }

  // Calculate BPM from tick timing (also runs FLL)
  calculateBpm(now);

  // Log every 4 beats
  const midiBeatsTotal = state.midiInputTickCount / PPQ;
  if (state.midiInputTickCount % (PPQ * 4) === 0 && state.midiInputTickCount > 0) {
    const bpmStr = smoothedBpm?.toFixed(1) || "-";
    const localBpmStr = (ω_local * 60).toFixed(1);
    const driftStr = (driftIntegral * 60 * 1000).toFixed(2);
    
    console.log(
      `[MIDI SYNC] Beat ${Math.floor(midiBeatsTotal)} | ` +
      `MIDI: ${bpmStr} BPM | Local: ${localBpmStr} BPM | ` +
      `Drift: ${driftStr} mBPM`
    );
  }
}

/**
 * Handle MIDI Start (0xFA)
 */
function handleMIDIStart(): void {
  const state = getMidiState();

  console.log("[MIDI SYNC] Received MIDI START");
  addOutput("MIDI Input: START", "MIDI_IN");

  // Reset all state for new transport
  midiStore.getState().resetTickCount();
  midiStore.getState().setResyncPending(false);
  smoothedBpm = null;
  lastSentBpm = null;
  playCommandSent = false;
  playOnNextTick = false;

  // Initialize FLL - this is our phase anchor!
  initializeFLL();

  // Clear any pending slot transitions that might be stuck
  deviceStore.getState().setPendingPlayingBankSlot(null, null);

  // Mark as running
  midiStore.getState().setInputRunning(true);
  updateMIDIInputStatusUI();

  // If input mode enabled, start the drummer
  if (state.midiInputMode === "enabled") {
    const deviceState = getDeviceState();

    if (deviceState.device?.opened && !playCommandSent) {
      console.log("[MIDI SYNC] Starting drummer");
      playCommandSent = true;
      sendPlayCommand(true);
    }
  }
}

/**
 * Handle MIDI Stop (0xFC)
 */
function handleMIDIStop(): void {
  const state = getMidiState();
  const now = performance.now();

  console.log("[MIDI SYNC] Received MIDI STOP");

  // Debounce multiple STOP messages
  if (now - lastStopCommandTime < STOP_COMMAND_DEBOUNCE_MS) {
    console.log("[MIDI SYNC] Ignoring duplicate STOP (debounced)");
    return;
  }

  addOutput("MIDI Input: STOP", "MIDI_IN");

  // Update state - keep FLL state for resume
  midiStore.getState().setInputRunning(false);
  midiStore.getState().setResyncPending(false);
  playCommandSent = false;
  playOnNextTick = false;

  // Clear any pending slot transitions
  deviceStore.getState().setPendingPlayingBankSlot(null, null);

  updateMIDIInputStatusUI();
  updateSyncStatusDisplay();

  // If input mode enabled, stop the drummer
  if (state.midiInputMode === "enabled") {
    const deviceState = getDeviceState();

    if (deviceState.device?.opened) {
      console.log("[MIDI SYNC] Stopping drummer");
      lastStopCommandTime = now;
      sendStopCommand(true);
    }
  }
}

/**
 * Handle MIDI Continue (0xFB)
 */
function handleMIDIContinue(): void {
  const state = getMidiState();

  console.log("[MIDI SYNC] Received MIDI CONTINUE");
  addOutput("MIDI Input: CONTINUE", "MIDI_IN");

  // Clear resync pending
  midiStore.getState().setResyncPending(false);

  // Clear any pending slot transitions
  deviceStore.getState().setPendingPlayingBankSlot(null, null);

  // Mark as running - don't reset FLL (continue from where we were)
  midiStore.getState().setInputRunning(true);
  updateMIDIInputStatusUI();

  // If input mode enabled, resume the drummer
  if (state.midiInputMode === "enabled") {
    const deviceState = getDeviceState();

    if (deviceState.device?.opened && !playCommandSent) {
      console.log("[MIDI SYNC] Resuming drummer");
      playCommandSent = true;
      sendPlayCommand(true);
    }
  }
}

/**
 * Main MIDI message handler - called for each incoming MIDI message
 */
export function handleMIDIInputMessage(event: MIDIMessageEvent): void {
  const data = event.data;
  if (!data || data.length === 0) return;

  const status = data[0];

  switch (status) {
    case MIDI_CLOCK: // 0xF8
      handleMIDIClock();
      break;
    case MIDI_START: // 0xFA
      handleMIDIStart();
      break;
    case MIDI_STOP: // 0xFC
      handleMIDIStop();
      break;
    case MIDI_CONTINUE: // 0xFB
      handleMIDIContinue();
      break;
    // Ignore other MIDI messages (notes, CC, etc.)
  }
}

// =============================================================================
// PUBLIC API
// =============================================================================

/**
 * Enable MIDI input mode (exclusive control)
 */
export function enableMidiInputMode(): void {
  const state = getMidiState();

  if (state.midiInputMode === "enabled") {
    return;
  }

  midiStore.getState().setMidiInputMode("enabled");
  addOutput("MIDI Input: Enabled - waiting for MIDI clock", "MIDI_INFO");

  // Reset state
  playCommandSent = false;
  playOnNextTick = false;

  // Initialize FLL if we already have tempo
  if (smoothedBpm !== null) {
    initializeFLL();
  }

  // If already receiving clock and drummer isn't playing, start it
  if (state.isInputRunning) {
    const deviceState = getDeviceState();
    if (deviceState.currentState !== "RUNNING" && deviceState.device?.opened) {
      playCommandSent = true;
      sendPlayCommand(true);
    }
  }

  updateMIDIInputStatusUI();
}

/**
 * Disable MIDI input mode (return to manual control)
 */
export function disableMidiInputMode(): void {
  midiStore.getState().setMidiInputMode("disabled");
  midiStore.getState().setResyncPending(false);
  midiStore.getState().setSyncCorrection(0);
  playCommandSent = false;
  playOnNextTick = false;
  addOutput("MIDI Input: Disabled - manual control", "MIDI_INFO");
  updateMIDIInputStatusUI();
  updateSyncStatusDisplay();
}

/**
 * Toggle MIDI input mode
 */
export function toggleMidiInputMode(): void {
  const state = getMidiState();
  if (state.midiInputMode === "enabled") {
    disableMidiInputMode();
  } else {
    enableMidiInputMode();
  }
}

/**
 * Reset MIDI input state (call on disconnect)
 */
export function resetMidiInputState(): void {
  smoothedBpm = null;
  lastSentBpm = null;
  lastBpmCommandTime = 0;
  lastStopCommandTime = 0;
  playCommandSent = false;
  playOnNextTick = false;
  
  // Reset FLL
  resetFLL();
  
  midiStore.getState().resetTickCount();
  midiStore.getState().setInputRunning(false);
  midiStore.getState().setInputBpm(null);
  midiStore.getState().setResyncPending(false);
  midiStore.getState().setSyncCorrection(0);
  updateMIDIInputStatusUI();
  updateMIDIInputBpmDisplay();
  updateSyncStatusDisplay();
}

/**
 * Check if MIDI input is currently controlling the drummer
 */
export function isMidiInputControlling(): boolean {
  const state = getMidiState();
  return state.midiInputMode === "enabled" && state.isInputConnected;
}

/**
 * Manual resync - stop and restart drummer to align with MIDI
 * Re-anchors phase at the next MIDI START
 */
export function manualResync(): void {
  const state = getMidiState();
  const deviceState = getDeviceState();

  if (state.midiInputMode !== "enabled" || !deviceState.device?.opened) {
    addOutput("Cannot resync: MIDI input not active", "MIDI_WARN");
    return;
  }

  addOutput("MIDI Input: Manual resync - restarting drummer", "MIDI_INFO");

  // Stop the drummer
  sendStopCommand(true);
  
  // Reset state for fresh start
  midiStore.getState().resetTickCount();
  smoothedBpm = null;
  
  // Reset FLL for clean phase anchor on next START
  initializeFLL();
  
  // Clear transitions
  deviceStore.getState().setPendingPlayingBankSlot(null, null);

  // Schedule play on next tick
  playCommandSent = false;
  playOnNextTick = true;
}

/**
 * Get current sync correction (BPM offset) for display
 */
export function getSyncCorrection(): number {
  return getMidiState().syncCorrection;
}
