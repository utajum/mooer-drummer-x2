// MOOER DRUMMER X2 - Transport Control Panel
// Handles the Song Grid UI with banks and slots

import { deviceStore, getDeviceState } from "../../stores/deviceStore";
import type { SlotInfo } from "../../stores/deviceStore";
import { NUM_BANKS, NUM_SLOTS } from "../protocol/constants";
import {
  sendBankSlotChange,
  sendPlayCommand,
  sendStopCommand,
} from "../device/deviceCommunication";
import { addOutput } from "./log";

/**
 * Initialize the transport panel UI
 * Creates the bank grid with 7 banks x 7 slots
 */
export function initTransportPanel(): void {
  const bankGrid = document.getElementById("bankGrid");
  if (!bankGrid) return;

  // Clear existing content
  bankGrid.innerHTML = "";

  const state = getDeviceState();

  // Create 7 bank rows
  for (let bankIdx = 0; bankIdx < NUM_BANKS; bankIdx++) {
    const bankRow = document.createElement("div");
    bankRow.className = "bank-row";
    bankRow.dataset.bank = String(bankIdx);

    // Bank number indicator
    const bankNumber = document.createElement("div");
    bankNumber.className = "bank-number";
    if (state.currentBank === bankIdx || state.selectedBank === bankIdx) {
      bankNumber.classList.add("active");
    }
    bankNumber.textContent = String(bankIdx + 1);
    bankNumber.dataset.bank = String(bankIdx);
    bankNumber.addEventListener("click", handleBankClick);
    bankRow.appendChild(bankNumber);

    // Slots container
    const slotsContainer = document.createElement("div");
    slotsContainer.className = "slots-container";

    // Create 7 slots per bank
    for (let slotIdx = 0; slotIdx < NUM_SLOTS; slotIdx++) {
      const slot = createSlotElement(
        bankIdx,
        slotIdx,
        state.slotGrid[bankIdx][slotIdx]
      );

      // Check if this slot is selected or playing
      if (state.selectedBank === bankIdx && state.selectedSlot === slotIdx) {
        slot.classList.add("selected");
      }
      if (state.playingBank === bankIdx && state.playingSlot === slotIdx) {
        slot.classList.add("playing");
      }

      slotsContainer.appendChild(slot);
    }

    bankRow.appendChild(slotsContainer);
    bankGrid.appendChild(bankRow);
  }
}

/**
 * Create a slot element with all its children
 */
function createSlotElement(
  bankIdx: number,
  slotIdx: number,
  info: SlotInfo
): HTMLElement {
  const slot = document.createElement("div");
  slot.className = "slot";
  slot.dataset.bank = String(bankIdx);
  slot.dataset.slot = String(slotIdx);

  // Slot number
  const slotNumber = document.createElement("div");
  slotNumber.className = "slot-number";
  slotNumber.textContent = String(slotIdx + 1);
  slot.appendChild(slotNumber);

  // Progress background (for playing animation)
  const progressBg = document.createElement("div");
  progressBg.className = "slot-progress-bg";

  const progressFill = document.createElement("div");
  progressFill.className = "slot-progress-fill";
  progressFill.id = `progress-${bankIdx}-${slotIdx}`;
  progressBg.appendChild(progressFill);
  slot.appendChild(progressBg);

  // Play icon (shown when playing)
  const playIcon = document.createElement("div");
  playIcon.className = "slot-play-icon";
  playIcon.innerHTML = "&#9208;"; // Pause symbol (will show when playing)
  slot.appendChild(playIcon);

  // Pattern name - top center
  const patternName = document.createElement("div");
  patternName.className = "slot-pattern";
  patternName.id = `slot-pattern-${bankIdx}-${slotIdx}`;
  patternName.textContent = formatPatternName(info.genreName, info.patternNum);
  slot.appendChild(patternName);

  // Time signature - bottom left
  const timeSig = document.createElement("div");
  timeSig.className = "slot-timesig";
  timeSig.id = `slot-timesig-${bankIdx}-${slotIdx}`;
  timeSig.textContent = info.timeSig;
  slot.appendChild(timeSig);

  // Bar length - bottom right in box
  const barLength = document.createElement("div");
  barLength.className = "slot-barlength";
  barLength.id = `slot-barlength-${bankIdx}-${slotIdx}`;
  barLength.textContent = formatBarLength(info.barLength);
  slot.appendChild(barLength);

  // Click handler
  slot.addEventListener("click", handleSlotClick);

  return slot;
}

