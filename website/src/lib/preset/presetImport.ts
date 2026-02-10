// MOOER DRUMMER X2 - Preset Import
// Import .prt preset files and apply to device
//
// Import workflow:
// 1. Parse XML file
// 2. Validate preset data
// 3. For each slot:
//    a. Send bank/slot selection (Mode 0x91)
//    b. Send genre/pattern change (Mode 0x93)
//    c. Send BPM change (Mode 0x96)
//    d. Wait for device to process
// 4. Send SAVE command (Mode 0x9C) to persist changes
// 5. Request state update

import { getDeviceState, isFullyConnected, deviceStore } from "../../stores/deviceStore";
import { NUM_SLOTS } from "../protocol/constants";
import { addOutput } from "../ui/log";
import {
  sendBankSlotChange,
  sendPatternChange,
  sendBpmChange,
  sendStateRequest,
} from "../device/deviceCommunication";
import { sendSaveCommand } from "../ui/tempoModeControl";
import {
  type PresetSlot,
  parsePresetFile,
  parsePresetXml,
  validatePreset,
  getGenreName,
} from "./presetFormat";

// =============================================================================
// CONSTANTS
// =============================================================================

/** Delay between commands in ms (allow device to process) */
const COMMAND_DELAY_MS = 50;

/** Delay after save command before state request */
const SAVE_DELAY_MS = 500;

// =============================================================================
// IMPORT STATE
// =============================================================================

/** Current import operation state */
let isImporting = false;

/**
 * Check if an import operation is currently in progress
 */
export function isImportInProgress(): boolean {
  return isImporting;
}

// =============================================================================
// IMPORT FUNCTIONS
// =============================================================================

/**
 * Sleep helper for command timing
 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Import a single preset slot to the device
 * @param slot - PresetSlot to import
 * @param targetBank - Target bank index (0-10)
 * @returns true if successful
 */
async function importSingleSlot(
  slot: PresetSlot,
  targetBank: number
): Promise<boolean> {
  const targetSlot = slot.index;
  
  // Validate slot index
  if (targetSlot < 0 || targetSlot >= NUM_SLOTS) {
    addOutput(`Import error: Invalid slot index ${targetSlot}`, "ERROR");
    return false;
  }
  
  try {
    // Step 1: Select the bank/slot
    addOutput(`Selecting Bank ${targetBank + 1}, Slot ${targetSlot + 1}...`, "INFO");
    const bankResult = await sendBankSlotChange(targetBank, targetSlot);
    if (!bankResult.ok) {
      addOutput(`Failed to select slot: ${bankResult.error.message}`, "ERROR");
      return false;
    }
    await sleep(COMMAND_DELAY_MS);
    
    // Step 2: Set genre/pattern
    addOutput(
      `Setting ${getGenreName(slot.genre)} pattern ${slot.pattern + 1}...`,
      "INFO"
    );
    const patternResult = await sendPatternChange(slot.genre, slot.pattern);
    if (!patternResult.ok) {
      addOutput(`Failed to set pattern: ${patternResult.error.message}`, "ERROR");
      return false;
    }
    await sleep(COMMAND_DELAY_MS);
    
    // Step 3: Set BPM
    addOutput(`Setting tempo to ${slot.speed} BPM...`, "INFO");
    const bpmResult = await sendBpmChange(slot.speed);
    if (!bpmResult.ok) {
      addOutput(`Failed to set BPM: ${bpmResult.error.message}`, "ERROR");
      return false;
    }
    await sleep(COMMAND_DELAY_MS);
    
    // Note: Bar length and time signature are pattern-dependent
    // They cannot be changed independently - the pattern determines these values
    
    return true;
  } catch (err) {
    addOutput(`Import error for slot ${targetSlot + 1}: ${err}`, "ERROR");
    return false;
  }
}

/**
 * Import a preset file to the current bank
 * @param file - File object from input element
 * @param targetBank - Optional target bank (uses current bank if not specified)
 * @returns true if all slots imported successfully
 */
