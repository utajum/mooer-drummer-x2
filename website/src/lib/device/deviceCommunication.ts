// MOOER DRUMMER X2 - WebHID Device Communication
// Handles USB HID device connection and data exchange

import { deviceStore, getDeviceState } from "../../stores/deviceStore";
import { getMidiState } from "../../stores/midiStore";
import { isMidiInputControlling } from "../midi/midiInput";
import {
  DRUMMER_X2,
  MIN_BPM,
  MAX_BPM,
  type Result,
  type DeviceError,
  Ok,
  Err,
  deviceError,
  type BankIndex,
  type SlotIndex,
  type GenreIndex,
  type PatternIndex,
  type Bpm,
} from "../protocol/constants";
import {
  createConnectPacket,
  createStateRequestPacket,
  createPlayPacket,
  createStopPacket,
  createBankSlotPacket,
  createBpmPacket,
  createGenrePatternPacket,
} from "../protocol/packets";
import {
  handleInputReport,
  resetSlotGridBuffer,
} from "../protocol/packetHandlers";
import { addOutput, logError } from "../ui/log";
import { updateStatus, clearDeviceInfo } from "../ui/statusDisplay";
import { syncDrummerToMidiOut } from "../midi/midiClock";

// =============================================================================
// Module-level debounce timers
// =============================================================================
let stateRequestTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Debounced state request - rapid command bursts (slot clicks, tempo-knob
 * drags) coalesce into a single state dump instead of flooding the device
 * with one request per command.
 */
function scheduleStateRequest(delayMs: number): void {
  if (stateRequestTimer) clearTimeout(stateRequestTimer);
  stateRequestTimer = setTimeout(async () => {
    stateRequestTimer = null;
    await sendStateRequest();
  }, delayMs);
}

// =============================================================================
// RESULT-BASED API (Recommended)
// =============================================================================
// These functions return Result<T, DeviceError> for explicit error handling.

/**
 * Check if WebHID is supported
 */
export function checkWebHIDSupport(): Result<void, DeviceError> {
  if (!navigator.hid) {
    return Err(deviceError(
      "WEBHID_NOT_SUPPORTED",
      "WebHID API is not supported in this browser"
    ));
  }
  return Ok(undefined);
}

/**
 * Get previously permitted HID devices
 */
export async function getPermittedDevices(): Promise<Result<HIDDevice[], DeviceError>> {
  const supported = checkWebHIDSupport();
  if (!supported.ok) return supported;

  try {
    const devices = await navigator.hid.getDevices();
    return Ok(devices);
  } catch (e) {
    return Err(deviceError("DEVICE_NOT_FOUND", "Failed to get devices", e));
  }
}

/**
 * Request user to select a HID device via browser picker
 */
export async function requestDevice(): Promise<Result<HIDDevice, DeviceError>> {
  const supported = checkWebHIDSupport();
  if (!supported.ok) return supported;

  try {
    const devices = await navigator.hid.requestDevice({ filters: [] });
    if (devices.length === 0) {
      return Err(deviceError("NO_DEVICE_SELECTED", "No device was selected"));
    }
    return Ok(devices[0]);
  } catch (e) {
    const err = e as Error;
    if (err.name === "NotAllowedError") {
      return Err(deviceError("PERMISSION_DENIED", "User cancelled device selection"));
    }
    return Err(deviceError("DEVICE_NOT_FOUND", "Failed to request device", e));
  }
}

/**
 * Open a HID device connection
 */
export async function openDevice(device: HIDDevice): Promise<Result<HIDDevice, DeviceError>> {
  try {
    if (!device.opened) {
      await device.open();
    }
    return Ok(device);
  } catch (e) {
    return Err(deviceError("DEVICE_OPEN_FAILED", "Failed to open device", e));
  }
}

/**
 * Send a packet to the device
 */
export async function sendPacket(
  device: HIDDevice,
  packet: Uint8Array
): Promise<Result<void, DeviceError>> {
  if (!device.opened) {
    return Err(deviceError("DEVICE_NOT_CONNECTED", "Device is not open"));
  }

  try {
    await device.sendReport(0, packet as BufferSource);
    return Ok(undefined);
  } catch (e) {
    return Err(deviceError("SEND_FAILED", "Failed to send packet", e));
  }
}

/**
 * Get the currently connected device (from store)
 */
export function getConnectedDevice(): Result<HIDDevice, DeviceError> {
  const state = getDeviceState();
  if (!state.device) {
    return Err(deviceError("DEVICE_NOT_CONNECTED", "No device connected"));
  }
  if (!state.device.opened) {
    return Err(deviceError("DEVICE_NOT_CONNECTED", "Device is not open"));
  }
  return Ok(state.device);
}

// =============================================================================
// LEGACY API (Backward Compatible)
// =============================================================================
// These functions use the old void/exception pattern for backward compatibility.

/**
 * Update connection button states (connect, disconnect, play/pause)
 */