/**
 * Format pattern name like "ROCK_02"
 */
function formatPatternName(genreName: string, patternNum: number): string {
  const shortName = genreName.toUpperCase().substring(0, 6);
  const patternStr = String(patternNum + 1).padStart(2, "0");
  return `${shortName}_${patternStr}`;
}

/**
 * Format bar length like "4 Bars" for 4 bars
 */
function formatBarLength(barLength: number): string {
  if (barLength <= 0) return "? Bars";
  if (barLength === 1) return "1 Bar";
  return `${barLength} Bars`;
}

/**
 * Handle bank number click
 */
function handleBankClick(event: Event): void {
  const target = event.currentTarget as HTMLElement;
  const bankIdx = Number.parseInt(target.dataset.bank || "0", 10);

  const state = getDeviceState();

  // Select this bank, keep current slot or default to slot 0
  const slotIdx = state.selectedSlot ?? 0;

  addOutput(`Selecting Bank ${bankIdx + 1}, Slot ${slotIdx + 1}`, "INFO");

  // Update store
  deviceStore.getState().setSelectedBankSlot(bankIdx, slotIdx);

  // Send command to device if connected
  if (state.device?.opened) {
    sendBankSlotChange(bankIdx, slotIdx);
  }

  // Update UI
  updateBankSelection(bankIdx);
}

/**
 * Handle slot click
 */
function handleSlotClick(event: Event): void {
  const target = event.currentTarget as HTMLElement;
  const bankIdx = Number.parseInt(target.dataset.bank || "0", 10);
  const slotIdx = Number.parseInt(target.dataset.slot || "0", 10);

  const state = getDeviceState();

  addOutput(`Selecting Bank ${bankIdx + 1}, Slot ${slotIdx + 1}`, "INFO");

  // Update store
  deviceStore.getState().setSelectedBankSlot(bankIdx, slotIdx);

  // Send command to device if connected
  if (state.device?.opened) {
    sendBankSlotChange(bankIdx, slotIdx);
  }

  // Update UI
  updateSlotSelection(bankIdx, slotIdx);
}

/**
 * Update bank number highlighting
 */
export function updateBankSelection(activeBankIdx: number): void {
  const bankNumbers = document.querySelectorAll(".bank-number");
  bankNumbers.forEach((el) => {
    const bankEl = el as HTMLElement;
    const bankIdx = Number.parseInt(bankEl.dataset.bank || "-1", 10);
    if (bankIdx === activeBankIdx) {
      bankEl.classList.add("active");
    } else {
      bankEl.classList.remove("active");
    }
  });
}

/**
 * Update slot selection highlighting
 */
export function updateSlotSelection(bankIdx: number, slotIdx: number): void {
  // Remove selection from all slots
  const allSlots = document.querySelectorAll(".slot");
  allSlots.forEach((el) => el.classList.remove("selected"));

  // Add selection to the clicked slot
  const slot = document.querySelector(
    `.slot[data-bank="${bankIdx}"][data-slot="${slotIdx}"]`
  );
  if (slot) {
    slot.classList.add("selected");
  }

  // Update bank selection too
  updateBankSelection(bankIdx);
}

/**
 * Clear progress bar for a specific slot
 */
export function clearSlotProgress(bankIdx: number, slotIdx: number): void {
  const progressFill = document.getElementById(
    `progress-${bankIdx}-${slotIdx}`
  );
  if (progressFill) {
    progressFill.style.width = "0%";
  }
}

/**
 * Update playing slot display
 */