export async function importPresetFile(
  file: File,
  targetBank?: number
): Promise<boolean> {
  // Check connection
  if (!isFullyConnected()) {
    addOutput("Import failed: Device not connected", "ERROR");
    return false;
  }
  
  // Check if already importing
  if (isImporting) {
    addOutput("Import failed: Another import is in progress", "ERROR");
    return false;
  }
  
  isImporting = true;
  
  try {
    // Parse the file
    addOutput(`Parsing preset file: ${file.name}...`, "INFO");
    const slots = await parsePresetFile(file);
    
    // Validate
    const validation = validatePreset(slots);
    if (!validation.valid) {
      addOutput(`Import warnings: ${validation.errors.join("; ")}`, "WARN");
      // Continue with import - warnings shouldn't stop us
    }
    
    // Determine target bank
    const state = getDeviceState();
    const bank = targetBank ?? state.currentBank;
    if (bank === null || bank < 0) {
      addOutput("Import failed: No bank selected", "ERROR");
      return false;
    }
    
    addOutput(
      `Importing ${slots.length} slot(s) to Bank ${bank + 1}...`,
      "INFO"
    );
    
    // Import each slot
    let successCount = 0;
    for (const slot of slots) {
      const success = await importSingleSlot(slot, bank);
      if (success) {
        successCount++;
      }
    }
    
    // Save changes if any slots were imported
    if (successCount > 0) {
      addOutput(`Saving changes (${successCount}/${slots.length} slots)...`, "INFO");
      await sendSaveCommand();
      await sleep(SAVE_DELAY_MS);
      
      // Request state update to refresh UI
      await sendStateRequest();
      
      // Update enumeration state to trigger grid refresh
      deviceStore.getState().setEnumerationState("running");
      await sleep(100);
      deviceStore.getState().setEnumerationState("complete");
    }
    
    // Report results
    if (successCount === slots.length) {
      addOutput(
        `Import complete: All ${slots.length} slot(s) imported successfully`,
        "SUCCESS"
      );
      return true;
    } else if (successCount > 0) {
      addOutput(
        `Import partial: ${successCount}/${slots.length} slot(s) imported`,
        "WARN"
      );
      return true;
    } else {
      addOutput("Import failed: No slots were imported", "ERROR");
      return false;
    }
  } catch (err) {
    addOutput(`Import error: ${err}`, "ERROR");
    return false;
  } finally {
    isImporting = false;
  }
}

/**
 * Import a preset from XML string
 * @param xmlString - XML content
 * @param targetBank - Optional target bank (uses current bank if not specified)
 * @returns true if all slots imported successfully
 */
export async function importPresetXml(
  xmlString: string,
  targetBank?: number
): Promise<boolean> {
  // Check connection
  if (!isFullyConnected()) {
    addOutput("Import failed: Device not connected", "ERROR");
    return false;
  }
  
  // Check if already importing
  if (isImporting) {
    addOutput("Import failed: Another import is in progress", "ERROR");
    return false;
  }
  
  isImporting = true;
  
  try {
    // Parse XML
    const slots = parsePresetXml(xmlString);
    
    // Validate
    const validation = validatePreset(slots);
    if (!validation.valid) {
      addOutput(`Import warnings: ${validation.errors.join("; ")}`, "WARN");
    }
    
    // Determine target bank
    const state = getDeviceState();
    const bank = targetBank ?? state.currentBank;
    if (bank === null || bank < 0) {
      addOutput("Import failed: No bank selected", "ERROR");
      return false;
    }
    
    addOutput(
      `Importing ${slots.length} slot(s) to Bank ${bank + 1}...`,
      "INFO"
    );
    
    // Import each slot
    let successCount = 0;
    for (const slot of slots) {
      const success = await importSingleSlot(slot, bank);
      if (success) {
        successCount++;
      }
    }
    
    // Save changes
    if (successCount > 0) {
      addOutput(`Saving changes...`, "INFO");
      await sendSaveCommand();
      await sleep(SAVE_DELAY_MS);
      await sendStateRequest();
    }
    
    // Report results
    if (successCount === slots.length) {
      addOutput(
        `Import complete: All ${slots.length} slot(s) imported`,
        "SUCCESS"
      );
      return true;
    } else if (successCount > 0) {
      addOutput(
        `Import partial: ${successCount}/${slots.length} slot(s) imported`,
        "WARN"
      );
      return true;
    } else {
      addOutput("Import failed: No slots were imported", "ERROR");
      return false;
    }
  } catch (err) {
    addOutput(`Import error: ${err}`, "ERROR");
    return false;
  } finally {
    isImporting = false;
  }
}

/**
 * Open a file picker dialog for importing a preset
 * Creates a hidden file input, triggers click, and handles the selected file
 */
export function openImportDialog(): void {
  // Check connection first
  if (!isFullyConnected()) {
    addOutput("Import failed: Device not connected", "ERROR");
    return;
  }
  
  // Check if already importing
  if (isImporting) {
    addOutput("Import failed: Another import is in progress", "ERROR");
    return;
  }
  
  // Create hidden file input
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".prt,.xml";
  input.style.display = "none";
  
  // Handle file selection
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    if (file) {
      await importPresetFile(file);
    }
    // Clean up
    document.body.removeChild(input);
  });
  
  // Handle cancel
  input.addEventListener("cancel", () => {
    document.body.removeChild(input);
  });
  
  // Trigger file picker
  document.body.appendChild(input);
  input.click();
}
