# MOOER DRUMMER X2 - Developer Quick Reference
## v1.1 (Tempo Mode & Save Features)

---

## Quick Start

### Build & Run
```bash
cd /home/vlad/work/mooer-drummer-x2/website
npm install      # First time only
npm run dev      # Local development with hot reload
npm run build    # Production build
```

### Key Constants
```typescript
import { 
  NUM_BANKS,              // 11 banks
  NUM_SLOTS,              // 7 slots per bank
  MAX_BPM, MIN_BPM,       // 40-260 (clamp range)
  CMD_MODE_GLOBAL_PARTS,  // 0x9A (tempo mode)
  CMD_MODE_SAVE,          // 0x9C (save command)
} from "./lib/config";
```

---

## Protocol at a Glance

### Packet Structure
All packets start with: `0xAA 0x55` (magic header)

### Key Packet Types
| Type | Mode | Purpose | Direction |
|------|------|---------|-----------|
| 0x01 | 0x9C | Save slot settings | Host→Device |
| 0x02 | 0x9A | Tempo mode update | Device→Host |
| 0x03 | 0x9A | Tempo mode change | Host→Device |
| 0x03 | 0x96 | BPM change | Host→Device |
| 0x03 | 0x91 | Bank/Slot change | Host→Device |
| 0x69 | 0x98 | Full state dump | Device→Host |

### Tempo Mode (0x9A)
```
Type 0x03, Mode 0x9A:
  byte5 = 0x00 → Global (all slots use global BPM)
  byte5 = 0x01 → Parts (each slot has individual BPM)
```

### Save Command (0x9C)
```
Type 0x01, Mode 0x9C:
  Persists current slot settings to device memory
  No parameters needed
```

### BPM Encoding (0x96)
```
16-bit Little-Endian: [byte_low, byte_high]
Range: 10-360+ BPM
Example: 120 BPM = 0x78 0x00 (LE)
```

---

## State Management (Zustand Store)

### Device State
```typescript
interface DeviceStoreState {
  device: HIDDevice | null;           // USB device reference
  currentBpm: number | null;          // Current BPM
  tempoMode: "Global" | "Parts";      // Tempo mode (NEW in v1.0)
  currentBank: number | null;         // 0-10
  currentSlot: number | null;         // 0-6
  currentGenre: string | null;        // e.g., "Pop"
  currentPattern: number | null;      // 0-10
  currentTimeSig: string | null;      // e.g., "4/4"
  beatPosition: number | null;        // Current beat in pattern
  // ... more fields
}
```

### Common Actions
```typescript
import { deviceStore, getDeviceState } from "../stores/deviceStore";

const state = getDeviceState();
deviceStore.getState().setBpm(120);
deviceStore.getState().setTempoMode("Parts");
deviceStore.getState().setBankSlot(5, 3);  // Bank 6, Slot 4
```

### Subscribing to Changes
```typescript
import { subscribeDevice } from "../stores/deviceStore";

subscribeDevice((state, prevState) => {
  if (state.tempoMode !== prevState.tempoMode) {
    console.log("Tempo mode changed:", state.tempoMode);
  }
});
```

---

## Device Communication

### Sending Commands
```typescript
import { deviceStore } from "../stores/deviceStore";
import { createSettingsPacket, CMD_MODE_GLOBAL_PARTS } from "./config";

const state = deviceStore.getState();
if (!state.device || !state.device.opened) return;

// Send tempo mode change
const packet = createSettingsPacket(CMD_MODE_GLOBAL_PARTS, [0x01, 0x00]); // Parts
await state.device.sendReport(0, packet as BufferSource);
```

### Receiving & Parsing
```typescript
// Device responses are automatically handled by:
// website/src/lib/packetHandlers.ts
// - handleDeviceInfo()      → Type 0x31
// - handleStatusPacket()    → Type 0x02 (+ Mode 0x9A)
// - handleSettingsPacket()  → Type 0x03
// - handleExtendedStatus()  → Type 0x69
```

---

## UI Components

### Tempo Mode Control
```typescript
import { 
  initTempoModeControl,
  subscribeTempoModeControl,
  toggleTempoMode,
  sendSaveCommand,
} from "./lib/tempoModeControl";

// Initialize (called from index.astro)
initTempoModeControl();        // Attach event listeners
subscribeTempoModeControl();   // Subscribe to state changes

// Usage
await toggleTempoMode();        // Switch Global↔Parts
await sendSaveCommand();        // Save current slot
```

### UI Elements
```html
<!-- Tempo Mode Display -->
<div id="tempoModeDisplay">-</div>

<!-- Toggle Button -->
<button id="tempoModeToggleBtn" disabled>Toggle Mode</button>

<!-- Save Button -->
<button id="saveSlotBtn" disabled>Save Slot</button>
```

### CSS Classes
```css
.mode-global   /* Cyan styling for Global mode */
.mode-parts    /* Magenta styling for Parts mode */
```

---

## Logging & Debugging

### Output Log
```typescript
import { addOutput } from "./lib/uiHelpers";

addOutput("Message", "INFO");           // Blue
addOutput("Error!", "ERROR");           // Red
addOutput("Success!", "SUCCESS");       // Green
addOutput("Setting changed", "SETTINGS_CHANGE");  // Yellow
addOutput("Packet data", "PACKET", packet);       // Shows hex
```

