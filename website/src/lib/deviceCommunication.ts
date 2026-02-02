// MOOER DRUMMER X2 - WebHID Device Communication
// Handles USB HID device connection and data exchange

import { deviceStore, getDeviceState } from "../stores/deviceStore";
import { getMidiState } from "../stores/midiStore";
import {
  createConnectPacket,
  createStateRequestPacket,
  createSettingsPacket,
  createPlayStopPacket,
  createBankSlotPacket,
  CMD_MODE_BANK_SLOT,
  CMD_MODE_PATTERN,
  NUM_BANKS,
  NUM_SLOTS,
} from "./config";
import {
  handleInputReport,
  setEnumerationMode,
  resetPatternDataBuffer,
} from "./packetHandlers";
import { addOutput, updateStatus, clearDeviceInfo } from "./uiHelpers";
import { syncDrummerToMIDI } from "./midiSync";

// Enumeration delay between slot queries (ms)
const ENUMERATION_DELAY = 80;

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

      // Start background slot enumeration to populate the grid
      startBackgroundEnumeration();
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

    // Stop any ongoing enumeration
    setEnumerationMode(false);
    deviceStore.getState().setEnumerationState("idle");
    resetPatternDataBuffer();

    if (device && device.opened) {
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
  if (!state.device || !state.device.opened) {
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
  if (!state.device || !state.device.opened) {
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
 * Uses the centralized store action for consistency
 * @param bpm - BPM value (40-255)
 */
export function sendBpmChange(bpm: number): void {
  deviceStore.getState().setTargetBpm(bpm);
}

/**
 * Send play command (Type 0x02, Mode 0x92, Byte5=0x01)
 */
export async function sendPlayCommand(): Promise<void> {
  const state = getDeviceState();
  if (!state.device || !state.device.opened) {
    addOutput("Device not connected", "ERROR");
    return;
  }

  const packet = createPlayStopPacket(true);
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
  if (!state.device || !state.device.opened) {
    addOutput("Device not connected", "ERROR");
    return;
  }

  const packet = createPlayStopPacket(false);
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
 * Enumerate all 77 slots (11 banks × 7 slots) in the background
 * This queries each slot to get its genre/pattern/tempo assignment
 * and populates the slot grid in the store.
 *
 * This function runs in the background and doesn't block the UI.
 * Progress can be tracked via deviceStore.enumerationProgress
 */
export async function enumerateAllSlots(): Promise<void> {
  const state = getDeviceState();
  if (!state.device || !state.device.opened) {
    addOutput("Cannot enumerate slots: device not connected", "ERROR");
    return;
  }

  // Don't enumerate if already running or if device is playing
  if (state.enumerationState === "running") {
    addOutput("Slot enumeration already in progress", "INFO");
    return;
  }

  // Save current position to restore later
  const originalBank = state.currentBank;
  const originalSlot = state.currentSlot;

  addOutput("Starting background slot enumeration (77 slots)...", "INFO");

  // Reset and initialize enumeration state
  deviceStore.getState().setEnumerationState("running");
  deviceStore.getState().setEnumerationProgress(0);
  deviceStore.getState().initializeSlotGrid();
  setEnumerationMode(true);

  try {
    // Query each slot
    for (let bank = 0; bank < NUM_BANKS; bank++) {
      for (let slot = 0; slot < NUM_SLOTS; slot++) {
        // Check if device is still connected
        const currentState = getDeviceState();
        if (!currentState.device || !currentState.device.opened) {
          throw new Error("Device disconnected during enumeration");
        }

        // Send bank/slot change packet
        const packet = createBankSlotPacket(bank, slot);
        await currentState.device.sendReport(0, packet as BufferSource);

        // Wait for device to respond with slot info
        await new Promise((resolve) => setTimeout(resolve, ENUMERATION_DELAY));
      }
    }

    // Enumeration complete
    deviceStore.getState().setEnumerationState("complete");
    setEnumerationMode(false);
    addOutput(
      `Slot enumeration complete (${NUM_BANKS * NUM_SLOTS} slots queried)`,
      "SUCCESS"
    );

    // Restore original position (if we had one)
    if (originalBank !== null && originalSlot !== null) {
      addOutput(
        `Restoring original position: Bank ${originalBank + 1}, Slot ${originalSlot + 1}`,
        "INFO"
      );
      const restorePacket = createBankSlotPacket(originalBank, originalSlot);
      const currentState = getDeviceState();
      if (currentState.device && currentState.device.opened) {
        await currentState.device.sendReport(0, restorePacket as BufferSource);
        await new Promise((resolve) => setTimeout(resolve, 100));
        await sendStateRequest();
      }
    }
  } catch (error) {
    const err = error as Error;
    deviceStore.getState().setEnumerationState("error");
    setEnumerationMode(false);
    addOutput(`Slot enumeration error: ${err.message}`, "ERROR");
  }
}

/**
 * Start slot enumeration in the background after connection
 * This is called automatically after connection is complete
 */
export function startBackgroundEnumeration(): void {
  // Use setTimeout to not block the connection flow
  setTimeout(() => {
    enumerateAllSlots().catch((err) => {
      console.error("Background enumeration error:", err);
    });
  }, 1); // Wait 1 second after connection before starting enumeration
}
