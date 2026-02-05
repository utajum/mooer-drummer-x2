// MOOER DRUMMER X2 - Tempo Mode Control (Global vs Parts)
// Handles tempo mode switching and save commands
//
// CONFIRMED: Tempo mode uses Type 0x02, Mode 0x9A (same packet for read/write!)
// Set Global: AA 55 02 00 9A 00 E5 B7
// Set Parts:  AA 55 02 00 9A 01 F5 96
//
// CONFIRMED: Save command uses Type 0x01, Mode 0x9C (stateless, fixed packet)
// Save:       AA 55 01 00 9C 8A FA 00 00...

import { deviceStore, getDeviceState, subscribeDevice, type TempoMode } from "../stores/deviceStore";
import { addOutput } from "./uiHelpers";
import { sendStateRequest } from "./deviceCommunication";

// Pre-calculated packets with verified CRC (CRC-16/GENIBUS over [0x02, 0x00, 0x9A, mode])
const TEMPO_MODE_PACKETS = {
  global: new Uint8Array([0xAA, 0x55, 0x02, 0x00, 0x9A, 0x00, 0xE5, 0xB7]),
  parts: new Uint8Array([0xAA, 0x55, 0x02, 0x00, 0x9A, 0x01, 0xF5, 0x96]),
} as const;

// Pre-calculated SAVE packet with verified CRC (CRC-16/GENIBUS over [0x01, 0x00, 0x9C])
// CRC result: 0xFA8A → bytes 0x8A, 0xFA (little-endian)
const SAVE_PACKET_HEADER = new Uint8Array([0xAA, 0x55, 0x01, 0x00, 0x9C, 0x8A, 0xFA]);

/**
 * Send a tempo mode change command to the device (Global or Parts)
 * 
 * Uses Type 0x02, Mode 0x9A packet - same format as status response.
 * The device uses a "write-to-read" pattern where sending the status
 * packet with a value actually SETS that value.
 */
export async function sendTempoModeCommand(mode: TempoMode): Promise<void> {
  const state = getDeviceState();
  if (!state.device || !state.device.opened) {
    addOutput("Device not connected", "ERROR");
    return;
  }

  try {
    // Get the pre-calculated packet for this mode
    const headerBytes = TEMPO_MODE_PACKETS[mode];
    
    // Create 64-byte packet (header + padding)
    const packet = new Uint8Array(64);
    packet.set(headerBytes);
    // Rest is already zeros (padding)
    
    await state.device.sendReport(0, packet as BufferSource);
    
    addOutput(
      `Sent tempo mode: ${mode.toUpperCase()} (Type 0x02 Mode 0x9A)`,
      "SETTINGS_CHANGE",
      packet
    );
    
    // Optimistically update store so UI responds immediately
    // Device response will confirm (packetHandlers.ts also calls setTempoMode on 0x9A response)
    deviceStore.getState().setTempoMode(mode);
  } catch (err) {
    console.error("Tempo mode send error:", err);
    addOutput(`Tempo mode change failed: ${err}`, "ERROR");
  }
}

/**
 * Send a save command to persist current slot settings to device memory
 * 
 * CONFIRMED: Save command is Type 0x01, Mode 0x9C with fixed CRC 0xFA8A
 * Packet: AA 55 01 00 9C 8A FA 00 00... (64 bytes)
 * 
 * This command is STATELESS - the same packet is sent every time.
 * It saves ALL pending changes for the currently selected slot.
 * 
 * After saving, we request the device state to confirm the save
 * and update our store with the device's actual state (source of truth).
 */
export async function sendSaveCommand(): Promise<void> {
  const state = getDeviceState();
  if (!state.device || !state.device.opened) {
    addOutput("Device not connected", "ERROR");
    return;
  }

  try {
    // Create 64-byte packet with pre-calculated header (includes CRC)
    const packet = new Uint8Array(64);
    packet.set(SAVE_PACKET_HEADER);
    // Rest is already zeros (padding)
    
    await state.device.sendReport(0, packet as BufferSource);
    
    addOutput(
      `Saved current slot settings (Type 0x01 Mode 0x9C)`,
      "SETTINGS_CHANGE",
      packet
    );
    
    // Wait briefly for device to process the save
    await new Promise(resolve => setTimeout(resolve, 200));
    
    // Request device state to confirm save and update store with device's actual state
    addOutput("Requesting device state to confirm save...", "INFO");
    await sendStateRequest();
    
  } catch (err) {
    console.error("Save command error:", err);
    addOutput(`Save command failed: ${err}`, "ERROR");
  }
}

/**
 * Toggle between Global and Parts tempo modes
 */
export async function toggleTempoMode(): Promise<void> {
  const state = getDeviceState();
  const newMode: TempoMode = state.tempoMode === "global" ? "parts" : "global";
  await sendTempoModeCommand(newMode);
}

/**
 * Initialize UI elements and attach event handlers
 */
export function initTempoModeControl(): void {
  const toggleBtn = document.getElementById("tempoModeToggleBtn") as HTMLButtonElement;

  if (toggleBtn) {
    toggleBtn.addEventListener("click", () => toggleTempoMode());
  }

  // Set initial button state based on current device connection
  const state = getDeviceState();
  const isConnected = state.device && state.device.opened;
  if (toggleBtn) toggleBtn.disabled = !isConnected;
}

/**
 * Subscribe to device store and update UI
 */
export function subscribeTempoModeControl(): void {
  subscribeDevice((state, prevState) => {
    // Update tempo mode display
    if (state.tempoMode !== prevState.tempoMode) {
      const modeDisplay = document.getElementById("tempoModeDisplay");
      if (modeDisplay) {
        // Capitalize for display: "global" -> "Global"
        const displayText = state.tempoMode.charAt(0).toUpperCase() + state.tempoMode.slice(1);
        modeDisplay.textContent = displayText;
        modeDisplay.className = state.tempoMode === "global" 
          ? "tempo-mode-value mode-global" 
          : "tempo-mode-value mode-parts";
      }
    }

    // Enable/disable toggle button based on connection
    if (state.device !== prevState.device || state.connectionComplete !== prevState.connectionComplete) {
      const toggleBtn = document.getElementById("tempoModeToggleBtn") as HTMLButtonElement;
      
      const isConnected = state.device && state.device.opened;
      if (toggleBtn) toggleBtn.disabled = !isConnected;
    }
  });
}
