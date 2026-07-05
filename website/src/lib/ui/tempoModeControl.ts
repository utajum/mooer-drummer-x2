// MOOER DRUMMER X2 - Tempo Mode Control (Global vs Parts)
// Handles tempo mode switching and save commands
//
// CONFIRMED: Tempo mode uses Type 0x02, Mode 0x9A (same packet for read/write!)
// Set Global: AA 55 02 00 9A 00 E5 B7
// Set Parts:  AA 55 02 00 9A 01 F5 96
//
// CONFIRMED: Save command uses Type 0x01, Mode 0x9C (stateless, fixed packet)
// Save:       AA 55 01 00 9C 8A FA 00 00...

import {
  deviceStore,
  getDeviceState,
  subscribeDevice,
  type TempoMode,
} from "../../stores/deviceStore";
import { addOutput } from "./log";
import { sendStateRequest } from "../device/deviceCommunication";
import {
  resetSlotGridBuffer,
  armSaveVerification,
  clearSaveVerification,
  isSaveVerificationPending,
} from "../protocol/packetHandlers";

// Pre-calculated packets with verified CRC (CRC-16/GENIBUS over [0x02, 0x00, 0x9A, mode])
const TEMPO_MODE_PACKETS = {
  global: new Uint8Array([0xaa, 0x55, 0x02, 0x00, 0x9a, 0x00, 0xe5, 0xb7]),
  parts: new Uint8Array([0xaa, 0x55, 0x02, 0x00, 0x9a, 0x01, 0xf5, 0x96]),
} as const;

// Pre-calculated SAVE packet with verified CRC
// calculateCRC16([0x01, 0x00, 0x9C]) = 0x8AFA → bytes 0x8A, 0xFA
// (big-endian [crc_hi, crc_lo], consistent with all Type 0x03 commands)
const SAVE_PACKET_HEADER = new Uint8Array([
  0xaa, 0x55, 0x01, 0x00, 0x9c, 0x8a, 0xfa,
]);

// How long to wait for SAVE confirmation before marking it failed.
// Confirmation arrives as a Type 0x01 Mode 0x9C echo, OR via grid
// verification (post-save Type 0x69 dump matching the saved values) -
// the dump round-trip can take a couple of ~160ms bursts.
const SAVE_CONFIRM_TIMEOUT_MS = 3000;

// Delay before a second verification pass when the first grid dump does not
// yet reflect the saved values. Flash writes can lag the first post-save
// dump - a follow-up state request usually finds the persisted values.
const SAVE_RETRY_DELAY_MS = 800;

// Module-level save timers so rapid successive saves cancel their
// predecessors instead of layering stale timers on top of one another.
let saveConfirmTimer: ReturnType<typeof setTimeout> | null = null;
let saveRetryTimer: ReturnType<typeof setTimeout> | null = null;

function clearSaveTimers(): void {
  if (saveConfirmTimer) {
    clearTimeout(saveConfirmTimer);
    saveConfirmTimer = null;
  }
  if (saveRetryTimer) {
    clearTimeout(saveRetryTimer);
    saveRetryTimer = null;
  }
}

/**
 * Send a tempo mode change command to the device (Global or Parts)
 *
 * Uses Type 0x02, Mode 0x9A packet - same format as status response.
 * The device uses a "write-to-read" pattern where sending the status
 * packet with a value actually SETS that value.
 */
