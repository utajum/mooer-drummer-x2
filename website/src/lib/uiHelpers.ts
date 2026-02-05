// MOOER DRUMMER X2 - UI Helper Functions
// Updates DOM elements based on state changes

import {
  deviceStore,
  subscribeDevice,
  getDeviceState,
} from "../stores/deviceStore";
import { subscribeMidi, getMidiState } from "../stores/midiStore";

// Output log types for color coding
type OutputType =
  | "INFO"
  | "ERROR"
  | "SUCCESS"
  | "PACKET"
  | "SENT"
  | "STATE_CHANGE"
  | "BPM_CHANGE"
  | "SETTINGS_CHANGE"
  | "MIDI_INFO"
  | "MIDI_ERROR"
  | "MIDI_OUT"
  | "MIDI_WARN";

/**
 * Add a line to the output log
 */
export function addOutput(
  message: string,
  type: OutputType = "INFO",
  packet?: Uint8Array | null
): void {
  const log = document.getElementById("outputLog");
  if (!log) return;

  const line = document.createElement("div");
  line.className = "output-line";

  const timestamp = new Date().toLocaleTimeString();
  const packetHex = packet
    ? ` [${Array.from(packet.slice(0, 16))
        .map((b) => b.toString(16).toUpperCase().padStart(2, "0"))
        .join(" ")}...]`
    : "";

  line.innerHTML = `
    <span class="output-timestamp">${timestamp}</span>
    <span class="output-type">[${type}]</span>
    <span class="output-data">${message}${packetHex}</span>
  `;

  log.appendChild(line);
  log.scrollTop = log.scrollHeight;

  // Limit log size
  while (log.children.length > 500) {
    log.firstChild?.remove();
  }
}

/**
 * Clear the output log
 */
export function clearOutput(): void {
  const log = document.getElementById("outputLog");
  if (log) {
    log.innerHTML = "";
  }
}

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
    // Update beat number with pulse animation
    const oldBeat = frameEl.textContent;
    frameEl.textContent = state.beatPosition.toString();

    if (oldBeat !== String(state.beatPosition)) {
      frameEl.classList.add("pulse");
      setTimeout(() => frameEl.classList.remove("pulse"), 100);
    }

    // Update max beat
    maxBeatEl.textContent = state.maxBeatPosition
      ? state.maxBeatPosition.toString()
      : "-";

    // Update progress bar
    if (state.maxBeatPosition > 0) {
      const progress = (state.beatPosition / state.maxBeatPosition) * 100;
      progressBarEl.style.width = `${Math.min(progress, 100)}%`;
      progressPercentEl.textContent = `${progress.toFixed(0)}%`;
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
 * Update the MIDI BPM display in UI
 */
export function updateMIDIBpmDisplay(): void {
  const state = getMidiState();
  const bpmEl = document.getElementById("midiBpm");
  if (bpmEl) {
    bpmEl.textContent = state.currentMidiBpm?.toString() || "-";
  }
}

// Type alias for device state
type DeviceStateType = ReturnType<typeof getDeviceState>;

/**
 * Update device info display (name, firmware version)
 */
function updateDeviceInfoDisplay(state: DeviceStateType): void {
  const deviceNameEl = document.getElementById("deviceName");
  const firmwareEl = document.getElementById("firmwareVersion");
  const deviceInfoEl = document.getElementById("deviceInfo");
  const firmwareInfoEl = document.getElementById("firmwareInfo");

  if (deviceNameEl) deviceNameEl.textContent = state.deviceName || "-";
  if (firmwareEl) firmwareEl.textContent = state.firmwareVersion || "-";
  if (deviceInfoEl) deviceInfoEl.style.display = state.deviceName ? "grid" : "none";
  if (firmwareInfoEl) firmwareInfoEl.style.display = state.firmwareVersion ? "grid" : "none";
}

/**
 * Update pattern info display (time sig, bar length only - other info shown in slot grid)
 */
function updatePatternInfoDisplay(state: DeviceStateType): void {
  const timeSigEl = document.getElementById("timeSig");
  const barLengthEl = document.getElementById("barLength");

  if (timeSigEl) timeSigEl.textContent = state.currentTimeSig || "-";
  if (barLengthEl) barLengthEl.textContent = state.currentBarLength?.toString() ?? "-";
}

/**
 * Update tempo mode display element
 */
function updateTempoModeElement(state: DeviceStateType): void {
  const tempoModeEl = document.getElementById("tempoModeDisplay");
  if (!tempoModeEl) return;

  const displayText = state.tempoMode === "global" ? "Global" : "Parts";
  tempoModeEl.textContent = displayText;
  tempoModeEl.className = state.tempoMode === "global" 
    ? "data-value mode-global" 
    : "data-value mode-parts";
}

/**
 * Handle device connection change (play button state, playback bar state, tempo mode reset)
 */
function handleDeviceConnectionChange(state: DeviceStateType): void {
  const playBtn = document.getElementById("playPauseBtn") as HTMLButtonElement;
  const playbackBar = document.getElementById("playbackBar");
  
  // Use same logic as tempoControl: device exists AND connectionComplete
  const isFullyConnected = state.device?.opened && state.connectionComplete;
  
  if (playBtn) {
    playBtn.disabled = !isFullyConnected;
  }
  
  // Enable/disable the playback bar based on connection state
  if (playbackBar) {
    if (isFullyConnected) {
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
    if (state.deviceName !== prevState.deviceName || 
        state.firmwareVersion !== prevState.firmwareVersion) {
      updateDeviceInfoDisplay(state);
    }

    // Beat position changed
    if (state.beatPosition !== prevState.beatPosition) {
      updateProgressBar();
    }

    // Pattern info changed (time sig or bar length)
    if (state.currentTimeSig !== prevState.currentTimeSig ||
        state.currentBarLength !== prevState.currentBarLength) {
      updatePatternInfoDisplay(state);
    }

    // Tempo mode changed
    if (state.tempoMode !== prevState.tempoMode) {
      updateTempoModeElement(state);
    }

    // Device connection changed OR connection initialization completed
    if (state.device !== prevState.device || 
        state.connectionComplete !== prevState.connectionComplete) {
      handleDeviceConnectionChange(state);
      updateTempoModeElement(state);
    }
  });

  // Subscribe to MIDI store changes
  subscribeMidi((state, prevState) => {
    // MIDI connection or sync state changed
    if (state.isConnected !== prevState.isConnected ||
        state.isSyncing !== prevState.isSyncing) {
      updateMIDIStatusUI();
    }

    // MIDI BPM changed
    if (state.currentMidiBpm !== prevState.currentMidiBpm) {
      updateMIDIBpmDisplay();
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
