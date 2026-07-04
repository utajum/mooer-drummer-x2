// MOOER DRUMMER X2 - Slot Control (Genre Dropdown + Pattern Buttons)
// Handles genre/pattern selection for the current slot

import {
  deviceStore,
  getDeviceState,
  subscribeDevice,
  isFullyConnected,
  type DeviceStateSnapshot,
} from "../../stores/deviceStore";
import { GENRES, NUM_PATTERNS } from "../protocol/constants";
import { sendPatternChange } from "../device/deviceCommunication";
import { sendSaveCommand } from "./tempoModeControl";
import { addOutput } from "./log";

/**
 * Initialize the slot control UI
 * Creates pattern buttons and binds event handlers
 */
export function initSlotControl(): void {
  const genreSelect = document.getElementById(
    "genreSelect"
  ) as HTMLSelectElement;
  const patternButtons = document.getElementById("patternButtons");
  const saveBtn = document.getElementById("slotSaveBtn");

  // Bind genre dropdown change handler
  if (genreSelect) {
    genreSelect.addEventListener("change", handleGenreChange);
  }

  // Create pattern buttons (01-11)
  if (patternButtons) {
    patternButtons.innerHTML = "";
    for (let i = 0; i < NUM_PATTERNS; i++) {
      const btn = document.createElement("button");
      btn.className = "pattern-btn";
      btn.dataset.pattern = String(i);
      btn.textContent = String(i + 1).padStart(2, "0");
      btn.disabled = true;
      btn.addEventListener("click", handlePatternClick);
      patternButtons.appendChild(btn);
    }
  }

  // Bind save button
  if (saveBtn) {
    saveBtn.addEventListener("click", handleSaveClick);
  }

  // Set initial disabled state
  updateControlsEnabled(false);
}

/**
 * Handle genre dropdown change
 */
function handleGenreChange(event: Event): void {
  const select = event.target as HTMLSelectElement;
  const genreIdx = Number.parseInt(select.value, 10);

  if (Number.isNaN(genreIdx) || genreIdx < 0) {
    return;
  }

  const state = getDeviceState();
  const currentPattern = state.currentPattern ?? 0;

  addOutput(
    `Changing genre to ${GENRES[genreIdx]} (keeping pattern ${currentPattern + 1})`,
    "INFO"
  );

  // Send the genre/pattern change command
  sendPatternChange(genreIdx, currentPattern);

  // If playing, queue same slot as pending so beat-jump detection
  // triggers completeTransition() and re-seeds progressMaxBeat correctly
  if (state.isPlaying && state.playingBank !== null && state.playingSlot !== null) {
    deviceStore.getState().setPendingPlayingBankSlot(state.playingBank, state.playingSlot);
  }
}

/**
 * Handle pattern button click
 */
function handlePatternClick(event: Event): void {
  const btn = event.currentTarget as HTMLButtonElement;
  const patternIdx = Number.parseInt(btn.dataset.pattern || "0", 10);

  const state = getDeviceState();
  const currentGenre = state.currentGenreNum ?? 0;

  addOutput(
    `Changing pattern to ${patternIdx + 1} (keeping genre ${GENRES[currentGenre]})`,
    "INFO"
  );

  // Send the genre/pattern change command
  sendPatternChange(currentGenre, patternIdx);

  // If playing, queue same slot as pending so beat-jump detection
  // triggers completeTransition() and re-seeds progressMaxBeat correctly
  if (state.isPlaying && state.playingBank !== null && state.playingSlot !== null) {
    deviceStore.getState().setPendingPlayingBankSlot(state.playingBank, state.playingSlot);
  }
}

/**
 * Handle save button click
 */
function handleSaveClick(): void {
  addOutput("Saving current slot settings...", "INFO");
  sendSaveCommand();
}

/**
 * Update genre dropdown selection
 */
function updateGenreDropdown(genreIdx: number | null): void {
  const genreSelect = document.getElementById(
    "genreSelect"
  ) as HTMLSelectElement;
  if (!genreSelect) return;

  if (genreIdx !== null && genreIdx >= 0 && genreIdx < GENRES.length) {
    genreSelect.value = String(genreIdx);
  } else {
    genreSelect.value = "";
  }
}

