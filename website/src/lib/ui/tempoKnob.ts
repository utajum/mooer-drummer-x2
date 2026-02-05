// MOOER DRUMMER X2 - Cyberpunk Tempo Control
// Potentiometer knob with vertical drag, tap tempo, and +/- buttons

import { deviceStore, getDeviceState } from "../../stores/deviceStore";
import { sendBpmChange } from "../device/deviceCommunication";
import { addOutput } from "./log";
import { MIN_BPM, MAX_BPM } from "../protocol/constants";

// Drag sensitivity: pixels per BPM
const PIXELS_PER_BPM = 2;

// Tap tempo configuration
const TAP_TIMEOUT_MS = 2000; // Reset taps after 2s of inactivity
const MIN_TAPS_FOR_TEMPO = 2; // Need at least 2 taps to calculate tempo
const MAX_TAP_HISTORY = 4; // Keep last 4 tap timestamps

// Button repeat configuration
const REPEAT_INITIAL_DELAY = 400; // ms before repeat starts
const REPEAT_INTERVAL = 80; // ms between repeats

// Module state
let isDragging = false;
let dragStartY = 0;
let dragStartBpm = 120;

// Tap tempo state
let tapTimestamps: number[] = [];

// Button repeat state
let repeatInterval: ReturnType<typeof setInterval> | null = null;
let repeatTimeout: ReturnType<typeof setTimeout> | null = null;

// DOM element references
let knobElement: HTMLElement | null = null;
let knobContainer: HTMLElement | null = null;
let displayElement: HTMLElement | null = null;
let tapButton: HTMLButtonElement | null = null;
let tempoUpButton: HTMLButtonElement | null = null;
let tempoDownButton: HTMLButtonElement | null = null;
let controlContainer: HTMLElement | null = null;

/**
 * Clamp BPM to valid range
 */
function clampBpm(bpm: number): number {
  return Math.max(MIN_BPM, Math.min(MAX_BPM, Math.round(bpm)));
}

/**
 * Central function to change BPM - sends to device via deviceCommunication
 */
function changeBpm(bpm: number): void {
  const clampedBpm = clampBpm(bpm);
  sendBpmChange(clampedBpm);
}

/**
 * Initialize the tempo control module
 * Call this after DOM is ready
 */
export function initTempoControl(): void {
  knobElement = document.getElementById("tempoKnob");
  knobContainer = document.querySelector(
    ".tempo-knob-container"
  ) as HTMLElement;
  displayElement = document.getElementById("tempoDisplay");
  tapButton = document.getElementById("tapTempoBtn") as HTMLButtonElement;
  tempoUpButton = document.getElementById("tempoUpBtn") as HTMLButtonElement;
  tempoDownButton = document.getElementById(
    "tempoDownBtn"
  ) as HTMLButtonElement;
  controlContainer = document.getElementById("tempoControl");

  if (
    !knobElement ||
    !knobContainer ||
    !displayElement ||
    !tapButton ||
    !controlContainer
  ) {
    console.warn("Tempo control elements not found in DOM");
    return;
  }

  // Knob drag events (mouse) - attach to container for better hit area
  knobContainer.addEventListener("mousedown", handleDragStart);
  document.addEventListener("mousemove", handleDragMove);
  document.addEventListener("mouseup", handleDragEnd);

  // Knob drag events (touch)
  knobContainer.addEventListener("touchstart", handleTouchStart, {
    passive: false,
  });
  document.addEventListener("touchmove", handleTouchMove, { passive: false });
  document.addEventListener("touchend", handleDragEnd);

  // Mouse wheel support on knob container
  knobContainer.addEventListener("wheel", handleWheel, { passive: false });

  // Tap tempo button
  tapButton.addEventListener("click", handleTapTempo);

  // +/- buttons with continuous press support
  if (tempoUpButton) {
    tempoUpButton.addEventListener("mousedown", () => startRepeat(1));
    tempoUpButton.addEventListener("mouseup", stopRepeat);
    tempoUpButton.addEventListener("mouseleave", stopRepeat);
    tempoUpButton.addEventListener(
      "touchstart",
      (e) => {
        e.preventDefault();
        startRepeat(1);
      },
      { passive: false }
    );
    tempoUpButton.addEventListener("touchend", stopRepeat);
  }
  if (tempoDownButton) {
    tempoDownButton.addEventListener("mousedown", () => startRepeat(-1));
    tempoDownButton.addEventListener("mouseup", stopRepeat);
    tempoDownButton.addEventListener("mouseleave", stopRepeat);
    tempoDownButton.addEventListener(
      "touchstart",
      (e) => {
        e.preventDefault();
        startRepeat(-1);
      },
      { passive: false }
    );
    tempoDownButton.addEventListener("touchend", stopRepeat);
  }

  // Initial state
  updateKnobVisual(null);
  setTempoControlEnabled(false);

  addOutput("Tempo control initialized", "INFO");
}

