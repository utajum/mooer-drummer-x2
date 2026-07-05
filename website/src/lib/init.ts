// MOOER DRUMMER X2 - Application Initialization
// Extracted from index.astro inline script for testability

import { initUISubscriptions } from "./ui/statusDisplay";
import { addOutput, clearOutput } from "./ui/log";
import {
  initMIDI,
  restoreMIDIDevice,
  selectMIDIInput,
  restoreMIDIInputDevice,
} from "./midi/midiConnection";
import { onMIDIOutputChange, toggleMIDIConnect } from "./midi/midiClock";
import { toggleMidiInputMode } from "./midi/midiInput";
import {
  requestDeviceList,
  scanForDevices,
  disconnectDevice,
  initHidHotplug,
} from "./device/deviceCommunication";
import {
  initTransportPanel,
  subscribeTransportPanel,
  handlePlayButtonClick,
} from "./ui/transportPanel";
import { initTempoControl, subscribeTempoControl } from "./ui/tempoKnob";
import {
  initTempoModeControl,
  subscribeTempoModeControl,
} from "./ui/tempoModeControl";
import { initSlotControl, subscribeSlotControl } from "./ui/slotControl";
import { initPresetControl, subscribePresetControl } from "./ui/presetControl";
import { initProtocolLogger } from "./protocol/packetLogger";

// PWA Install handling
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;

/**
 * Handle MIDI input device selection change
 */
function onMIDIInputChange(event: Event): void {
  const target = event.target as HTMLSelectElement;
  const deviceId = target.value;
  selectMIDIInput(deviceId);
}

/**
 * Bind button click handlers to DOM elements
 */
function bindButtons(): void {
  const buttons: Record<string, () => void> = {
    connectBtn: () => void requestDeviceList(),
    scanBtn: () => void scanForDevices(),
    disconnectBtn: () => void disconnectDevice(),
    midiConnectBtn: () => toggleMIDIConnect(),
    midiInputEnableBtn: () => toggleMidiInputMode(),
    clearLogBtn: () => clearOutput(),
    playPauseBtn: () => handlePlayButtonClick(),
  };

  for (const [id, handler] of Object.entries(buttons)) {
    document.getElementById(id)?.addEventListener("click", handler);
  }

  // MIDI output select (change event, not click)
  document
    .getElementById("midiOutputSelect")
    ?.addEventListener("change", onMIDIOutputChange);

  // MIDI input select (change event, not click)
  document
    .getElementById("midiInputSelect")
    ?.addEventListener("change", onMIDIInputChange);

  // PWA install button
  const installBtn = document.getElementById("installBtn");
  if (installBtn) {
    installBtn.addEventListener("click", async () => {
      if (deferredPrompt) {
        deferredPrompt.prompt();
        const { outcome } = await deferredPrompt.userChoice;
        console.log("Install prompt outcome:", outcome);
        deferredPrompt = null;
        installBtn.style.display = "none";
      }
    });
  }
}

/**
 * Check browser API support and initialize MIDI
 */
async function initBrowserApis(): Promise<void> {
  const connectBtn = document.getElementById("connectBtn") as HTMLButtonElement;
  const scanBtn = document.getElementById("scanBtn") as HTMLButtonElement;
  const midiOutputSelect = document.getElementById(
    "midiOutputSelect"
  ) as HTMLSelectElement;
  const midiInputSelect = document.getElementById(
    "midiInputSelect"
  ) as HTMLSelectElement;

  // Check WebHID support
  if (navigator.hid) {
    addOutput('WebHID ready. Click "Connect" to begin.', "INFO");
    // Handle cable unplug / replug (cleanup + auto-reconnect)
    initHidHotplug();
  } else {
    addOutput("WebHID not supported in this browser", "ERROR");
    if (connectBtn) connectBtn.disabled = true;
    if (scanBtn) scanBtn.disabled = true;
  }

  // Check Web MIDI support
  if ("requestMIDIAccess" in navigator) {
    const midiReady = await initMIDI();
    if (midiReady) {
      addOutput("Web MIDI ready. Select MIDI input/output devices.", "INFO");
      // Restore previously selected devices
      restoreMIDIDevice();
      restoreMIDIInputDevice();
    }
  } else {
    addOutput("Web MIDI not supported in this browser", "ERROR");
    if (midiOutputSelect) midiOutputSelect.disabled = true;
    if (midiInputSelect) midiInputSelect.disabled = true;
  }
}

/**
 * Main application initialization
 * Call this from DOMContentLoaded
 */
export async function initApp(): Promise<void> {
  // Initialize UI subscriptions first
  initUISubscriptions();

  // Initialize protocol event logging (restores diagnostic visibility)
  initProtocolLogger();

  // Initialize UI modules
  initTransportPanel();
  subscribeTransportPanel();

  initTempoControl();
  subscribeTempoControl();

  initTempoModeControl();
  subscribeTempoModeControl();

  initSlotControl();
  subscribeSlotControl();

  initPresetControl();
  subscribePresetControl();

  // Bind DOM event handlers
  bindButtons();

  // Initialize browser APIs (WebHID, Web MIDI)
  await initBrowserApis();
}

// PWA event handlers (must run before DOMContentLoaded)
globalThis.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredPrompt = e as BeforeInstallPromptEvent;
  const installBtn = document.getElementById("installBtn");
  if (installBtn) {
    installBtn.style.display = "block";
  }
});

globalThis.addEventListener("appinstalled", () => {
  console.log("PWA was installed");
  deferredPrompt = null;
  const installBtn = document.getElementById("installBtn");
  if (installBtn) {
    installBtn.style.display = "none";
  }
});

// Pause animations when tab is hidden for performance
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    document.body.classList.add("animations-paused");
  } else {
    document.body.classList.remove("animations-paused");
  }
});
