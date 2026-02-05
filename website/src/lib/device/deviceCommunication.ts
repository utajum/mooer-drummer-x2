// MOOER DRUMMER X2 - WebHID Device Communication
// Handles USB HID device connection and data exchange

import { deviceStore, getDeviceState } from "../../stores/deviceStore";
import { getMidiState } from "../../stores/midiStore";
import { CMD_MODE_PATTERN, MIN_BPM, MAX_BPM } from "../protocol/constants";
import {
  createConnectPacket,
  createStateRequestPacket,
  createSettingsPacket,
  createPlayPacket,
  createStopPacket,
  createBankSlotPacket,
  createBpmPacket,
} from "../protocol/packets";
import {
  handleInputReport,
  resetSlotGridBuffer,
} from "../protocol/packetHandlers";
import { addOutput } from "../ui/log";
import { updateStatus, clearDeviceInfo } from "../ui/statusDisplay";
import { syncDrummerToMIDI } from "../midi/midiClock";

// NOTE: Slot enumeration is no longer needed!
// Type 0x69 packet contains the complete slot grid (77 slots) in one response.
// This was discovered on 2026-02-02 by analyzing USB captures.

/**
 * Request device list and connect to previously permitted devices
 */
export async function requestDeviceList(): Promise<void> {
  try {
    addOutput("Checking for previously permitted devices...", "INFO");
    const devices = await navigator.hid.getDevices();

    if (devices.length === 0) {
      addOutput("No permitted devices. Opening device picker...", "INFO");
      await scanForDevices();
    } else if (devices.length === 1) {
      // Only one permitted device, connect directly
      addOutput("Found 1 permitted device, connecting...", "INFO");
      await connectToDevice(devices[0]);
    } else {
      // Multiple permitted devices, let user pick
      addOutput(
        `Found ${devices.length} permitted devices. Opening device picker...`,
        "INFO"
      );
      await scanForDevices();
    }
  } catch (error) {
    const err = error as Error;
    addOutput(`Error: ${err.message}`, "ERROR");
  }
}

/**
 * Open browser's native HID device picker
 */
export async function scanForDevices(): Promise<void> {
  try {
    addOutput("Opening device picker...", "INFO");
    // Request device opens browser's native device picker
    const selectedDevices = await navigator.hid.requestDevice({ filters: [] });

    if (selectedDevices.length > 0) {
      // Connect directly to the selected device
      await connectToDevice(selectedDevices[0]);
    } else {
      addOutput("No device selected", "INFO");
    }
  } catch (error) {
    const err = error as Error;
    if (err.name === "NotAllowedError") {
      addOutput("Device selection was cancelled", "INFO");
    } else {
      addOutput(`Error: ${err.message}`, "ERROR");
    }
  }
}

/**
 * Connect to a specific HID device
 */
