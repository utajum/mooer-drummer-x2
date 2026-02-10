// MOOER DRUMMER X2 - Preset Export
// Export current bank's slots to a .prt preset file
//
// Uses the slot grid data stored in deviceStore to generate
// a preset file that can be imported by the MOOER Studio app
// or imported back into this web app.

import { getDeviceState, type SlotInfo } from "../../stores/deviceStore";
import { NUM_SLOTS } from "../protocol/constants";
import { addOutput } from "../ui/log";
import {
  type PresetSlot,
  generatePresetXml,
  validatePreset,
  parseTimeSig,
  getGenreName,
} from "./presetFormat";

// =============================================================================
// EXPORT FUNCTIONS
// =============================================================================

/**
 * Convert a SlotInfo from deviceStore to a PresetSlot for export
 * @param slotInfo - SlotInfo from deviceStore
 * @param index - Slot index (0-6)
 * @returns PresetSlot object
 */
function slotInfoToPresetSlot(slotInfo: SlotInfo, index: number): PresetSlot {
  // Parse time signature (e.g., "4/4" -> { m: 4, d: 4 })
  const timeSig = parseTimeSig(slotInfo.timeSig);
  
  return {
    index,
    speed: slotInfo.tempo || 120,
    bar: slotInfo.barLength || 4,
    genre: slotInfo.genreNum,
    pattern: slotInfo.patternNum,
    timeSigM: timeSig?.m ?? 4,
    timeSigD: timeSig?.d ?? 4,
  };
}

/**
 * Export the current bank's slots to a preset file and trigger download
 * @param bankIndex - Optional bank index to export. If not specified, uses current bank.
 * @param filename - Optional filename (without extension). Defaults to "Bank-N-Preset"
 * @returns true if export successful, false otherwise
 */
