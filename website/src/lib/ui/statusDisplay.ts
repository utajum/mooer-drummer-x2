// MOOER DRUMMER X2 - Status Display
// Updates DOM elements based on state changes

import {
  deviceStore,
  subscribeDevice,
  getDeviceState,
  isFullyConnected,
  type DeviceStateSnapshot,
} from "../../stores/deviceStore";
import { subscribeMidi, getMidiState } from "../../stores/midiStore";

/**
 * Update USB device status display
 */
export function updateStatus(
  status: "connected" | "error" | "not connected"
): void {
  const statusText = document.getElementById("statusText");
  if (!statusText) return;

  if (status === "connected") {
    statusText.textContent = "Connected";
  } else if (status === "error") {
    statusText.textContent = "Error";
  } else {
    statusText.textContent = "Not Connected";
  }
}

/**
 * Update progress bar based on beat position
 */
export function updateProgressBar(): void {
  const state = getDeviceState();
  const frameEl = document.getElementById("frame");
  const maxBeatEl = document.getElementById("maxBeat");
  const progressBarEl = document.getElementById("progressBar");
  const progressPercentEl = document.getElementById("progressPercent");

  if (!frameEl || !maxBeatEl || !progressBarEl || !progressPercentEl) return;

  if (state.beatPosition !== null) {
    // Display beat as 1-based (device counter is 0-based: 0-99 → display 1-100)
    const displayBeat = state.beatPosition + 1;
    const oldBeat = frameEl.textContent;
    frameEl.textContent = displayBeat.toString();

    if (oldBeat !== String(displayBeat)) {
      frameEl.classList.add("pulse");
      setTimeout(() => frameEl.classList.remove("pulse"), 100);
    }

    // Max beat from lookup table (always correct from beat 1)
    const maxBeat = state.progressMaxBeat > 0 ? state.progressMaxBeat : state.maxBeatPosition;
    maxBeatEl.textContent = maxBeat > 0 ? maxBeat.toString() : "-";

    // Progress bar uses the same lookup-based max for consistency
    if (maxBeat > 0) {
      const progress = (state.beatPosition / maxBeat) * 100;
      progressBarEl.style.width = `${Math.min(progress, 100)}%`;
      progressPercentEl.textContent = `${Math.min(progress, 100).toFixed(0)}%`;
    }
  }
}

/**
 * Update MIDI status UI elements
 */
export function updateMIDIStatusUI(): void {
  const state = getMidiState();
  const statusEl = document.getElementById("midiStatus");
  const syncStatusEl = document.getElementById("midiSyncStatus");

  if (statusEl) {
    if (state.isConnected) {
      statusEl.textContent = "Connected";
      statusEl.className = "status-value midi-connected";
    } else {
      statusEl.textContent = "Not Connected";
      statusEl.className = "status-value midi-disconnected";
    }
  }

  if (syncStatusEl) {
    if (state.isSyncing) {
      syncStatusEl.textContent = "Syncing";
      syncStatusEl.className = "status-value midi-syncing";
    } else {
      syncStatusEl.textContent = "Idle";
      syncStatusEl.className = "status-value";
    }
  }
}

/**
 * Update the MIDI BPM display in UI (output)
 */
export function updateMIDIBpmDisplay(): void {
  const state = getMidiState();
  const bpmEl = document.getElementById("midiBpm");
  if (bpmEl) {
    bpmEl.textContent = state.currentMidiBpm?.toString() || "-";
  }
}

// =============================================================================
// MIDI INPUT STATUS UI
// =============================================================================

/**
 * Update MIDI input status UI elements
 */