function setConnectionButtonStates(connected: boolean): void {
  const connectBtn = document.getElementById("connectBtn") as HTMLButtonElement | null;
  const disconnectBtn = document.getElementById("disconnectBtn") as HTMLButtonElement | null;
  const playPauseBtn = document.getElementById("playPauseBtn") as HTMLButtonElement | null;

  if (connectBtn) connectBtn.disabled = connected;
  if (disconnectBtn) disconnectBtn.disabled = !connected;
  if (playPauseBtn) playPauseBtn.disabled = !connected;
}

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
    logError(error, "Error");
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
      logError(error, "Error");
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
    setConnectionButtonStates(true);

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
        syncDrummerToMidiOut();
      }

      // Slot grid is automatically loaded from Type 0x69 packet - no enumeration needed!
      // Check if grid was loaded
      if (state.enumerationState === "complete") {
        addOutput("Slot grid loaded from device (77 slots)", "SUCCESS");
      }
    }, 500);
  } catch (error) {
    logError(error, "Connection error");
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
    setConnectionButtonStates(false);

    updateStatus("not connected");
    clearDeviceInfo();

    // Stop MIDI clock if it was syncing (store reset above cleared RUNNING state)
    syncDrummerToMidiOut();
  } catch (error) {
    logError(error, "Disconnect error");
  }
}

// =============================================================================
// USB HOT-PLUG HANDLING
// =============================================================================

let hotplugInitialized = false;

/**
 * Cleanup after the device disappeared without a user-initiated disconnect
 * (cable unplugged, device powered off). The HIDDevice is already gone -
 * do NOT call close() on it.
 */
function handleUnexpectedDisconnect(device: HIDDevice): void {
  addOutput("Device unplugged", "WARN");

  device.removeEventListener("inputreport", handleInputReport);

  deviceStore.getState().setEnumerationState("idle");
  resetSlotGridBuffer();

  deviceStore.getState().setDevice(null);
  setConnectionButtonStates(false);

  updateStatus("not connected");
  clearDeviceInfo();

  // Stop MIDI clock if it was syncing (store reset above cleared RUNNING state)
  syncDrummerToMidiOut();
}

/**
 * Register navigator.hid connect/disconnect listeners:
 * - disconnect: clean up UI/state when OUR device is unplugged
 * - connect: auto-reconnect when a previously-permitted DRUMMER X2 is
 *   plugged back in and nothing else is connected
 *
 * Call once during app init (after WebHID support check).
 */
export function initHidHotplug(): void {
  if (hotplugInitialized || !navigator.hid) return;
  hotplugInitialized = true;

  navigator.hid.addEventListener("disconnect", (event: HIDConnectionEvent) => {
    const state = getDeviceState();
    if (state.device && event.device === state.device) {
      handleUnexpectedDisconnect(event.device);
    }
  });

  navigator.hid.addEventListener("connect", (event: HIDConnectionEvent) => {
    const state = getDeviceState();
    if (
      !state.device &&
      event.device.vendorId === DRUMMER_X2.vendorId &&
      event.device.productId === DRUMMER_X2.productId
    ) {
      addOutput("DRUMMER X2 plugged in - auto-connecting...", "INFO");
      void connectToDevice(event.device);
    }
  });
}

/**
 * Send connect request (Type 0x01) to the device
 */
async function sendConnectRequest(): Promise<Result<void, DeviceError>> {
  const deviceResult = getConnectedDevice();
  if (!deviceResult.ok) return deviceResult;

  const packet = createConnectPacket();
  const result = await sendPacket(deviceResult.value, packet);

  if (result.ok) {
    addOutput("Sent CONNECT request (Type 0x01)", "SENT");
  } else {
    logError(result.error, "Send error");
  }

  return result;
}

/**
 * Send state request (Type 0x02) to the device
 * Can be called after sending commands to read back actual device state
 */
export async function sendStateRequest(): Promise<Result<void, DeviceError>> {
  const deviceResult = getConnectedDevice();
  if (!deviceResult.ok) {
    // Silent fail for backward compatibility
    return deviceResult;
  }

  const packet = createStateRequestPacket();
  const result = await sendPacket(deviceResult.value, packet);

  if (result.ok) {
    addOutput("Sent STATE request (Type 0x02)", "SENT");
  } else {
    logError(result.error, "Send error");
  }

  return result;
}

/**
 * Send bank/slot change command (Type 0x03, Mode 0x91)
 * @param bank - Bank index (BankIndex or 0-10)
 * @param slot - Slot index (SlotIndex or 0-6)
 */
export async function sendBankSlotChange(
  bank: BankIndex | number,
  slot: SlotIndex | number
): Promise<Result<void, DeviceError>> {
  const deviceResult = getConnectedDevice();
  if (!deviceResult.ok) {
    addOutput("Device not connected", "ERROR");
    return deviceResult;
  }

  const packet = createBankSlotPacket(bank, slot);
  const result = await sendPacket(deviceResult.value, packet);

  if (result.ok) {
    addOutput(
      `Sent BANK/SLOT change: Bank ${Number(bank) + 1}, Slot ${Number(slot) + 1}`,
      "SENT"
    );

    // Debounce state request — rapid slot clicks coalesce into one state dump
    scheduleStateRequest(150);
  } else {
    logError(result.error, "Send error");
  }

  return result;
}

