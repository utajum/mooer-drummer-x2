// MOOER DRUMMER X2 - Web MIDI API Communication
// Handles MIDI device connection and message sending

import { midiStore, getMidiState } from "../../stores/midiStore";
import { addOutput, logError } from "../ui/log";
import { updateMIDIStatusUI } from "../ui/statusDisplay";
import {
  MIDI_CLOCK,
  MIDI_START,
  MIDI_STOP,
  type Result,
  type MidiError,
  Ok,
  Err,
  midiError,
} from "../protocol/constants";
import { stopMIDIClock } from "./midiClock";

// =============================================================================
// RESULT-BASED API (Recommended)
// =============================================================================

/**
 * Check if Web MIDI API is supported
 */
export function checkWebMIDISupport(): Result<void, MidiError> {
  if (!navigator.requestMIDIAccess) {
    return Err(midiError(
      "WEBMIDI_NOT_SUPPORTED",
      "Web MIDI API is not supported in this browser"
    ));
  }
  return Ok(undefined);
}

/**
 * Request MIDI access from the browser
 */
export async function requestMIDIAccess(): Promise<Result<MIDIAccess, MidiError>> {
  const supported = checkWebMIDISupport();
  if (!supported.ok) return supported;

  try {
    const midiAccess = await navigator.requestMIDIAccess({ sysex: false });
    return Ok(midiAccess);
  } catch (e) {
    return Err(midiError("MIDI_ACCESS_DENIED", "MIDI access was denied", e));
  }
}

/**
 * Get the currently selected MIDI output
 */
export function getSelectedOutput(): Result<MIDIOutput, MidiError> {
  const state = getMidiState();
  if (!state.selectedOutput) {
    return Err(midiError("NO_OUTPUT_SELECTED", "No MIDI output is selected"));
  }
  return Ok(state.selectedOutput);
}

/**
 * Send a MIDI message (Result-based)
 */
export function sendMIDI(data: number | number[]): Result<void, MidiError> {
  const outputResult = getSelectedOutput();
  if (!outputResult.ok) return outputResult;

  try {
    const message = Array.isArray(data) ? data : [data];
    outputResult.value.send(message);
    return Ok(undefined);
  } catch (e) {
    return Err(midiError("SEND_FAILED", "Failed to send MIDI message", e));
  }
}

// =============================================================================
// LEGACY API (Backward Compatible)
// =============================================================================

/**
 * Initialize Web MIDI API
 * @returns Result with MIDIAccess or error
 */
export async function initMIDI(): Promise<boolean> {
  const result = await requestMIDIAccess();

  if (!result.ok) {
    addOutput(result.error.message, "MIDI_ERROR");
    return false;
  }

  const midiAccess = result.value;
  midiStore.getState().setMidiAccess(midiAccess);
  addOutput("Web MIDI API initialized", "MIDI_INFO");

  // Listen for device connection/disconnection
  midiAccess.addEventListener("statechange", handleMIDIStateChange);

  // Populate initial device list
  updateMIDIOutputList();

  return true;
}

/**
 * Handle MIDI device connection/disconnection events
 */
function handleMIDIStateChange(event: Event): void {
  const midiEvent = event as MIDIConnectionEvent;
  const port = midiEvent.port;
  if (!port) return;

  addOutput(`MIDI ${port.type} "${port.name}" ${port.state}`, "MIDI_INFO");
  updateMIDIOutputList();

  const state = getMidiState();

  // If our selected device was disconnected, clear selection
  if (port.id === state.selectedOutputId && port.state === "disconnected") {
    midiStore.getState().setSelectedOutput(null, null, null);
    updateMIDIStatusUI();

    // Stop clock if running
    if (state.clockRunning) {
      stopMIDIClock();
    }
  }
}

/**
 * Get list of available MIDI outputs
 */
export function getMIDIOutputs(): Array<{
  id: string;
  name: string;
  manufacturer: string;
  state: string;
}> {
  const state = getMidiState();
  if (!state.midiAccess) return [];

  const outputs: Array<{
    id: string;
    name: string;
    manufacturer: string;
    state: string;
  }> = [];
  state.midiAccess.outputs.forEach((output, id) => {
    outputs.push({
      id: id,
      name: output.name || "Unknown MIDI Device",
      manufacturer: output.manufacturer || "",
      state: output.state || "",
    });
  });
  return outputs;
}

/**
 * Update the MIDI output dropdown in the UI
 */