/**
 * Subscribe to device store changes to update the control
 */
export function subscribeTempoControl(): void {
  deviceStore.subscribe((state, prevState) => {
    // Update enabled state based on device connection
    const isConnected = state.device !== null && state.connectionComplete;
    const wasConnected =
      prevState.device !== null && prevState.connectionComplete;

    if (isConnected !== wasConnected) {
      setTempoControlEnabled(isConnected);
    }

    // Update knob visual when BPM changes (prefer targetBpm for responsiveness, fallback to currentBpm)
    const displayBpm = state.targetBpm ?? state.currentBpm;
    const prevDisplayBpm = prevState.targetBpm ?? prevState.currentBpm;

    if (displayBpm !== prevDisplayBpm) {
      // Only update if not currently dragging (avoid feedback loop)
      if (!isDragging) {
        updateKnobVisual(displayBpm);
      }
    }
  });
}

/**
 * Enable or disable the tempo control
 */
function setTempoControlEnabled(enabled: boolean): void {
  if (!controlContainer || !tapButton) return;

  if (enabled) {
    controlContainer.classList.remove("disabled");
    tapButton.disabled = false;
    if (tempoUpButton) tempoUpButton.disabled = false;
    if (tempoDownButton) tempoDownButton.disabled = false;
  } else {
    controlContainer.classList.add("disabled");
    tapButton.disabled = true;
    if (tempoUpButton) tempoUpButton.disabled = true;
    if (tempoDownButton) tempoDownButton.disabled = true;
  }
}

/**
 * Update the knob visual (rotation and display value)
 */
function updateKnobVisual(bpm: number | null): void {
  if (!knobElement || !displayElement) return;

  if (bpm === null) {
    displayElement.textContent = "---";
    knobElement.style.setProperty("--knob-rotation", "0deg");
    return;
  }

  // Update display
  displayElement.textContent = bpm.toString();

  // Add pulse animation on change
  displayElement.classList.remove("pulse");
  // Trigger reflow to restart animation
  displayElement.getBoundingClientRect();
  displayElement.classList.add("pulse");

  // Update knob rotation
  // Map BPM 40-255 to rotation -135° to +135° (270° total range)
  const rotation = mapBpmToRotation(bpm);
  knobElement.style.setProperty("--knob-rotation", `${rotation}deg`);
}

/**
 * Map BPM value to knob rotation angle
 * 40 BPM = -135° (7 o'clock), 260 BPM = +135° (5 o'clock)
 */
function mapBpmToRotation(bpm: number): number {
  const normalized = (bpm - MIN_BPM) / (MAX_BPM - MIN_BPM); // 0 to 1
  return -135 + normalized * 270; // -135° to +135°
}

// ============================================
// Drag Handlers
// ============================================

function handleDragStart(e: MouseEvent): void {
  if (controlContainer?.classList.contains("disabled")) return;

  e.preventDefault();
  isDragging = true;
  dragStartY = e.clientY;

  const state = getDeviceState();
  dragStartBpm = state.targetBpm ?? state.currentBpm ?? 120;

  knobElement?.classList.add("dragging");
  document.body.style.cursor = "ns-resize";
}

function handleTouchStart(e: TouchEvent): void {
  if (controlContainer?.classList.contains("disabled")) return;
  if (e.touches.length !== 1) return;

  e.preventDefault();
  isDragging = true;
  dragStartY = e.touches[0].clientY;

  const state = getDeviceState();
  dragStartBpm = state.targetBpm ?? state.currentBpm ?? 120;

  knobElement?.classList.add("dragging");
}