export function exportBankToPreset(
  bankIndex?: number,
  filename?: string
): boolean {
  const state = getDeviceState();
  
  // Determine which bank to export
  const bank = bankIndex ?? state.currentBank;
  if (bank === null || bank < 0 || bank >= state.slotGrid.length) {
    addOutput("Export failed: No bank selected", "ERROR");
    return false;
  }
  
  const bankSlots = state.slotGrid[bank];
  if (!bankSlots || bankSlots.length === 0) {
    addOutput("Export failed: Bank data not loaded", "ERROR");
    return false;
  }
  
  // Check if any slots are loaded
  const loadedSlots = bankSlots.filter((slot) => slot.isLoaded);
  if (loadedSlots.length === 0) {
    addOutput("Export failed: No slots loaded in this bank", "ERROR");
    return false;
  }
  
  // Convert to PresetSlot format
  const presetSlots: PresetSlot[] = [];
  for (let i = 0; i < NUM_SLOTS; i++) {
    const slotInfo = bankSlots[i];
    if (slotInfo.isLoaded && slotInfo.genreNum >= 0) {
      presetSlots.push(slotInfoToPresetSlot(slotInfo, i));
    }
  }
  
  // Validate the preset
  const validation = validatePreset(presetSlots);
  if (!validation.valid) {
    addOutput(`Export validation warnings: ${validation.errors.join("; ")}`, "WARN");
    // Continue anyway - warnings don't prevent export
  }
  
  // Generate XML
  const xml = generatePresetXml(presetSlots);
  
  // Create blob and download
  const blob = new Blob([xml], { type: "text/xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  
  // Generate filename
  const exportFilename = filename || `Bank-${bank + 1}-Preset`;
  const fullFilename = exportFilename.endsWith(".prt")
    ? exportFilename
    : `${exportFilename}.prt`;
  
  // Create download link and click it
  const a = document.createElement("a");
  a.href = url;
  a.download = fullFilename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  
  // Cleanup
  URL.revokeObjectURL(url);
  
  // Log success
  const slotSummary = presetSlots
    .map((s) => `Slot ${s.index + 1}: ${getGenreName(s.genre)} P${s.pattern + 1}`)
    .join(", ");
  addOutput(
    `Exported Bank ${bank + 1} (${presetSlots.length} slots) to ${fullFilename}`,
    "SUCCESS"
  );
  addOutput(`Contents: ${slotSummary}`, "INFO");
  
  return true;
}

/**
 * Export a single slot to a preset file
 * @param bankIndex - Bank index (0-10)
 * @param slotIndex - Slot index (0-6)
 * @param filename - Optional filename (without extension)
 * @returns true if export successful, false otherwise
 */
export function exportSlotToPreset(
  bankIndex: number,
  slotIndex: number,
  filename?: string
): boolean {
  const state = getDeviceState();
  
  if (bankIndex < 0 || bankIndex >= state.slotGrid.length) {
    addOutput("Export failed: Invalid bank index", "ERROR");
    return false;
  }
  
  if (slotIndex < 0 || slotIndex >= NUM_SLOTS) {
    addOutput("Export failed: Invalid slot index", "ERROR");
    return false;
  }
  
  const slotInfo = state.slotGrid[bankIndex][slotIndex];
  if (!slotInfo.isLoaded || slotInfo.genreNum < 0) {
    addOutput("Export failed: Slot data not loaded", "ERROR");
    return false;
  }
  
  // Convert to PresetSlot (always use index 0 for single slot export)
  const presetSlot = slotInfoToPresetSlot(slotInfo, 0);
  
  // Generate XML
  const xml = generatePresetXml([presetSlot]);
  
  // Create blob and download
  const blob = new Blob([xml], { type: "text/xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  
  // Generate filename
  const genreName = getGenreName(slotInfo.genreNum);
  const exportFilename =
    filename ||
    `${genreName}-P${slotInfo.patternNum + 1}-${slotInfo.tempo}bpm`;
  const fullFilename = exportFilename.endsWith(".prt")
    ? exportFilename
    : `${exportFilename}.prt`;
  
  // Create download link and click it
  const a = document.createElement("a");
  a.href = url;
  a.download = fullFilename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  
  // Cleanup
  URL.revokeObjectURL(url);
  
  addOutput(
    `Exported Bank ${bankIndex + 1} Slot ${slotIndex + 1} (${genreName} P${slotInfo.patternNum + 1} @ ${slotInfo.tempo} BPM) to ${fullFilename}`,
    "SUCCESS"
  );
  
  return true;
}

/**
 * Export all banks to a single JSON backup file (not .prt format)
 * This is a full device backup, not compatible with MOOER Studio app.
 * @param filename - Optional filename (without extension)
 * @returns true if export successful, false otherwise
 */
export function exportFullBackup(filename?: string): boolean {
  const state = getDeviceState();
  
  // Check if slot grid is loaded
  if (state.enumerationState !== "complete") {
    addOutput("Export failed: Slot grid not fully loaded", "ERROR");
    return false;
  }
  
  // Build backup structure
  const backup = {
    version: "1.0",
    exportedAt: new Date().toISOString(),
    deviceName: state.deviceName || "Unknown",
    firmwareVersion: state.firmwareVersion || "Unknown",
    tempoMode: state.tempoMode,
    banks: state.slotGrid.map((bankSlots, bankIdx) => ({
      bankIndex: bankIdx,
      slots: bankSlots.map((slot, slotIdx) => ({
        slotIndex: slotIdx,
        genreNum: slot.genreNum,
        genreName: slot.genreName,
        patternNum: slot.patternNum,
        tempo: slot.tempo,
        barLength: slot.barLength,
        timeSig: slot.timeSig,
        isLoaded: slot.isLoaded,
      })),
    })),
  };
  
  // Create blob and download
  const json = JSON.stringify(backup, null, 2);
  const blob = new Blob([json], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  
  // Generate filename
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const exportFilename = filename || `DrummerX2-Backup-${timestamp}`;
  const fullFilename = exportFilename.endsWith(".json")
    ? exportFilename
    : `${exportFilename}.json`;
  
  // Create download link and click it
  const a = document.createElement("a");
  a.href = url;
  a.download = fullFilename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  
  // Cleanup
  URL.revokeObjectURL(url);
  
  // Count loaded slots
  const loadedCount = state.slotGrid.flat().filter((s) => s.isLoaded).length;
  addOutput(
    `Exported full backup (${loadedCount} slots across 11 banks) to ${fullFilename}`,
    "SUCCESS"
  );
  
  return true;
}