export async function sendTempoModeCommand(mode: TempoMode): Promise<void> {
  const state = getDeviceState();
  if (!state.device?.opened) {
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
 * CONFIRMED: Save command is Type 0x01, Mode 0x9C with CRC bytes 8A FA
 * Packet: AA 55 01 00 9C 8A FA 00 00... (64 bytes)
 *
 * This command is STATELESS - the same packet is sent every time.
 * It saves ALL pending changes for the DEVICE'S currently selected slot.
 *
 * IMPORTANT: During playback after a seamless slot switch (0x93-only path),
 * the device is still sitting on the OLD slot - the save persists there,
 * NOT to the slot shown as playing in the UI. We warn but send anyway.
 *
 * Save lifecycle (drives SAVE button feedback via saveStatus):
 *   saving -> saved  (device sends Type 0x03 Mode 0x9C confirmation)
 *   saving -> failed (no confirmation within timeout, or send error)
 *
 * After saving, the slot grid buffer is re-armed and a state request is sent
 * so the device's fresh Type 0x69 dump repopulates the grid - the UI then
 * shows exactly what the device actually persisted.
 */
export async function sendSaveCommand(): Promise<void> {
  const state = getDeviceState();
  if (!state.device?.opened) {
    addOutput("Device not connected", "ERROR");
    return;
  }

  // Seamless-switch mismatch: device's current slot != UI playing slot.
  // Per user decision: save anyway, but warn loudly about the real target.
  if (
    state.isPlaying &&
    state.playingBank !== null &&
    (state.playingBank !== state.currentBank ||
      state.playingSlot !== state.currentSlot)
  ) {
    const devBank = (state.currentBank ?? 0) + 1;
    const devSlot = (state.currentSlot ?? 0) + 1;
    const playBank = state.playingBank + 1;
    const playSlot = (state.playingSlot ?? 0) + 1;
    addOutput(
      `WARNING: Saving to Bank ${devBank} Slot ${devSlot} (device's current slot), ` +
        `NOT the playing Bank ${playBank} Slot ${playSlot}. ` +
        `Stop playback, select the slot, and save again to persist it.`,
      "WARN"
    );
  }

  try {
    // Cancel any timers from a still-in-flight previous save so its stale
    // timeout can't fail this new attempt (was: "SAVE not verified" logged
    // BEFORE "Requesting device state" on rapid saves)
    clearSaveTimers();

    deviceStore.getState().setSaveStatus("saving");

    // Create 64-byte packet with pre-calculated header (includes CRC)
    const packet = new Uint8Array(64);
    packet.set(SAVE_PACKET_HEADER);
    // Rest is already zeros (padding)

    await state.device.sendReport(0, packet as BufferSource);

    addOutput(
      `Sent SAVE command (Type 0x01 Mode 0x9C)`,
      "SETTINGS_CHANGE",
      packet
    );

    // Hard deadline: mark failed if neither an echo nor a matching dump
    // arrives before this fires
    saveConfirmTimer = setTimeout(() => {
      saveConfirmTimer = null;
      if (getDeviceState().saveStatus === "saving") {
        clearSaveVerification();
        deviceStore.getState().setSaveStatus("failed");
      }
    }, SAVE_CONFIRM_TIMEOUT_MS);

    // Wait briefly for device to process the save
    await new Promise((resolve) => setTimeout(resolve, 200));

    // Re-arm grid parsing so the post-save Type 0x69 dump repopulates the
    // grid with the device's actual persisted values (source of truth)
    resetSlotGridBuffer();

    // Snapshot the values this save should persist - the fresh grid dump
    // is compared against them to confirm the save
    armSaveVerification();

    // Request device state to confirm save and refresh the grid
    addOutput("Requesting device state to confirm save...", "INFO");
    await sendStateRequest();

    // Flash writes can lag the first dump - schedule a second verification
    // pass. Retries are consumed inside verifyPendingSave; here we just
    // trigger another dump when a save is still pending.
    saveRetryTimer = setTimeout(() => {
      saveRetryTimer = null;
      if (
        getDeviceState().saveStatus === "saving" &&
        isSaveVerificationPending()
      ) {
        resetSlotGridBuffer();
        void sendStateRequest();
      }
    }, SAVE_RETRY_DELAY_MS);
  } catch (err) {
    console.error("Save command error:", err);
    clearSaveVerification();
    clearSaveTimers();
    deviceStore.getState().setSaveStatus("failed");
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
  const toggleBtn = document.getElementById(
    "tempoModeToggleBtn"
  ) as HTMLButtonElement;

  if (toggleBtn) {
    toggleBtn.addEventListener("click", () => toggleTempoMode());
  }

  // Set initial button state based on current device connection
  const state = getDeviceState();
  const isConnected = state.device?.opened;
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
        const displayText =
          state.tempoMode.charAt(0).toUpperCase() + state.tempoMode.slice(1);
        modeDisplay.textContent = displayText;
        modeDisplay.className =
          state.tempoMode === "global"
            ? "tempo-mode-value mode-global"
            : "tempo-mode-value mode-parts";
      }
    }

    // Enable/disable toggle button based on connection
    if (
      state.device !== prevState.device ||
      state.connectionComplete !== prevState.connectionComplete
    ) {
      const toggleBtn = document.getElementById(
        "tempoModeToggleBtn"
      ) as HTMLButtonElement;

      const isConnected = state.device?.opened;
      if (toggleBtn) toggleBtn.disabled = !isConnected;
    }
  });
}