export function updateMIDIInputStatusUI(): void {
  const state = getMidiState();
  const statusEl = document.getElementById("midiInputStatus");
  const enableBtn = document.getElementById("midiInputEnableBtn");

  if (statusEl) {
    if (state.midiInputMode === "enabled" && state.isInputRunning) {
      statusEl.textContent = "Controlling";
      statusEl.className = "status-value midi-enabled";
    } else if (state.isInputRunning) {
      statusEl.textContent = "Receiving";
      statusEl.className = "status-value midi-receiving";
    } else if (state.isInputConnected) {
      statusEl.textContent = "Connected";
      statusEl.className = "status-value midi-connected";
    } else {
      statusEl.textContent = "Not Connected";
      statusEl.className = "status-value midi-disconnected";
    }
  }

  if (enableBtn) {
    if (state.midiInputMode === "enabled") {
      enableBtn.textContent = "Disable";
      enableBtn.classList.add("enabled");
    } else {
      enableBtn.textContent = "Enable";
      enableBtn.classList.remove("enabled");
    }

    // Disable the button if no input is connected
    (enableBtn as HTMLButtonElement).disabled = !state.isInputConnected;
  }
}

/**
 * Update the MIDI input BPM display
 */
export function updateMIDIInputBpmDisplay(): void {
  const state = getMidiState();
  const bpmEl = document.getElementById("midiInputBpm");
  if (bpmEl) {
    bpmEl.textContent = state.inputBpm?.toFixed(1) || "-";
  }
}

/**
 * Update the MIDI sync status display
 * Shows: "Synced", "+1 BPM", "-2 BPM", etc.
 */
export function updateSyncStatusDisplay(): void {
  const state = getMidiState();
  const syncEl = document.getElementById("midiSyncInputStatus");

  if (!syncEl) return;

  // Not active
  if (!state.isInputRunning || state.midiInputMode !== "enabled") {
    syncEl.textContent = "-";
    syncEl.className = "status-value sync-status sync-idle";
    return;
  }

  // Show current sync status
  const correction = state.syncCorrection;

  if (correction === 0) {
    // No correction - synced
    syncEl.textContent = "Synced";
    syncEl.className = "status-value sync-status sync-locked";
  } else {
    // Actively adjusting tempo
    const sign = correction > 0 ? "+" : "";
    syncEl.textContent = `${sign}${correction} BPM`;
    syncEl.className = "status-value sync-status sync-adjusting";
  }
}

/**
 * Update device info display (name, firmware version)
 */
function updateDeviceInfoDisplay(state: DeviceStateSnapshot): void {
  const deviceNameEl = document.getElementById("deviceName");
  const firmwareEl = document.getElementById("firmwareVersion");
  const deviceInfoEl = document.getElementById("deviceInfo");
  const firmwareInfoEl = document.getElementById("firmwareInfo");

  if (deviceNameEl) deviceNameEl.textContent = state.deviceName || "-";
  if (firmwareEl) firmwareEl.textContent = state.firmwareVersion || "-";
  if (deviceInfoEl)
    deviceInfoEl.style.display = state.deviceName ? "grid" : "none";
  if (firmwareInfoEl)
    firmwareInfoEl.style.display = state.firmwareVersion ? "grid" : "none";
}

/**
 * Update pattern info display (time sig, bar length only - other info shown in slot grid)
 */
function updatePatternInfoDisplay(state: DeviceStateSnapshot): void {
  const timeSigEl = document.getElementById("timeSig");
  const barLengthEl = document.getElementById("barLength");

  if (timeSigEl) timeSigEl.textContent = state.currentTimeSig || "-";
  if (barLengthEl)
    barLengthEl.textContent = state.currentBarLength?.toString() ?? "-";
}

/**
 * Update tempo mode display element
 */
function updateTempoModeElement(state: DeviceStateSnapshot): void {
  const tempoModeEl = document.getElementById("tempoModeDisplay");
  if (!tempoModeEl) return;

  const displayText = state.tempoMode === "global" ? "Global" : "Parts";
  tempoModeEl.textContent = displayText;
  tempoModeEl.className =
    state.tempoMode === "global"
      ? "data-value mode-global"
      : "data-value mode-parts";
}

/**
 * Handle device connection change (play button state, playback bar state, tempo mode reset)
 */