### Console
```javascript
// Browser DevTools console
const state = window.__deviceStore?.getState?.();
console.log("Current BPM:", state?.currentBpm);
console.log("Tempo Mode:", state?.tempoMode);
```

---

## Common Tasks

### Add a New Command
1. Define constant in `config.ts`:
   ```typescript
   export const CMD_MODE_NEW_THING = 0xXX;
   ```

2. Create packet builder in `config.ts`:
   ```typescript
   export function createNewThingPacket(param: number): Uint8Array {
     return createSettingsPacket(CMD_MODE_NEW_THING, [param, 0x00]);
   }
   ```

3. Create sender in device communication:
   ```typescript
   export async function sendNewThing(param: number): Promise<void> {
     const state = getDeviceState();
     if (!state.device?.opened) return;
     const packet = createNewThingPacket(param);
     await state.device.sendReport(0, packet as BufferSource);
   }
   ```

4. Handle response in `packetHandlers.ts`:
   ```typescript
   if (mode === CMD_MODE_NEW_THING) {
     // Parse response
     deviceStore.getState().setNewThing(value);
   }
   ```

### Add UI Display
1. Add HTML element in `index.astro`:
   ```html
   <div class="data-item">
     <div class="data-label">New Value:</div>
     <div class="data-value" id="newValue">-</div>
   </div>
   ```

2. Subscribe in `uiHelpers.ts`:
   ```typescript
   if (state.newValue !== prevState.newValue) {
     const el = document.getElementById("newValue");
     if (el) el.textContent = state.newValue?.toString() || "-";
   }
   ```

---

## Troubleshooting

### Build Fails
```bash
npm run build
# If TypeScript errors:
npx tsc --noEmit          # See detailed errors
# Clean and rebuild:
rm -rf node_modules package-lock.json
npm install
npm run build
```

### Device Not Responding
```typescript
// Check connection
const state = getDeviceState();
console.log("Device:", state.device?.productName, state.device?.opened);

// Check if packet was sent
// Look for [SENT] entries in output log
```

### Tempo Mode Not Changing
```typescript
// Verify packet was sent
addOutput(`Tempo mode: Global (0x9A byte5=0x00)`, "SETTINGS_CHANGE", packet);

// Device might need state request after
const statePacket = createStateRequestPacket();
await state.device.sendReport(0, statePacket as BufferSource);
```

---

## File Organization

```
/home/vlad/work/mooer-drummer-x2/
├── website/
│   ├── src/
│   │   ├── lib/
│   │   │   ├── config.ts                 ← Constants, packet builders
│   │   │   ├── deviceCommunication.ts    ← Device I/O
│   │   │   ├── packetHandlers.ts         ← Parse incoming packets
│   │   │   ├── tempoModeControl.ts       ← Tempo mode logic (NEW)
│   │   │   ├── tempoControl.ts           ← BPM control
│   │   │   ├── transportControl.ts       ← Bank/slot UI
│   │   │   ├── uiHelpers.ts              ← UI updates
│   │   │   └── midiSync.ts               ← MIDI output
│   │   ├── stores/
│   │   │   └── deviceStore.ts            ← State management
│   │   ├── styles/
│   │   │   └── global.css                ← All styling
│   │   └── pages/
│   │       └── index.astro               ← Main page
│   └── dist/                             ← Built output
├── vendor/
│   └── DRUMMER_X2_PROTOCOL.md            ← Protocol spec (v1.0)
├── IMPLEMENTATION_SESSION_v1.1.md        ← This session's work
└── DEVELOPER_QUICK_REFERENCE.md          ← This file
```

---

## Performance Tips

1. **Debounce rapid commands**: Use `setTimeout` delay between packets
2. **Batch updates**: Request state dump (0x69) instead of individual queries
3. **Lazy state requests**: Only request updates when UI needs refresh
4. **Unsubscribe unused**: Store subscriptions should be cleaned up

---

## Testing Checklist

- [ ] Build succeeds: `npm run build`
- [ ] No TypeScript errors: `npx tsc --noEmit`
- [ ] Device connects in browser
- [ ] Can select bank/slot
- [ ] Can change BPM
- [ ] Can toggle tempo mode
- [ ] Can save slot settings
- [ ] Output log shows all commands
- [ ] Buttons disable when disconnected
- [ ] No console errors or warnings

---

## Resources

### Protocol Documentation
- `vendor/DRUMMER_X2_PROTOCOL.md` - Complete protocol reference (v1.0)
- `CHANGELOG_v1.0.md` - What changed in v1.0

### Key Technologies
- [Zustand](https://github.com/pmndrs/zustand) - State management
- [Astro](https://astro.build/) - Web framework
- [TypeScript](https://www.typescriptlang.org/) - Type safety
- [Web HID API](https://caniuse.com/web-hid) - USB communication
- [Web MIDI API](https://caniuse.com/web-midi) - MIDI output

---

## Contact & Support

For issues or questions:
1. Check `vendor/DRUMMER_X2_PROTOCOL.md` first
2. Review past session notes in `.hive/` directory
3. Search git history: `git log --grep="search term"`

---

**Last Updated**: Feb 2, 2026  
**Version**: v1.1  
**Status**: ✅ Ready for testing
