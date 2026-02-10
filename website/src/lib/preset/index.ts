// MOOER DRUMMER X2 - Preset Module
// Re-exports all preset functionality

// Types and parsing
export {
  type PresetSlot,
  type ValidationResult,
  VALID_BAR_LENGTHS,
  VALID_TIME_SIG_NUMERATORS,
  VALID_TIME_SIG_DENOMINATORS,
  TIME_SIG_TABLE,
  parsePresetXml,
  parsePresetFile,
  generatePresetXml,
  validatePresetSlot,
  validatePreset,
  getExpectedTimeSig,
  parseTimeSig,
  getGenreName,
  createDefaultSlot,
} from "./presetFormat";

// Export functionality
export {
  exportBankToPreset,
  exportSlotToPreset,
  exportFullBackup,
} from "./presetExport";

// Import functionality
export {
  isImportInProgress,
  importPresetFile,
  importPresetXml,
  openImportDialog,
} from "./presetImport";