export function updatePlayingSlot(
  bankIdx: number | null,
  slotIdx: number | null,
  prevBankIdx?: number | null,
  prevSlotIdx?: number | null
): void {
  // Clear progress from previous playing slot
  if (
    prevBankIdx !== undefined &&
    prevSlotIdx !== undefined &&
    prevBankIdx !== null &&
    prevSlotIdx !== null
  ) {
    clearSlotProgress(prevBankIdx, prevSlotIdx);
  }

  // Remove playing state from all slots
  const allSlots = document.querySelectorAll(".slot");
  allSlots.forEach((el) => el.classList.remove("playing"));

  // Add playing state to the current slot
  if (bankIdx !== null && slotIdx !== null) {
    const slot = document.querySelector(
      `.slot[data-bank="${bankIdx}"][data-slot="${slotIdx}"]`
    );
    if (slot) {
      slot.classList.add("playing");
    }
  }
}

/**
 * Update progress bar for playing slot
 */
export function updateSlotProgress(
  bankIdx: number,
  slotIdx: number,
  progress: number
): void {
  const progressFill = document.getElementById(
    `progress-${bankIdx}-${slotIdx}`
  );
  if (progressFill) {
    progressFill.style.width = `${progress}%`;
  }
}

/**
 * Update slot info display for a single slot
 */
export function updateSlotInfo(
  bankIdx: number,
  slotIdx: number,
  info: SlotInfo
): void {
  const patternEl = document.getElementById(
    `slot-pattern-${bankIdx}-${slotIdx}`
  );
  const timeSigEl = document.getElementById(
    `slot-timesig-${bankIdx}-${slotIdx}`
  );
  const barLengthEl = document.getElementById(
    `slot-barlength-${bankIdx}-${slotIdx}`
  );

  if (patternEl) {
    patternEl.textContent = formatPatternName(info.genreName, info.patternNum);
  }
  if (timeSigEl) {
    timeSigEl.textContent = info.timeSig;
  }
  if (barLengthEl) {
    barLengthEl.textContent = formatBarLength(info.barLength);
  }
}

/**
 * Update ALL slot displays from the slot grid
 * Called when the full grid is loaded from Type 0x69 packet
 */
export function updateAllSlotDisplays(): void {
  const state = getDeviceState();

  let updatedCount = 0;
  for (let bankIdx = 0; bankIdx < NUM_BANKS; bankIdx++) {
    for (let slotIdx = 0; slotIdx < NUM_SLOTS; slotIdx++) {
      const info = state.slotGrid[bankIdx]?.[slotIdx];
      if (info?.isLoaded) {
        updateSlotInfo(bankIdx, slotIdx, info);
        updatedCount++;
      }
    }
  }

  addOutput(`Updated ${updatedCount} slot displays from grid data`, "INFO");
}

/**
 * Handle play button click
 */
export function handlePlayButtonClick(): void {
  const state = getDeviceState();

  if (!state.device?.opened) {
    addOutput("Device not connected", "ERROR");
    return;
  }

  if (state.isPlaying) {
    // Stop playback
    addOutput("Stopping playback...", "INFO");
    sendStopCommand();
  } else {
    // Start playback
    addOutput("Starting playback...", "INFO");
    sendPlayCommand();
  }
}

/**
 * Update play button state
 */
export function updatePlayButton(isPlaying: boolean): void {
  const playBtn = document.getElementById("playPauseBtn");
  if (!playBtn) return;

  if (isPlaying) {
    playBtn.classList.add("playing");
    playBtn.innerHTML = "&#9724; STOP"; // Stop square
  } else {
    playBtn.classList.remove("playing");
    playBtn.innerHTML = "&#9654; PLAY"; // Play triangle
  }
}

type DeviceStateType = ReturnType<typeof getDeviceState>;

/**
 * Handle selected slot change - update UI
 */
function handleSelectedSlotChange(state: DeviceStateType): void {
  if (state.selectedBank !== null && state.selectedSlot !== null) {
    updateSlotSelection(state.selectedBank, state.selectedSlot);
  }
}

/**
 * Handle playing slot change - update UI with progress bar clearing
 */
