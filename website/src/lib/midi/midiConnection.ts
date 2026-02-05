// MOOER DRUMMER X2 - Web MIDI API Communication
// Handles MIDI device connection and message sending

import { midiStore, getMidiState } from "../../stores/midiStore";
import { addOutput } from "../ui/log";
import { updateMIDIStatusUI } from "../ui/statusDisplay";
import { MIDI_CLOCK, MIDI_START, MIDI_STOP } from "../protocol/constants";
import { stopMIDIClock } from "./midiClock";

/**
 * Initialize Web MIDI API
 * @returns True if MIDI access was granted
 */
export async function initMIDI(): Promise<boolean> {
  if (!navigator.requestMIDIAccess) {
    addOutput("Web MIDI API not supported in this browser", "MIDI_ERROR");
    return false;
  }

  try {
    const midiAccess = await navigator.requestMIDIAccess({ sysex: false });
    midiStore.getState().setMidiAccess(midiAccess);
    addOutput("Web MIDI API initialized", "MIDI_INFO");

    // Listen for device connection/disconnection
    midiAccess.addEventListener("statechange", handleMIDIStateChange);

    // Populate initial device list
    updateMIDIOutputList();

    return true;
  } catch (error) {
    const err = error as Error;
    addOutput(`MIDI access denied: ${err.message}`, "MIDI_ERROR");
    return false;
  }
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
export function selectMIDIOutput(deviceId: string): boolean {
  const state = getMidiState();

  if (!state.midiAccess) {
    addOutput("MIDI not initialized", "MIDI_ERROR");
    return false;
  }

  if (!deviceId) {
    // Deselect
    midiStore.getState().setSelectedOutput(null, null, null);
    localStorage.removeItem("midiOutputDeviceId");
    localStorage.removeItem("midiOutputDeviceName");
    updateMIDIStatusUI();
    return true;
  }

  const output = state.midiAccess.outputs.get(deviceId);
  if (!output) {
    addOutput(`MIDI output device not found: ${deviceId}`, "MIDI_ERROR");
    return false;
  }

  midiStore
    .getState()
    .setSelectedOutput(output, deviceId, output.name || "Unknown");

  // Persist the selected device to localStorage
  localStorage.setItem("midiOutputDeviceId", deviceId);
  localStorage.setItem("midiOutputDeviceName", output.name || "Unknown");

  addOutput(`Selected MIDI output: ${output.name}`, "MIDI_INFO");
  updateMIDIStatusUI();

  return true;
}

/**
 * Send a MIDI message to the selected output
 */
export function sendMIDIMessage(data: number | number[]): boolean {
  const state = getMidiState();

  if (!state.selectedOutput) {
    return false;
  }

  try {
    const message = Array.isArray(data) ? data : [data];
    state.selectedOutput.send(message);
    return true;
  } catch (error) {
    const err = error as Error;
    addOutput(`MIDI send error: ${err.message}`, "MIDI_ERROR");
    return false;
  }
}

/**
 * Send MIDI Start message (0xFA)
 */
export function sendMIDIStart(): void {
  const state = getMidiState();
  if (!state.selectedOutput) {
    addOutput("No MIDI output selected", "MIDI_ERROR");
    return;
  }

  sendMIDIMessage(MIDI_START);
  addOutput("Sent MIDI START", "MIDI_OUT");
}

/**
 * Send MIDI Stop message (0xFC)
 */
export function sendMIDIStop(): void {
  const state = getMidiState();
  if (!state.selectedOutput) {
    addOutput("No MIDI output selected", "MIDI_ERROR");
    return;
  }

  sendMIDIMessage(MIDI_STOP);
  addOutput("Sent MIDI STOP", "MIDI_OUT");
}

/**
 * Send MIDI Clock message (0xF8)
 */
export function sendMIDIClock(): void {
  sendMIDIMessage(MIDI_CLOCK);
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
