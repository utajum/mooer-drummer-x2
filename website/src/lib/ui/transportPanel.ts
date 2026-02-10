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
  sendPlayCommand,
  sendStopCommand,
} from "../device/deviceCommunication";
import { addOutput } from "./log";

// Transition timer configuration
const TRANSITION_TIMEOUT_MS = 5000; // Max time to wait before forcing switch
const TRANSITION_TICK_MS = 50; // How often to update progress during transition

// Transition timer state (module-level)
let transitionTimerId: number | null = null;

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
 * Handle progress value change - update the progress bar on the DISPLAY progress slot
 * 
 * KEY: We draw progress on displayProgressBank/Slot, NOT progressBank/Slot
 * - displayProgressBank/Slot stays on OLD slot during transitions
 * - progressBank/Slot may change during transitions but we don't draw there
 * - During transitions: local timer advances progress to 100%, then completeTransition() is called
 */
function handleProgressChange(state: DeviceStateSnapshot): void {
  // Clear all progress bars first
  clearAllProgressBars();
  
  // Show progress bar on the DISPLAY progress slot (not the tracking slot)
  if (state.displayProgressBank !== null && state.displayProgressSlot !== null) {
    // During transition, the local timer handles advancing the progress value
    // Here we just draw at whatever the current progressValue is
    updateSlotProgress(state.displayProgressBank, state.displayProgressSlot, state.progressValue);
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
 * Start the transition timer
 * This advances the progress bar locally until it reaches 100% or times out
 */
function startTransitionTimer(): void {
  // Clear any existing timer
  stopTransitionTimer();
  
  const state = getDeviceState();
  const startTime = state.transitionStartTime;
  const frozenProgress = state.transitionFrozenProgress;
  
  if (startTime === null) return;
  
  console.log(`[Progress] Starting transition timer (progress=${frozenProgress}%)`);
  
  // If progress is already at or near 100%, complete immediately
  if (frozenProgress >= 99.5) {
    console.log(`[Progress] Progress already at 100% - completing transition immediately`);
    deviceStore.getState().completeTransition();
    return;
  }
  
  // Calculate how much progress we need to advance (from frozen to 100%)
  const progressRemaining = 100 - frozenProgress;
  
  // Estimate time to complete based on BPM and pattern length
  // Default to 3 seconds if we can't calculate
  const bpm = state.currentBpm ?? 120;
  const barLength = state.currentBarLength ?? 4;
  const beatsPerBar = 4; // Assume 4/4 time signature
  const msPerBeat = 60000 / bpm;
  const msPerBar = msPerBeat * beatsPerBar;
  const msPerPattern = msPerBar * barLength;
  
  // Calculate how long the remaining progress should take
  // based on how much of the pattern is left
  const estimatedTimeToComplete = (progressRemaining / 100) * msPerPattern;
  // Ensure we have at least some time (minimum 100ms) to avoid divide-by-zero
  const timeToComplete = Math.max(100, Math.min(estimatedTimeToComplete, TRANSITION_TIMEOUT_MS));
  
  // Progress increment per tick
  const ticksNeeded = Math.max(1, timeToComplete / TRANSITION_TICK_MS);
  const progressPerTick = progressRemaining / ticksNeeded;
  
  let currentProgress = frozenProgress;
  
  transitionTimerId = window.setInterval(() => {
    const currentState = getDeviceState();
    
    // Check if transition was cancelled (e.g., playback stopped)
    if (currentState.transitionStartTime === null) {
      console.log(`[Progress] Transition cancelled`);
      stopTransitionTimer();
      return;
    }
    
    // Check for timeout
    const elapsed = Date.now() - startTime;
    if (elapsed >= TRANSITION_TIMEOUT_MS) {
      console.log(`[Progress] Transition timeout - forcing switch`);
      deviceStore.getState().completeTransition();
      stopTransitionTimer();
      return;
    }
    
    // Advance progress
    currentProgress = Math.min(currentProgress + progressPerTick, 100);
    
    // Update the progress bar directly on the DISPLAY slot (don't go through store to avoid loop)
    // displayProgressBank/Slot stays on the OLD slot during transition
    if (currentState.displayProgressBank !== null && currentState.displayProgressSlot !== null) {
      updateSlotProgress(currentState.displayProgressBank, currentState.displayProgressSlot, currentProgress);
    }
    
    // Check if we've reached 100%
    if (currentProgress >= 99.5) {
      console.log(`[Progress] Progress reached 100% - completing transition`);
      deviceStore.getState().completeTransition();
      stopTransitionTimer();
    }
  }, TRANSITION_TICK_MS);
}

/**
 * Stop the transition timer
 */
function stopTransitionTimer(): void {
  if (transitionTimerId !== null) {
    window.clearInterval(transitionTimerId);
    transitionTimerId = null;
  }
}

/**
 * Handle transition state change - start/stop the local timer
 */
function handleTransitionChange(
  state: DeviceStateSnapshot,
  prevState: DeviceStateSnapshot
): void {
  // Transition started
  if (state.transitionStartTime !== null && prevState.transitionStartTime === null) {
    startTransitionTimer();
  }
  
  // Transition ended (completed or cancelled)
  if (state.transitionStartTime === null && prevState.transitionStartTime !== null) {
    stopTransitionTimer();
  }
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
 * Handle slot grid info change - update current slot display
 */
function handleSlotGridChange(state: DeviceStateSnapshot): void {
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

    // Check transition state change (start/stop local timer)
    const transitionChanged =
      state.transitionStartTime !== prevState.transitionStartTime;
    if (transitionChanged) {
      handleTransitionChange(state, prevState);
    }

    // Check display progress change
    // We watch displayProgressBank/Slot and progressValue
    // NOTE: During transitions, the local timer handles progress display
    // so we skip store-driven progress updates
    const displayProgressChanged =
      state.displayProgressBank !== prevState.displayProgressBank ||
      state.displayProgressSlot !== prevState.displayProgressSlot ||
      state.progressValue !== prevState.progressValue;
    if (displayProgressChanged && state.transitionStartTime === null) {
      // Only update from store when NOT in transition
      handleProgressChange(state);
    }

    // Check playback state change
    if (state.isPlaying !== prevState.isPlaying) {
      isUpdating = true;
      handlePlaybackStateChange(state, prevState);
      isUpdating = false;
      
      // If playback stopped, make sure to stop transition timer
      if (!state.isPlaying) {
        stopTransitionTimer();
      }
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