/**
 * Update pattern button highlighting
 */
function updatePatternButtons(patternIdx: number | null): void {
  const buttons = document.querySelectorAll(".pattern-btn");
  buttons.forEach((btn) => {
    const btnEl = btn as HTMLButtonElement;
    const btnPattern = Number.parseInt(btnEl.dataset.pattern || "-1", 10);

    if (btnPattern === patternIdx) {
      btnEl.classList.add("active");
    } else {
      btnEl.classList.remove("active");
    }
  });
}

/**
 * Enable/disable all controls based on connection state
 */
function updateControlsEnabled(enabled: boolean): void {
  const genreSelect = document.getElementById(
    "genreSelect"
  ) as HTMLSelectElement;
  const patternButtons = document.querySelectorAll(".pattern-btn");
  const saveBtn = document.getElementById("slotSaveBtn") as HTMLButtonElement;
  const controlBar = document.getElementById("slotControlBar");

  if (genreSelect) {
    genreSelect.disabled = !enabled;
  }

  patternButtons.forEach((btn) => {
    (btn as HTMLButtonElement).disabled = !enabled;
  });

  if (saveBtn) {
    saveBtn.disabled = !enabled;
  }

  // Add/remove disabled class on control bar for styling
  if (controlBar) {
    if (enabled) {
      controlBar.classList.remove("disabled");
    } else {
      controlBar.classList.add("disabled");
    }
  }
}

/**
 * Handle connection state change
 */
function handleConnectionChange(
  connected: boolean,
  state: DeviceStateSnapshot
): void {
  updateControlsEnabled(connected);

  if (connected) {
    // When connection completes, update controls with current values
    if (state.currentGenreNum !== null) {
      updateGenreDropdown(state.currentGenreNum);
    }
    if (state.currentPattern !== null) {
      updatePatternButtons(state.currentPattern);
    }
  }
}

/**
 * Handle slot selection change - update UI from slot grid
 */
function handleSlotSelectionChange(state: DeviceStateSnapshot): void {
  if (state.selectedBank === null || state.selectedSlot === null) return;

  const slotInfo = state.slotGrid[state.selectedBank]?.[state.selectedSlot];
  if (slotInfo?.isLoaded) {
    updateGenreDropdown(slotInfo.genreNum);
    updatePatternButtons(slotInfo.patternNum);
  }
}

/**
 * Handle enumeration completion - update UI from device state
 */
function handleEnumerationComplete(state: DeviceStateSnapshot): void {
  if (state.currentGenreNum !== null) {
    updateGenreDropdown(state.currentGenreNum);
  }
  if (state.currentPattern !== null) {
    updatePatternButtons(state.currentPattern);
  }
}

/**
 * Subscribe to store changes and update UI
 * Uses Zustand's provided prevState parameter for accurate change detection
 */
export function subscribeSlotControl(): void {
  let wasConnected = isFullyConnected();

  subscribeDevice((state, prevState) => {
    // Connection state changed
    const connected = isFullyConnected();

    if (connected !== wasConnected) {
      handleConnectionChange(connected, state);
      wasConnected = connected;
    }

    // Genre changed from device
    if (state.currentGenreNum !== prevState.currentGenreNum) {
      updateGenreDropdown(state.currentGenreNum);
    }

    // Pattern changed from device
    if (state.currentPattern !== prevState.currentPattern) {
      updatePatternButtons(state.currentPattern);
    }

    // Slot selection changed
    const slotSelectionChanged =
      state.selectedBank !== prevState.selectedBank ||
      state.selectedSlot !== prevState.selectedSlot;

    if (slotSelectionChanged) {
      handleSlotSelectionChange(state);
    }

    // Enumeration completed
    if (
      state.enumerationState === "complete" &&
      prevState.enumerationState !== "complete"
    ) {
      handleEnumerationComplete(state);
    }
  });
}