export async function connectToDevice(
  selectedDevice: HIDDevice
): Promise<void> {
  try {
    deviceStore.getState().setDevice(selectedDevice);
    const vendorId = `0x${selectedDevice.vendorId.toString(16).toUpperCase().padStart(4, "0")}`;
    const productId = `0x${selectedDevice.productId.toString(16).toUpperCase().padStart(4, "0")}`;

    addOutput(
      `Connecting to ${selectedDevice.productName || "Unknown Device"} (${vendorId}:${productId})...`,
      "INFO"
    );

    // Mark as initializing - don't trigger state change callbacks yet
    deviceStore.getState().setConnectionComplete(false);

    await selectedDevice.open();
    addOutput("Device opened", "SUCCESS");

    updateStatus("connected");

    // Update button states
    const connectBtn = document.getElementById("connectBtn");
    const disconnectBtn = document.getElementById("disconnectBtn");
    const playPauseBtn = document.getElementById("playPauseBtn");
    if (connectBtn) (connectBtn as HTMLButtonElement).disabled = true;
    if (disconnectBtn) (disconnectBtn as HTMLButtonElement).disabled = false;
    if (playPauseBtn) (playPauseBtn as HTMLButtonElement).disabled = false;

    // Set up input report listener
    selectedDevice.addEventListener("inputreport", handleInputReport);

    // Send initial connect request (Type 0x01)
    await sendConnectRequest();

    // Short delay before sending state request
    await new Promise((resolve) => setTimeout(resolve, 300));

    // Send state request (Type 0x02)
    await sendStateRequest();

    // Mark connection complete after init packets have been processed
    // The Type 0x69 packet contains the complete slot grid, no enumeration needed!
    setTimeout(() => {
      deviceStore.getState().setConnectionComplete(true);
      addOutput("Connection initialization complete", "INFO");

      const state = getDeviceState();
      const midiState = getMidiState();

      // If drummer is already running when connection completes, trigger sync
      if (
        state.currentState === "RUNNING" &&
        state.currentBpm &&
        midiState.selectedOutput
      ) {
        addOutput(
          "Drummer already running - initiating MIDI sync",
          "MIDI_INFO"
        );
        syncDrummerToMIDI();
      }

      // Slot grid is automatically loaded from Type 0x69 packet - no enumeration needed!
      // Check if grid was loaded
      if (state.enumerationState === "complete") {
        addOutput("Slot grid loaded from device (77 slots)", "SUCCESS");
      }
    }, 500);
  } catch (error) {
    const err = error as Error;
    addOutput(`Connection error: ${err.message}`, "ERROR");
    updateStatus("error");
  }
}

/**
 * Disconnect from the current device
 */
export async function disconnectDevice(): Promise<void> {
  try {
    const state = getDeviceState();
    const device = state.device;

    // Reset slot grid buffer
    deviceStore.getState().setEnumerationState("idle");
    resetSlotGridBuffer();

    if (device?.opened) {
      device.removeEventListener("inputreport", handleInputReport);
      await device.close();
      addOutput("Device disconnected", "INFO");
    }

    deviceStore.getState().setDevice(null);

    // Update button states
    const connectBtn = document.getElementById("connectBtn");
    const disconnectBtn = document.getElementById("disconnectBtn");
    const playPauseBtn = document.getElementById("playPauseBtn");
    if (connectBtn) (connectBtn as HTMLButtonElement).disabled = false;
    if (disconnectBtn) (disconnectBtn as HTMLButtonElement).disabled = true;
    if (playPauseBtn) (playPauseBtn as HTMLButtonElement).disabled = true;

    updateStatus("not connected");
    clearDeviceInfo();
  } catch (error) {
    const err = error as Error;
    addOutput(`Disconnect error: ${err.message}`, "ERROR");
  }
}

/**
 * Send connect request (Type 0x01) to the device
 */
async function sendConnectRequest(): Promise<void> {
  const state = getDeviceState();
  if (!state.device) return;

  const packet = createConnectPacket();
  try {
    await state.device.sendReport(0, packet as BufferSource);
    addOutput("Sent CONNECT request (Type 0x01)", "SENT");
  } catch (error) {
    const err = error as Error;
    addOutput(`Send error: ${err.message}`, "ERROR");
  }
}

/**
 * Send state request (Type 0x02) to the device
 * Can be called after sending commands to read back actual device state
 */
export async function sendStateRequest(): Promise<void> {
  const state = getDeviceState();
  if (!state.device) return;

  const packet = createStateRequestPacket();
  try {
    await state.device.sendReport(0, packet as BufferSource);
    addOutput("Sent STATE request (Type 0x02)", "SENT");
  } catch (error) {
    const err = error as Error;
    addOutput(`Send error: ${err.message}`, "ERROR");
  }
}

/**
 * Send bank/slot change command (Type 0x03, Mode 0x91)
 * @param bank - Bank index (0-10)
 * @param slot - Slot index (0-6)
 */
export async function sendBankSlotChange(
  bank: number,
  slot: number
): Promise<void> {
  const state = getDeviceState();
  if (!state.device?.opened) {
    addOutput("Device not connected", "ERROR");
    return;
  }

  const packet = createBankSlotPacket(bank, slot);
  try {
    await state.device.sendReport(0, packet as BufferSource);
    addOutput(
      `Sent BANK/SLOT change: Bank ${bank + 1}, Slot ${slot + 1}`,
      "SENT"
    );

    // Wait for device to process, then read actual state back
    await new Promise((resolve) => setTimeout(resolve, 50));
    await sendStateRequest();
  } catch (error) {
    const err = error as Error;
    addOutput(`Send error: ${err.message}`, "ERROR");
  }
}

