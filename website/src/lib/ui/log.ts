// MOOER DRUMMER X2 - Output Log
// Provides logging to the on-screen output panel

// Output log types for color coding
export type OutputType =
  | "INFO"
  | "WARN"
  | "ERROR"
  | "SUCCESS"
  | "PACKET"
  | "SENT"
  | "STATE_CHANGE"
  | "BPM_CHANGE"
  | "SETTINGS_CHANGE"
  | "MIDI_INFO"
  | "MIDI_ERROR"
  | "MIDI_OUT"
  | "MIDI_IN"
  | "MIDI_WARN";

/**
 * Add a line to the output log
 */
export function addOutput(
  message: string,
  type: OutputType = "INFO",
  packet?: Uint8Array | null
): void {
  const log = document.getElementById("outputLog");
  if (!log) return;

  const line = document.createElement("div");
  line.className = "output-line";

  const timestamp = new Date().toLocaleTimeString();
  const packetHex = packet
    ? ` [${Array.from(packet.slice(0, 16))
        .map((b) => b.toString(16).toUpperCase().padStart(2, "0"))
        .join(" ")}...]`
    : "";

  line.innerHTML = `
    <span class="output-timestamp">${timestamp}</span>
    <span class="output-type">[${type}]</span>
    <span class="output-data">${message}${packetHex}</span>
  `;

  log.appendChild(line);
  log.scrollTop = log.scrollHeight;

  // Limit log size
  while (log.children.length > 500) {
    log.firstChild?.remove();
  }
}

/**
 * Clear the output log
 */
export function clearOutput(): void {
  const log = document.getElementById("outputLog");
  if (log) {
    log.innerHTML = "";
  }
}

/**
 * Log an error with context - helper for catch blocks
 */
export function logError(error: unknown, context: string): void {
  const err = error as Error;
  addOutput(`${context}: ${err.message}`, "ERROR");
}
