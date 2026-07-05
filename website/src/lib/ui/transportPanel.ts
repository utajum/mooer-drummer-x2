// MOOER DRUMMER X2 - Transport Control Panel
// Handles the Song Grid UI with banks and slots

import {
  deviceStore,
  getDeviceState,
  type SlotInfo,
  type DeviceStateSnapshot,
} from "../../stores/deviceStore";
import { NUM_BANKS, NUM_SLOTS } from "../protocol/constants";
import {
  sendBankSlotChange,
  sendBpmChange,
  sendPatternChange,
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
 * DERIVED DISPLAY PATTERN: Get the display name for a slot cell.
 * 
 * Two data sources, one derivation:
 * - Playing slot during playback → show the AUDIBLE snapshot
 *   (playingGenreName/playingPatternNum - what is actually sounding)
 * - All other slots → show SAVED data from slotGrid
 * 
 * The audible snapshot - NOT currentGenre/currentPattern - is used because
 * during a pending transition the 0x93 echo updates live state to the QUEUED
 * pattern while the old one keeps sounding until the beat wraps. Using live
 * state made the playing card flash the next pattern's name.
 */
function getSlotDisplayName(bank: number, slot: number, state: DeviceStateSnapshot): string {
  // Playing slot during playback → show what is audibly sounding
  if (
    state.isPlaying &&
    bank === state.playingBank &&
    slot === state.playingSlot &&
    state.playingGenreName
  ) {
    return formatPatternName(state.playingGenreName, state.playingPatternNum ?? 0);
  }
  // All other slots → show SAVED data from grid
  const info = state.slotGrid[bank]?.[slot];
  if (info?.isLoaded) {
    return formatPatternName(info.genreName, info.patternNum);
  }
  return "_00";
}

/**
 * Update a single slot's pattern name from derived state
 */
function renderSlotName(bank: number, slot: number, state: DeviceStateSnapshot): void {
  const patternEl = document.getElementById(`slot-pattern-${bank}-${slot}`);
  if (patternEl) {
    patternEl.textContent = getSlotDisplayName(bank, slot, state);
  }
}

/**
 * Handle bank number click
 * 
 * During playback: Use Genre/Pattern (0x93) for seamless transition (no audible gap)
 * When stopped: Use Bank/Slot (0x91) to set the position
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
    if (state.isPlaying) {
      // During playback: use Genre/Pattern (0x93) for seamless switch
      const slotInfo = state.slotGrid[bankIdx]?.[slotIdx];
      if (slotInfo && slotInfo.genreNum >= 0 && slotInfo.patternNum >= 0) {
        addOutput(`Seamless switch to ${slotInfo.genreName} Pat-${slotInfo.patternNum + 1}`, "INFO");
        sendPatternChange(slotInfo.genreNum, slotInfo.patternNum);
        // In Parts mode, also send the per-slot BPM (each slot has its own tempo)
        if (state.tempoMode === "parts" && slotInfo.tempo > 0) {
          sendBpmChange(slotInfo.tempo, false, true); // skipStateRequest to avoid state dump during playback
        }
        // Queue as pending — beat-jump detection will complete the transition
        const isDifferentFromProgress =
          bankIdx !== state.progressBank || slotIdx !== state.progressSlot;
        if (isDifferentFromProgress) {
          deviceStore.getState().setPendingPlayingBankSlot(bankIdx, slotIdx);
        }
      } else {
        // Slot info not loaded — fall back to Bank/Slot (0x91)
        sendBankSlotChange(bankIdx, slotIdx);
      }
    } else {
      // When stopped: use Bank/Slot (0x91) to set position
      sendBankSlotChange(bankIdx, slotIdx);
    }
  }

  // Update UI
  updateBankSelection(bankIdx);
}

/**
 * Handle slot click
 * 
 * During playback: Use Genre/Pattern (0x93) for seamless transition (no audible gap)
 * When stopped: Use Bank/Slot (0x91) to set the position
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
    if (state.isPlaying) {
      // During playback: use Genre/Pattern (0x93) for seamless switch
      const slotInfo = state.slotGrid[bankIdx]?.[slotIdx];
      if (slotInfo && slotInfo.genreNum >= 0 && slotInfo.patternNum >= 0) {
        addOutput(`Seamless switch to ${slotInfo.genreName} Pat-${slotInfo.patternNum + 1}`, "INFO");
        sendPatternChange(slotInfo.genreNum, slotInfo.patternNum);
        // In Parts mode, also send the per-slot BPM (each slot has its own tempo)
        if (state.tempoMode === "parts" && slotInfo.tempo > 0) {
          sendBpmChange(slotInfo.tempo, false, true); // skipStateRequest to avoid state dump during playback
        }
        // Queue as pending — beat-jump detection will complete the transition
        const isDifferentFromProgress =
          bankIdx !== state.progressBank || slotIdx !== state.progressSlot;
        if (isDifferentFromProgress) {
          deviceStore.getState().setPendingPlayingBankSlot(bankIdx, slotIdx);
        }
      } else {
        // Slot info not loaded — fall back to Bank/Slot (0x91)
        sendBankSlotChange(bankIdx, slotIdx);
      }
    } else {
      // When stopped: use Bank/Slot (0x91) to set position
      sendBankSlotChange(bankIdx, slotIdx);
    }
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
 * Update queued slot display (shows which slot will play next)
 * 
 * Logic: Show "queued" indicator when:
 * - Slot has a pendingPlayingBank/Slot set (it's queued to play next)
 * - OR: Slot is selected, has no progress bar, and global status is playing
 *   (user clicked it but it hasn't started yet)
 */
export function updateQueuedSlot(
  bankIdx: number | null,
  slotIdx: number | null,
  prevBankIdx?: number | null,
  prevSlotIdx?: number | null
): void {
  // Remove queued state from previous slot
  if (
    prevBankIdx !== undefined &&
    prevSlotIdx !== undefined &&
    prevBankIdx !== null &&
    prevSlotIdx !== null
  ) {
    const prevSlot = document.querySelector(
      `.slot[data-bank="${prevBankIdx}"][data-slot="${prevSlotIdx}"]`
    );
    if (prevSlot) {
      prevSlot.classList.remove("queued");
    }
  }

  // Remove queued state from all slots (in case of any stale state)
  const allSlots = document.querySelectorAll(".slot.queued");
  allSlots.forEach((el) => el.classList.remove("queued"));

  // Add queued state to the new pending slot
  if (bankIdx !== null && slotIdx !== null) {
    const slot = document.querySelector(
      `.slot[data-bank="${bankIdx}"][data-slot="${slotIdx}"]`
    );
    if (slot) {
      slot.classList.add("queued");
    }
  }
}

/**
 * Update slot info display for a single slot (all fields including pattern name)
 * Used only during initial grid creation (createSlotElement) where saved data is correct.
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
 * Update only non-pattern properties (timeSig, barLength) from slotGrid data.
 * Pattern name is ALWAYS rendered via renderSlotName() / getSlotDisplayName()
 * to respect the live-vs-saved derivation during playback.
 */
function updateSlotProperties(
  bankIdx: number,
  slotIdx: number,
  info: SlotInfo
): void {
  const timeSigEl = document.getElementById(
    `slot-timesig-${bankIdx}-${slotIdx}`
  );
  const barLengthEl = document.getElementById(
    `slot-barlength-${bankIdx}-${slotIdx}`
  );

  if (timeSigEl) {
    timeSigEl.textContent = info.timeSig;
  }
  if (barLengthEl) {
    barLengthEl.textContent = formatBarLength(info.barLength);
  }
}

/**
 * Update ALL slot displays from the slot grid
 * Called when the full grid is loaded from Type 0x69 packet.
 * Uses derived renderSlotName() for pattern names (respects live vs saved).
 */
export function updateAllSlotDisplays(): void {
  const state = getDeviceState();

  let updatedCount = 0;
  for (let bankIdx = 0; bankIdx < NUM_BANKS; bankIdx++) {
    for (let slotIdx = 0; slotIdx < NUM_SLOTS; slotIdx++) {
      const info = state.slotGrid[bankIdx]?.[slotIdx];
      if (info?.isLoaded) {
        renderSlotName(bankIdx, slotIdx, state);
        updateSlotProperties(bankIdx, slotIdx, info);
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

/**
 * Handle selected slot change - update UI
 */
function handleSelectedSlotChange(state: DeviceStateSnapshot): void {
  if (state.selectedBank !== null && state.selectedSlot !== null) {
    updateSlotSelection(state.selectedBank, state.selectedSlot);
  }
}

/**
 * Handle playing slot change - update UI with progress bar clearing
 */
function handlePlayingSlotChange(
  state: DeviceStateSnapshot,
  prevState: DeviceStateSnapshot
): void {
  updatePlayingSlot(
    state.playingBank,
    state.playingSlot,
    prevState.playingBank,
    prevState.playingSlot
  );
}

/**
 * Handle progress value change - update the progress bar on the progress slot
 */
function handleProgressChange(state: DeviceStateSnapshot): void {
  // Clear all progress bars first
  clearAllProgressBars();
  
  // Show progress bar on the progress slot
  if (state.progressBank !== null && state.progressSlot !== null) {
    updateSlotProgress(state.progressBank, state.progressSlot, state.progressValue);
  }
}

/**
 * Clear all slot progress bars
 */
function clearAllProgressBars(): void {
  const allProgressFills = document.querySelectorAll(".slot-progress-fill");
  allProgressFills.forEach((el) => {
    (el as HTMLElement).style.width = "0%";
  });
}

/**
 * Handle pending slot change - update queued visual indicator
 */
function handlePendingSlotChange(
  state: DeviceStateSnapshot,
  prevState: DeviceStateSnapshot
): void {
  updateQueuedSlot(
    state.pendingPlayingBank,
    state.pendingPlayingSlot,
    prevState.pendingPlayingBank,
    prevState.pendingPlayingSlot
  );
}

/**
 * Handle playback state change - just update the play button
 * 
 * NOTE: All playing/progress state changes are handled in packetHandlers.ts
 * This function only updates the UI button state
 */
function handlePlaybackStateChange(
  state: DeviceStateSnapshot,
  _prevState: DeviceStateSnapshot
): boolean {
  updatePlayButton(state.isPlaying);
  return false;
}

/**
 * Handle device bank/slot change - sync to selected state
 * Returns true if state was mutated (caller should set isUpdating flag)
 */
function handleDeviceBankSlotChange(state: DeviceStateSnapshot): boolean {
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
 * Handle slot grid info change - update changed slot displays
 * Uses derived renderSlotName() for pattern name (respects live vs saved),
 * and updateSlotProperties() for timeSig/barLength (always from slotGrid).
 */
function handleSlotGridChange(newGrid: SlotInfo[][], prevGrid: SlotInfo[][]): void {
  const state = getDeviceState();
  for (let bank = 0; bank < newGrid.length; bank++) {
    if (newGrid[bank] !== prevGrid[bank]) {
      for (let slot = 0; slot < newGrid[bank].length; slot++) {
        if (newGrid[bank][slot] !== prevGrid[bank]?.[slot]) {
          const info = newGrid[bank][slot];
          if (info) {
            renderSlotName(bank, slot, state);
            updateSlotProperties(bank, slot, info);
          }
        }
      }
    }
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

    // Check playing slot change (green indicator)
    const playingSlotChanged =
      state.playingBank !== prevState.playingBank ||
      state.playingSlot !== prevState.playingSlot;
    if (playingSlotChanged) {
      handlePlayingSlotChange(state, prevState);
    }

    // Check pending (queued) slot change (yellow indicator)
    const pendingSlotChanged =
      state.pendingPlayingBank !== prevState.pendingPlayingBank ||
      state.pendingPlayingSlot !== prevState.pendingPlayingSlot;
    if (pendingSlotChanged) {
      handlePendingSlotChange(state, prevState);
    }

    // Check progress change — update slot progress bar
    const progressChanged =
      state.progressBank !== prevState.progressBank ||
      state.progressSlot !== prevState.progressSlot ||
      state.progressValue !== prevState.progressValue;
    if (progressChanged) {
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
      handleSlotGridChange(state.slotGrid, prevState.slotGrid);
    }

    // DERIVED DISPLAY PATTERN: Re-render slot names from derived state.
    // Playing slot shows the AUDIBLE snapshot, all others show SAVED (slotGrid).

    // Audible pattern changed → re-render the playing slot's name
    // (snapshot only changes on fresh start, pedal knob change, or wrap -
    // NOT on 0x93 echoes for queued transitions, so no name flash)
    if (
      state.playingGenreNum !== prevState.playingGenreNum ||
      state.playingPatternNum !== prevState.playingPatternNum ||
      state.playingGenreName !== prevState.playingGenreName
    ) {
      if (state.playingBank !== null && state.playingSlot !== null) {
        renderSlotName(state.playingBank, state.playingSlot, state);
      }
    }

    // Playing slot changed → re-render BOTH old and new
    // Old slot reverts to saved data, new slot shows live data
    if (playingSlotChanged) {
      if (prevState.playingBank !== null && prevState.playingSlot !== null) {
        renderSlotName(prevState.playingBank, prevState.playingSlot, state);
      }
      if (state.playingBank !== null && state.playingSlot !== null) {
        renderSlotName(state.playingBank, state.playingSlot, state);
      }
    }

    // Playback stopped → revert previously playing slot to saved data
    if (!state.isPlaying && prevState.isPlaying) {
      if (prevState.playingBank !== null && prevState.playingSlot !== null) {
        renderSlotName(prevState.playingBank, prevState.playingSlot, state);
      }
    }

    prevState = { ...state };
  });
}