function handlePlayingSlotChange(
  state: DeviceStateType,
  prevState: DeviceStateType
): void {
  updatePlayingSlot(
    state.playingBank,
    state.playingSlot,
    prevState.playingBank,
    prevState.playingSlot
  );
}

/**
 * Handle playing progress change - update progress bar
 */
function handleProgressChange(state: DeviceStateType): void {
  if (state.playingBank !== null && state.playingSlot !== null) {
    updateSlotProgress(
      state.playingBank,
      state.playingSlot,
      state.playingProgress
    );
  }
}

/**
 * Handle playback state change
 * Returns true if state was mutated (caller should set isUpdating flag)
 */
function handlePlaybackStateChange(
  state: DeviceStateType,
  prevState: DeviceStateType
): boolean {
  updatePlayButton(state.isPlaying);

  if (state.isPlaying) {
    // When playback starts, set the currently selected slot as playing
    if (state.selectedBank !== null && state.selectedSlot !== null) {
      deviceStore
        .getState()
        .setPlayingBankSlot(state.selectedBank, state.selectedSlot);
      return true;
    }
  } else if (prevState.playingBank !== null && prevState.playingSlot !== null) {
    // Clear progress when stopped
    updateSlotProgress(prevState.playingBank, prevState.playingSlot, 0);
  }
  return false;
}

/**
 * Handle device bank/slot change - sync to selected state
 * Returns true if state was mutated (caller should set isUpdating flag)
 */
function handleDeviceBankSlotChange(state: DeviceStateType): boolean {
  if (state.currentBank === null) return false;

  const slotIdx = state.currentSlot ?? 0;

  // Only update selection if it differs from current
  if (
    state.selectedBank !== state.currentBank ||
    state.selectedSlot !== slotIdx
  ) {
    deviceStore.getState().setSelectedBankSlot(state.currentBank, slotIdx);
    updateBankSelection(state.currentBank);
    return true;
  }

  updateBankSelection(state.currentBank);
  return false;
}

/**
 * Handle slot grid info change - update current slot display
 */
function handleSlotGridChange(state: DeviceStateType): void {
  if (state.currentBank === null || state.currentSlot === null) return;

  const info = state.slotGrid[state.currentBank]?.[state.currentSlot];
  if (info) {
    updateSlotInfo(state.currentBank, state.currentSlot, info);
  }
}

/**
 * Subscribe to store changes and update UI
 */
export function subscribeTransportPanel(): void {
  let prevState = getDeviceState();
  let isUpdating = false;

  deviceStore.subscribe((state) => {
    if (isUpdating) return;

    // Check selected slot change
    const selectedChanged =
      state.selectedBank !== prevState.selectedBank ||
      state.selectedSlot !== prevState.selectedSlot;
    if (selectedChanged) {
      handleSelectedSlotChange(state);
    }

    // Check playing slot change
    const playingSlotChanged =
      state.playingBank !== prevState.playingBank ||
      state.playingSlot !== prevState.playingSlot;
    if (playingSlotChanged) {
      handlePlayingSlotChange(state, prevState);
    }

    // Check progress change
    if (state.playingProgress !== prevState.playingProgress) {
      handleProgressChange(state);
    }

    // Check playback state change
    if (state.isPlaying !== prevState.isPlaying) {
      isUpdating = true;
      handlePlaybackStateChange(state, prevState);
      isUpdating = false;
    }

    // Check device bank/slot change
    const deviceBankSlotChanged =
      state.currentBank !== prevState.currentBank ||
      state.currentSlot !== prevState.currentSlot;
    if (deviceBankSlotChanged && state.currentBank !== null) {
      isUpdating = true;
      handleDeviceBankSlotChange(state);
      isUpdating = false;
    }

    // Check enumeration complete
    if (
      state.enumerationState === "complete" &&
      prevState.enumerationState !== "complete"
    ) {
      addOutput(
        `Slot grid enumeration complete, updating all displays...`,
        "INFO"
      );
      updateAllSlotDisplays();
    }

    // Check slot grid change
    if (state.slotGrid !== prevState.slotGrid) {
      handleSlotGridChange(state);
    }

    prevState = { ...state };
  });
}
