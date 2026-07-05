// MOOER DRUMMER X2 - Web MIDI API Communication
// Handles MIDI device connection and message sending (both input and output)

import { midiStore, getMidiState } from "../../stores/midiStore";
import { addOutput, logError } from "../ui/log";
import { updateMIDIStatusUI, updateMIDIInputStatusUI } from "../ui/statusDisplay";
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
import { handleMIDIInputMessage, resetMidiInputState } from "./midiInput";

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
 * @param timestamp - Optional DOMHighResTimeStamp (performance.now() time
 *   origin) at which the message should be sent. Timestamps in the past
 *   (or omitted) send immediately. Used for lookahead clock scheduling.
 */
export function sendMIDI(
  data: number | number[],
  timestamp?: number
): Result<void, MidiError> {
  const outputResult = getSelectedOutput();
  if (!outputResult.ok) return outputResult;

  try {
    const message = Array.isArray(data) ? data : [data];
    outputResult.value.send(message, timestamp);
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

  // Populate initial device lists (both input and output)
  updateMIDIOutputList();
  updateMIDIInputList();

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

  // Update both input and output lists
  updateMIDIOutputList();
  updateMIDIInputList();

  const state = getMidiState();

  // If our selected OUTPUT was disconnected, clear selection
  if (
    port.type === "output" &&
    port.id === state.selectedOutputId &&
    port.state === "disconnected"
  ) {
    midiStore.getState().setSelectedOutput(null, null, null);
    updateMIDIStatusUI();

    // Stop clock if running
    if (state.clockRunning) {
      stopMIDIClock();
    }
  }

  // If our selected INPUT was disconnected, clear selection
  if (
    port.type === "input" &&
    port.id === state.selectedInputId &&
    port.state === "disconnected"
  ) {
    midiStore.getState().setSelectedInput(null, null, null);
    resetMidiInputState();
    updateMIDIInputStatusUI();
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
 * @param timestamp - Optional scheduled send time (lookahead scheduling)
 */
export function sendMIDIClock(timestamp?: number): void {
  sendMIDI(MIDI_CLOCK, timestamp);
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

// =============================================================================
// MIDI INPUT FUNCTIONS
// =============================================================================

/**
 * Get list of available MIDI inputs
 */
export function getMIDIInputs(): Array<{
  id: string;
  name: string;
  manufacturer: string;
  state: string;
}> {
  const state = getMidiState();
  if (!state.midiAccess) return [];

  const inputs: Array<{
    id: string;
    name: string;
    manufacturer: string;
    state: string;
  }> = [];
  state.midiAccess.inputs.forEach((input, id) => {
    inputs.push({
      id: id,
      name: input.name || "Unknown MIDI Device",
      manufacturer: input.manufacturer || "",
      state: input.state || "",
    });
  });
  return inputs;
}

/**
 * Update the MIDI input dropdown in the UI
 */
export function updateMIDIInputList(): void {
  const select = document.getElementById(
    "midiInputSelect"
  ) as HTMLSelectElement | null;
  if (!select) return;

  const inputs = getMIDIInputs();
  const currentSelection = select.value;

  // Clear existing options (except placeholder)
  select.innerHTML = '<option value="">-- Select MIDI Input --</option>';

  inputs.forEach((input) => {
    const option = document.createElement("option");
    option.value = input.id;
    option.textContent = input.name;
    if (input.manufacturer) {
      option.textContent += ` (${input.manufacturer})`;
    }
    select.appendChild(option);
  });

  // Restore selection if device still exists
  if (currentSelection && inputs.some((i) => i.id === currentSelection)) {
    select.value = currentSelection;
  }
}

/**
 * Select a MIDI input device
 */
export function selectMIDIInput(deviceId: string): Result<MIDIInput | null, MidiError> {
  const state = getMidiState();

  if (!state.midiAccess) {
    const err = midiError("WEBMIDI_NOT_SUPPORTED", "MIDI not initialized");
    addOutput(err.message, "MIDI_ERROR");
    return Err(err);
  }

  // Disconnect current input if any
  if (state.selectedInput) {
    state.selectedInput.onmidimessage = null;
    addOutput(`Disconnected from MIDI input: ${state.selectedInputName}`, "MIDI_INFO");
  }

  if (!deviceId) {
    // Deselect
    midiStore.getState().setSelectedInput(null, null, null);
    localStorage.removeItem("midiInputDeviceId");
    localStorage.removeItem("midiInputDeviceName");
    resetMidiInputState();
    updateMIDIInputStatusUI();
    return Ok(null);
  }

  const input = state.midiAccess.inputs.get(deviceId);
  if (!input) {
    const err = midiError("INPUT_NOT_FOUND", `MIDI input device not found: ${deviceId}`);
    addOutput(err.message, "MIDI_ERROR");
    return Err(err);
  }

  // Set up message listener
  input.onmidimessage = handleMIDIInputMessage;

  midiStore
    .getState()
    .setSelectedInput(input, deviceId, input.name || "Unknown");

  // Persist the selected device to localStorage
  localStorage.setItem("midiInputDeviceId", deviceId);
  localStorage.setItem("midiInputDeviceName", input.name || "Unknown");

  addOutput(`Selected MIDI input: ${input.name}`, "MIDI_INFO");
  updateMIDIInputStatusUI();

  return Ok(input);
}

/**
 * Disconnect MIDI input device
 */
export function disconnectMIDIInput(): void {
  const state = getMidiState();

  // Remove message listener
  if (state.selectedInput) {
    state.selectedInput.onmidimessage = null;
  }

  // Reset state
  midiStore.getState().setSelectedInput(null, null, null);
  localStorage.removeItem("midiInputDeviceId");
  localStorage.removeItem("midiInputDeviceName");
  resetMidiInputState();

  // Reset dropdown
  const select = document.getElementById(
    "midiInputSelect"
  ) as HTMLSelectElement | null;
  if (select) {
    select.value = "";
  }

  // Update UI
  updateMIDIInputStatusUI();

  addOutput("MIDI input disconnected", "MIDI_INFO");
}

/**
 * Restore previously selected MIDI input device from localStorage
 */
export function restoreMIDIInputDevice(): void {
  const savedDeviceId = localStorage.getItem("midiInputDeviceId");
  const savedDeviceName = localStorage.getItem("midiInputDeviceName");

  if (savedDeviceId) {
    const inputs = getMIDIInputs();
    const deviceExists = inputs.some((i) => i.id === savedDeviceId);

    if (deviceExists) {
      selectMIDIInput(savedDeviceId);
      addOutput(`Restored MIDI input: ${savedDeviceName}`, "MIDI_INFO");

      // Update dropdown
      const select = document.getElementById(
        "midiInputSelect"
      ) as HTMLSelectElement | null;
      if (select) select.value = savedDeviceId;
    } else {
      // Device not available, clear storage
      localStorage.removeItem("midiInputDeviceId");
      localStorage.removeItem("midiInputDeviceName");
      addOutput(
        `Previously used MIDI input not available: ${savedDeviceName}`,
        "MIDI_WARN"
      );
    }
  }
}