function handleDragMove(e: MouseEvent): void {
  if (!isDragging) return;

  e.preventDefault();
  const deltaY = dragStartY - e.clientY; // Negative = down, Positive = up
  const deltaBpm = deltaY / PIXELS_PER_BPM;
  const newBpm = dragStartBpm + deltaBpm;

  changeBpm(newBpm);
  updateKnobVisual(clampBpm(newBpm));
}

function handleTouchMove(e: TouchEvent): void {
  if (!isDragging) return;
  if (e.touches.length !== 1) return;

  e.preventDefault();
  const deltaY = dragStartY - e.touches[0].clientY;
  const deltaBpm = deltaY / PIXELS_PER_BPM;
  const newBpm = dragStartBpm + deltaBpm;

  changeBpm(newBpm);
  updateKnobVisual(clampBpm(newBpm));
}

function handleDragEnd(): void {
  if (!isDragging) return;

  isDragging = false;
  knobElement?.classList.remove("dragging");
  document.body.style.cursor = "";
}

// ============================================
// Mouse Wheel Handler
// ============================================

function handleWheel(e: WheelEvent): void {
  if (controlContainer?.classList.contains("disabled")) return;

  e.preventDefault();

  const state = getDeviceState();
  const currentBpm = state.targetBpm ?? state.currentBpm ?? 120;

  // Scroll up = increase BPM, scroll down = decrease
  const delta = e.deltaY < 0 ? 1 : -1;
  changeBpm(currentBpm + delta);
}

// ============================================
// Tap Tempo Handler
// ============================================

function handleTapTempo(): void {
  if (controlContainer?.classList.contains("disabled")) return;

  const now = performance.now();

  // Reset if too long since last tap
  if (tapTimestamps.length > 0) {
    const lastTap = tapTimestamps.at(-1);
    if (lastTap !== undefined && now - lastTap > TAP_TIMEOUT_MS) {
      tapTimestamps = [];
    }
  }

  // Add current tap
  tapTimestamps.push(now);

  // Keep only last N taps
  if (tapTimestamps.length > MAX_TAP_HISTORY) {
    tapTimestamps = tapTimestamps.slice(-MAX_TAP_HISTORY);
  }

  // Visual feedback
  tapButton?.classList.add("tapped");
  setTimeout(() => tapButton?.classList.remove("tapped"), 100);

  // Calculate tempo if we have enough taps
  if (tapTimestamps.length >= MIN_TAPS_FOR_TEMPO) {
    const intervals: number[] = [];
    for (let i = 1; i < tapTimestamps.length; i++) {
      intervals.push(tapTimestamps[i] - tapTimestamps[i - 1]);
    }

    // Average interval in ms
    const avgInterval = intervals.reduce((a, b) => a + b, 0) / intervals.length;

    // Convert to BPM: 60000ms / interval = BPM
    const calculatedBpm = Math.round(60000 / avgInterval);
    const clampedBpm = clampBpm(calculatedBpm);

    changeBpm(clampedBpm);
    addOutput(
      `Tap tempo: ${clampedBpm} BPM (${tapTimestamps.length} taps)`,
      "INFO"
    );
  }
}

// ============================================
// +/- Button Continuous Press Handlers
// ============================================

function startRepeat(direction: 1 | -1): void {
  if (controlContainer?.classList.contains("disabled")) return;

  // Immediate first change
  adjustBpm(direction);

  // Start repeat after initial delay
  repeatTimeout = setTimeout(() => {
    repeatInterval = setInterval(() => {
      adjustBpm(direction);
    }, REPEAT_INTERVAL);
  }, REPEAT_INITIAL_DELAY);
}

function stopRepeat(): void {
  if (repeatTimeout) {
    clearTimeout(repeatTimeout);
    repeatTimeout = null;
  }
  if (repeatInterval) {
    clearInterval(repeatInterval);
    repeatInterval = null;
  }
}

function adjustBpm(direction: 1 | -1): void {
  const state = getDeviceState();
  const currentBpm = state.targetBpm ?? state.currentBpm ?? 120;
  const newBpm = clampBpm(currentBpm + direction);

  if (newBpm !== currentBpm) {
    changeBpm(newBpm);
  }
}