export function updateMIDIOutputList(): void {
  const select = document.getElementById(
    "midiOutputSelect"
  ) as HTMLSelectElement | null;
  if (!select) return;

  const outputs = getMIDIOutputs();
  const currentSelection = select.value;

  // Clear existing options (except placeholder)
  select.innerHTML = '<option value="">-- Select MIDI Output --</option>';

  outputs.forEach((output) => {
    const option = document.createElement("option");
    option.value = output.id;
    option.textContent = output.name;
    if (output.manufacturer) {
      option.textContent += ` (${output.manufacturer})`;
    }
    select.appendChild(option);
  });

  // Restore selection if device still exists
  if (currentSelection && outputs.some((o) => o.id === currentSelection)) {
    select.value = currentSelection;
  }
}

/**
 * Select a MIDI output device
 */
export function selectMIDIOutput(deviceId: string): Result<MIDIOutput | null, MidiError> {
  const state = getMidiState();

  if (!state.midiAccess) {
    const err = midiError("WEBMIDI_NOT_SUPPORTED", "MIDI not initialized");
    addOutput(err.message, "MIDI_ERROR");
    return Err(err);
  }

  if (!deviceId) {
    // Deselect
    midiStore.getState().setSelectedOutput(null, null, null);
    localStorage.removeItem("midiOutputDeviceId");
    localStorage.removeItem("midiOutputDeviceName");
    updateMIDIStatusUI();
    return Ok(null);
  }

  const output = state.midiAccess.outputs.get(deviceId);
  if (!output) {
    const err = midiError("OUTPUT_NOT_FOUND", `MIDI output device not found: ${deviceId}`);
    addOutput(err.message, "MIDI_ERROR");
    return Err(err);
  }

  midiStore
    .getState()
    .setSelectedOutput(output, deviceId, output.name || "Unknown");

  // Persist the selected device to localStorage
  localStorage.setItem("midiOutputDeviceId", deviceId);
  localStorage.setItem("midiOutputDeviceName", output.name || "Unknown");

  addOutput(`Selected MIDI output: ${output.name}`, "MIDI_INFO");
  updateMIDIStatusUI();

  return Ok(output);
}

/**
 * Send a MIDI message to the selected output (legacy boolean return)
 */
export function sendMIDIMessage(data: number | number[]): boolean {
  const result = sendMIDI(data);
  if (!result.ok) {
    logError(result.error, "MIDI send error");
  }
  return result.ok;
}

/**
 * Send MIDI Start message (0xFA)
 */
export function sendMIDIStart(): Result<void, MidiError> {
  const result = sendMIDI(MIDI_START);
  if (result.ok) {
    addOutput("Sent MIDI START", "MIDI_OUT");
  } else {
    addOutput("No MIDI output selected", "MIDI_ERROR");
  }
  return result;
}

/**
 * Send MIDI Stop message (0xFC)
 */
export function sendMIDIStop(): Result<void, MidiError> {
  const result = sendMIDI(MIDI_STOP);
  if (result.ok) {
    addOutput("Sent MIDI STOP", "MIDI_OUT");
  } else {
    addOutput("No MIDI output selected", "MIDI_ERROR");
  }
  return result;
}

/**
 * Send MIDI Clock message (0xF8)
 * Note: No logging for clock messages (too frequent)
 */
export function sendMIDIClock(): void {
  sendMIDI(MIDI_CLOCK);
}

/**
 * Restore previously selected MIDI device from localStorage
 */
export function restoreMIDIDevice(): void {
  const savedDeviceId = localStorage.getItem("midiOutputDeviceId");
  const savedDeviceName = localStorage.getItem("midiOutputDeviceName");

  if (savedDeviceId) {
    const outputs = getMIDIOutputs();
    const deviceExists = outputs.some((o) => o.id === savedDeviceId);

    if (deviceExists) {
      selectMIDIOutput(savedDeviceId);
      addOutput(`Restored MIDI device: ${savedDeviceName}`, "MIDI_INFO");

      // Update button state
      const select = document.getElementById(
        "midiOutputSelect"
      ) as HTMLSelectElement | null;
      const connectBtn = document.getElementById("midiConnectBtn");

      if (select) select.value = savedDeviceId;
      if (connectBtn) {
        connectBtn.textContent = "Disconnect";
        connectBtn.className = "btn-danger";
      }
    } else {
      // Device not available, clear storage
      localStorage.removeItem("midiOutputDeviceId");
      localStorage.removeItem("midiOutputDeviceName");
      addOutput(
        `Previously used MIDI device not available: ${savedDeviceName}`,
        "MIDI_WARN"
      );
    }
  }
}