/**
 * Send pattern change command for current slot (Type 0x03, Mode 0x93)
 * @param genre - Genre index (0-10)
 * @param pattern - Pattern index (0-10)
 */
export async function sendPatternChange(
  genre: number,
  pattern: number
): Promise<void> {
  const state = getDeviceState();
  if (!state.device?.opened) {
    addOutput("Device not connected", "ERROR");
    return;
  }

  const packet = createSettingsPacket(CMD_MODE_PATTERN, [genre, pattern]);
  try {
    await state.device.sendReport(0, packet as BufferSource);
    addOutput(
      `Sent PATTERN change: Genre ${genre}, Pattern ${pattern + 1}`,
      "SENT"
    );
  } catch (error) {
    const err = error as Error;
    addOutput(`Send error: ${err.message}`, "ERROR");
  }
}

/**
 * Send BPM change command (Type 0x03, Mode 0x96)
 * Updates store state and sends HID packet to device
 * @param bpm - BPM value (10-360)
 */
export async function sendBpmChange(bpm: number): Promise<void> {
  const state = getDeviceState();
  if (!state.device?.opened) return;

  const clampedBpm = Math.max(MIN_BPM, Math.min(MAX_BPM, Math.round(bpm)));

  // Update store immediately for responsive UI
  deviceStore.getState().setTargetBpm(clampedBpm);

  try {
    // Send BPM change to device using 16-bit little-endian encoding
    const packet = createBpmPacket(clampedBpm);
    await state.device.sendReport(0, packet as BufferSource);

    // Wait for device to process, then request state update so UI reflects actual device state
    await new Promise((resolve) => setTimeout(resolve, 200));
    const statePacket = createStateRequestPacket();
    await state.device.sendReport(0, statePacket as BufferSource);
  } catch (err) {
    console.error("BPM send error:", err);
  }
}

/**
 * Send play command (Type 0x02, Mode 0x92, Byte5=0x01)
 */
export async function sendPlayCommand(): Promise<void> {
  const state = getDeviceState();
  if (!state.device?.opened) {
    addOutput("Device not connected", "ERROR");
    return;
  }

  const packet = createPlayPacket();
  try {
    await state.device.sendReport(0, packet as BufferSource);
    addOutput("Sent PLAY command", "SENT");

    // Update store
    deviceStore.getState().setIsPlaying(true);
  } catch (error) {
    const err = error as Error;
    addOutput(`Send error: ${err.message}`, "ERROR");
  }
}

/**
 * Send stop command (Type 0x02, Mode 0x92, Byte5=0x00)
 */
export async function sendStopCommand(): Promise<void> {
  const state = getDeviceState();
  if (!state.device?.opened) {
    addOutput("Device not connected", "ERROR");
    return;
  }

  const packet = createStopPacket();
  try {
    await state.device.sendReport(0, packet as BufferSource);
    addOutput("Sent STOP command", "SENT");

    // Update store
    deviceStore.getState().setIsPlaying(false);
  } catch (error) {
    const err = error as Error;
    addOutput(`Send error: ${err.message}`, "ERROR");
  }
}

/**
 * NOTE: Slot enumeration is no longer needed!
 *
 * DISCOVERY (2026-02-02): The Type 0x69 packet contains the COMPLETE slot grid
 * with all 77 slots (11 banks × 7 slots) in bank-major order.
 *
 * Each 8-byte record contains:
 * - Bar length
 * - Genre index
 * - Pattern index
 * - Time signature
 * - Tempo
 *
 * The grid is automatically populated when the device responds to the
 * state request (Type 0x02 mode 0x90) on connection.
 *
 * This eliminates the need to query each slot individually (which took ~8 seconds).
 * Now the entire grid loads instantly from a single response!
 */