/**
 * Send pattern change command for current slot (Type 0x03, Mode 0x93)
 * @param genre - Genre index (GenreIndex or 0-10)
 * @param pattern - Pattern index (PatternIndex or 0-10)
 */
export async function sendPatternChange(
  genre: GenreIndex | number,
  pattern: PatternIndex | number
): Promise<Result<void, DeviceError>> {
  const deviceResult = getConnectedDevice();
  if (!deviceResult.ok) {
    addOutput("Device not connected", "ERROR");
    return deviceResult;
  }

  const packet = createGenrePatternPacket(genre, pattern);
  const result = await sendPacket(deviceResult.value, packet);

  if (result.ok) {
    addOutput(
      `Sent PATTERN change: Genre ${genre}, Pattern ${Number(pattern) + 1}`,
      "SENT"
    );
  } else {
    logError(result.error, "Send error");
  }

  return result;
}

/**
 * Send BPM change command (Type 0x03, Mode 0x96)
 * Updates store state and sends HID packet to device
 * @param bpmValue - BPM value (Bpm or 10-360)
 * @param fromMidiInput - If true, bypasses MIDI input control check (internal use)
 * @param skipStateRequest - If true, skips the state request after sending (prevents oscillation)
 */
export async function sendBpmChange(
  bpmValue: Bpm | number,
  fromMidiInput: boolean = false,
  skipStateRequest: boolean = false
): Promise<Result<void, DeviceError>> {
  const deviceResult = getConnectedDevice();
  if (!deviceResult.ok) return deviceResult;

  // Block manual BPM changes when MIDI input is controlling (unless called from MIDI input)
  if (!fromMidiInput && isMidiInputControlling()) {
    addOutput("BPM change blocked: MIDI input is controlling tempo", "MIDI_WARN");
    return Err(deviceError("MIDI_INPUT_CONTROLLING", "MIDI input is controlling tempo"));
  }

  const clampedBpm = Math.max(MIN_BPM, Math.min(MAX_BPM, Math.round(bpmValue)));

  // Update store immediately for responsive UI
  deviceStore.getState().setTargetBpm(clampedBpm);

  const packet = createBpmPacket(clampedBpm);
  const result = await sendPacket(deviceResult.value, packet);

  if (result.ok && !skipStateRequest) {
    // Debounced state request — a tempo-knob drag fires dozens of BPM
    // commands; only the last one needs a state read-back. (An immediate
    // request per command flooded the device with dump bursts.)
    scheduleStateRequest(250);
  } else if (!result.ok) {
    console.error("BPM send error:", result.error);
  }

  return result;
}

/**
 * Send play command (Type 0x02, Mode 0x92, Byte5=0x01)
 * @param fromMidiInput - If true, bypasses MIDI input control check (internal use)
 */
export async function sendPlayCommand(fromMidiInput: boolean = false): Promise<Result<void, DeviceError>> {
  const deviceResult = getConnectedDevice();
  if (!deviceResult.ok) {
    addOutput("Device not connected", "ERROR");
    return deviceResult;
  }

  // Block manual play when MIDI input is controlling (unless called from MIDI input)
  if (!fromMidiInput && isMidiInputControlling()) {
    addOutput("Play blocked: MIDI input is controlling transport", "MIDI_WARN");
    return Err(deviceError("MIDI_INPUT_CONTROLLING", "MIDI input is controlling transport"));
  }

  const packet = createPlayPacket();
  const result = await sendPacket(deviceResult.value, packet);

  if (result.ok) {
    addOutput("Sent PLAY command", "SENT");
    deviceStore.getState().setIsPlaying(true);
  } else {
    logError(result.error, "Send error");
  }

  return result;
}

/**
 * Send stop command (Type 0x02, Mode 0x92, Byte5=0x00)
 * @param fromMidiInput - If true, bypasses MIDI input control check (internal use)
 */
export async function sendStopCommand(fromMidiInput: boolean = false): Promise<Result<void, DeviceError>> {
  const deviceResult = getConnectedDevice();
  if (!deviceResult.ok) {
    addOutput("Device not connected", "ERROR");
    return deviceResult;
  }

  // Block manual stop when MIDI input is controlling (unless called from MIDI input)
  if (!fromMidiInput && isMidiInputControlling()) {
    addOutput("Stop blocked: MIDI input is controlling transport", "MIDI_WARN");
    return Err(deviceError("MIDI_INPUT_CONTROLLING", "MIDI input is controlling transport"));
  }

  const packet = createStopPacket();
  const result = await sendPacket(deviceResult.value, packet);

  if (result.ok) {
    addOutput("Sent STOP command", "SENT");
    deviceStore.getState().setIsPlaying(false);
  } else {
    logError(result.error, "Send error");
  }

  return result;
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