function handleDeviceConnectionChange(state: DeviceStateSnapshot): void {
  const playBtn = document.getElementById("playPauseBtn") as HTMLButtonElement;
  const playbackBar = document.getElementById("playbackBar");

  const connected = isFullyConnected();

  if (playBtn) {
    playBtn.disabled = !connected;
  }

  // Enable/disable the playback bar based on connection state
  if (playbackBar) {
    if (connected) {
      playbackBar.classList.remove("disabled");
    } else {
      playbackBar.classList.add("disabled");
    }
  }

  // When device disconnects, reset tempo mode to "-"
  if (!state.device?.opened) {
    const tempoModeEl = document.getElementById("tempoModeDisplay");
    if (tempoModeEl) {
      tempoModeEl.textContent = "-";
      tempoModeEl.className = "tempo-mode-value";
    }
  }
}

/**
 * Initialize UI subscriptions to update DOM when state changes
 */
export function initUISubscriptions(): void {
  // Subscribe to device store changes
  subscribeDevice((state, prevState) => {
    // Device info changed
    if (
      state.deviceName !== prevState.deviceName ||
      state.firmwareVersion !== prevState.firmwareVersion
    ) {
      updateDeviceInfoDisplay(state);
    }

    // Beat position changed
    if (state.beatPosition !== prevState.beatPosition) {
      updateProgressBar();
    }

    // Pattern info changed (time sig or bar length)
    if (
      state.currentTimeSig !== prevState.currentTimeSig ||
      state.currentBarLength !== prevState.currentBarLength
    ) {
      updatePatternInfoDisplay(state);
    }

    // Tempo mode changed
    if (state.tempoMode !== prevState.tempoMode) {
      updateTempoModeElement(state);
    }

    // Device connection changed OR connection initialization completed
    if (
      state.device !== prevState.device ||
      state.connectionComplete !== prevState.connectionComplete
    ) {
      handleDeviceConnectionChange(state);
      updateTempoModeElement(state);
    }
  });

  // Subscribe to MIDI store changes
  subscribeMidi((state, prevState) => {
    // MIDI OUTPUT: connection or sync state changed
    if (
      state.isConnected !== prevState.isConnected ||
      state.isSyncing !== prevState.isSyncing
    ) {
      updateMIDIStatusUI();
    }

    // MIDI OUTPUT: BPM changed
    if (state.currentMidiBpm !== prevState.currentMidiBpm) {
      updateMIDIBpmDisplay();
    }

    // MIDI INPUT: connection or mode state changed
    if (
      state.isInputConnected !== prevState.isInputConnected ||
      state.isInputRunning !== prevState.isInputRunning ||
      state.midiInputMode !== prevState.midiInputMode
    ) {
      updateMIDIInputStatusUI();
    }

    // MIDI INPUT: BPM changed
    if (state.inputBpm !== prevState.inputBpm) {
      updateMIDIInputBpmDisplay();
    }

    // MIDI INPUT: Sync correction changed
    if (state.syncCorrection !== prevState.syncCorrection) {
      updateSyncStatusDisplay();
    }
  });
}

/**
 * Clear all device info displays
 */
export function clearDeviceInfo(): void {
  deviceStore.getState().reset();

  // Reset UI elements (only those that still exist in the consolidated layout)
  const elements = {
    timeSig: "-",
    barLength: "-",
    frame: "-",
    maxBeat: "-",
    deviceName: "-",
    firmwareVersion: "-",
    tempoModeDisplay: "-",
  };

  for (const [id, value] of Object.entries(elements)) {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
  }

  const progressBar = document.getElementById("progressBar");
  const progressPercent = document.getElementById("progressPercent");
  const deviceInfo = document.getElementById("deviceInfo");
  const firmwareInfo = document.getElementById("firmwareInfo");

  if (progressBar) progressBar.style.width = "0%";
  if (progressPercent) progressPercent.textContent = "0%";
  if (deviceInfo) deviceInfo.style.display = "none";
  if (firmwareInfo) firmwareInfo.style.display = "none";
}
