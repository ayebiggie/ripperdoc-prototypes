export const TOOLS = [
  { id: 'driver', key: '1', name: 'Hex Driver' },
  { id: 'cutter', key: '2', name: 'Wire Cutters' },
  { id: 'grab', key: '3', name: 'Extractor' },
  { id: 'welder', key: '4', name: 'Micro-Welder' },
  { id: 'coolant', key: '5', name: 'Cryo Coolant' }
];

export const JOBS = {
  vex: {
    id: 'vex',
    clientName: 'VEX',
    title: 'MK-IV WRIST SERVO SWAP',
    partName: 'MK-IV Chrome Servo',
    basePay: 2400,
    accent: '#22d3ee',
    secondary: '#f59e0b',
    weldSpeed: 0.72,
    heatPerSec: 28,
    wireConfig: [
      { id: 0, type: 'burnt', label: 'Burnt Power Lead A' },
      { id: 1, type: 'neural', label: 'Live Neural Bus' },
      { id: 2, type: 'burnt', label: 'Burnt Power Lead B' }
    ],
    lines: {
      onStart: "\"Wrist servo's cooked, doc. Pop the four bolts and swap in the MK-IV.\"",
      onHatchOpen: "\"Oof, smells like ozone in there. Snip the two burnt red leads—leave the cyan bus!\"",
      onGoodSnip: "\"Clean cut. Now yank that fried unit into the scrap bin.\"",
      onBadSnip: "\"GAAH! Watch it, doc—that was my live neural bus!\"",
      onOldRemoved: "\"Nice. Drop the fresh MK-IV Chrome Servo from the tray into the bay.\"",
      onNewInstalled: "\"Locked in! Micro-weld all three copper pads without overheating the core.\"",
      onWeldDone: "\"Joints are solid! Core's running hot though—blast it with Cryo Coolant, then close the hatch!\"",
      onOverheat: "\"Too hot!! Ease off the welder before you melt my synth-tendons!\"",
      onCooled: "\"Temp's green! Slam the hatch shut to seal the sync.\"",
      onComplete: "\"Cleanest solder job in Night Market. See you next upgrade, doc.\""
    }
  },
  kira: {
    id: 'kira',
    clientName: 'KIRA',
    title: 'OVERCLOCK NEURAL CORE',
    partName: 'Overclock Core X9',
    basePay: 3800,
    accent: '#f43f5e',
    secondary: '#22d3ee',
    weldSpeed: 0.9,
    heatPerSec: 40,
    wireConfig: [
      { id: 0, type: 'burnt', label: 'Scorched Limiter Wire' },
      { id: 1, type: 'burnt', label: 'Frayed Voltage Line' },
      { id: 2, type: 'neural', label: 'Encrypted Optic Bus' }
    ],
    lines: {
      onStart: "\"Clock's ticking, doc. Open the bay and swap in my Overclock Core—careful, it runs hot.\"",
      onHatchOpen: "\"Two frayed wires are choking the bus. Cut both burnt leads, don't touch the cyan optic line.\"",
      onGoodSnip: "\"Preem. Dump that melted junk in the scrap bin and grab the Overclock Core.\"",
      onBadSnip: "\"ZAP—my optic feed just glitched! Check the wire color next time!\"",
      onOldRemoved: "\"Bay's clear. Slot the magenta Overclock Core from the parts tray.\"",
      onNewInstalled: "\"Core seated. Solder all three pads—watch the heat spike on this model!\"",
      onWeldDone: "\"All pads fused! Cool it down below 38°C with Cryo Coolant and lock the hatch.\"",
      onOverheat: "\"Thermal warning! Back off the trigger or that core's gonna slag!\"",
      onCooled: "\"Thermal lock clear. Close the titanium hatch and I'm out.\"",
      onComplete: "\"Zero latency, full overclock. Worth every eddy, doc.\""
    }
  }
};

export function createJobState(jobId) {
  const def = JOBS[jobId] || JOBS.vex;
  return {
    jobId: def.id,
    bolts: [true, true, true, true],
    hatchState: 'closed', // 'closed' | 'open' | 'locked'
    wires: def.wireConfig.map((w) => ({ ...w, cut: false })),
    oldServoState: 'installed', // 'installed' | 'removed' | 'scrapped'
    newServoState: 'tray', // 'tray' | 'installed'
    solderProgress: [0, 0, 0],
    solderScorched: [false, false, false],
    temp: 34,
    needsCooling: false,
    sync: 100,
    elapsed: 0,
    completed: false,
    mood: 'calm', // 'calm' | 'happy' | 'shocked'
    dialogue: def.lines.onStart
  };
}

export function getSurgeryStep(state) {
  const allBoltsOut = state.bolts.every((b) => !b);
  if (!allBoltsOut || state.hatchState === 'closed') {
    return 0; // Unbolt hatch
  }
  const allBurntCut = state.wires
    .filter((w) => w.type === 'burnt')
    .every((w) => w.cut);
  if (!allBurntCut) {
    return 1; // Cut burnt wires
  }
  if (state.oldServoState !== 'scrapped' || state.newServoState !== 'installed') {
    return 2; // Swap chrome implant
  }
  const allWelded = state.solderProgress.every((p) => p >= 1);
  if (!allWelded) {
    return 3; // Micro-weld 3 pads
  }
  if (state.temp > 38 || state.hatchState !== 'locked') {
    return 4; // Cool core & close hatch
  }
  return 5; // Complete
}

export function getChecklistItems(state) {
  const def = JOBS[state.jobId];
  const boltsRemaining = state.bolts.filter(Boolean).length;
  const burntTotal = state.wires.filter((w) => w.type === 'burnt').length;
  const burntCut = state.wires.filter((w) => w.type === 'burnt' && w.cut).length;
  const weldedCount = state.solderProgress.filter((p) => p >= 1).length;
  const step = getSurgeryStep(state);

  return [
    {
      label: `Unbolt hatch (${4 - boltsRemaining}/4)`,
      done: step > 0,
      current: step === 0,
      hint: 'Step 1: Use [1] Hex Driver and click all 4 corner bolts.'
    },
    {
      label: `Cut burnt wires (${burntCut}/${burntTotal})`,
      done: step > 1,
      current: step === 1,
      hint: 'Step 2: Use [2] Wire Cutters to snip the 2 crackling red-amber wires (avoid cyan!).'
    },
    {
      label:
        state.oldServoState !== 'scrapped'
          ? 'Scrap fried unit in bin'
          : `Slot ${def.partName}`,
      done: step > 2,
      current: step === 2,
      hint:
        state.oldServoState !== 'scrapped'
          ? 'Step 3a: Use [3] Extractor to drag the fried servo into the Scrap Bin.'
          : `Step 3b: Drag ${def.partName} from the Parts Tray into the open bay.`
    },
    {
      label: `Micro-weld contacts (${weldedCount}/3)`,
      done: step > 3,
      current: step === 3,
      hint: 'Step 4: Hold LMB with [4] Micro-Welder over all 3 copper pads (stop at 100%!).'
    },
    {
      label:
        state.temp > 38
          ? `Cool core (${Math.round(state.temp)}°C → ≤38°C)`
          : 'Close & lock hatch',
      done: state.completed,
      current: step === 4,
      hint:
        state.temp > 38
          ? 'Step 5a: Hold LMB with [5] Cryo Coolant over the glowing servo to cool it down.'
          : 'Step 5b: Click the open hatch (or switch to [1] Hex Driver) to slam it shut!'
    }
  ];
}

export function computeGrade(sync, elapsed) {
  if (sync >= 95 && elapsed <= 55) return 'S';
  if (sync >= 85) return 'A';
  if (sync >= 65) return 'B';
  return 'C';
}

export function renderClientPortrait(clientId, mood = 'calm') {
  const isKira = clientId === 'kira';
  const visorColor = mood === 'shocked' ? '#ef4444' : isKira ? '#f43f5e' : '#22d3ee';
  const bgAccent = isKira ? '#3b0764' : '#083344';
  const hairColor = isKira ? '#ec4899' : '#38bdf8';
  const mouthPath =
    mood === 'shocked'
      ? 'M24 44 Q29 39 34 44 Q29 49 24 44 Z'
      : mood === 'happy'
        ? 'M23 42 Q29 47 36 41'
        : 'M24 43 L35 42';

  return `
    <svg viewBox="0 0 58 58" xmlns="http://www.w3.org/2000/svg">
      <rect width="58" height="58" fill="#090d16"/>
      <circle cx="29" cy="29" r="24" fill="${bgAccent}" opacity="0.7"/>
      <!-- Jacket Collar -->
      <path d="M8 58 L14 43 L22 47 L29 53 L36 47 L44 43 L50 58 Z" fill="#1e293b" stroke="#020617" stroke-width="2"/>
      <path d="M14 43 L20 50 M44 43 L38 50" stroke="${visorColor}" stroke-width="2" stroke-linecap="round"/>
      <!-- Neck & Head -->
      <rect x="24" y="38" width="10" height="10" fill="#cbd5e1"/>
      <path d="M18 22 Q18 11 29 11 Q40 11 40 22 L39 36 Q39 44 29 45 Q19 44 19 36 Z" fill="#e2e8f0" stroke="#020617" stroke-width="2"/>
      <!-- Cyber Hair -->
      ${
        isKira
          ? `<path d="M16 25 Q15 9 30 9 Q44 9 43 26 L40 18 L32 16 L24 19 Z" fill="${hairColor}" stroke="#020617" stroke-width="1.8"/>`
          : `<path d="M17 22 Q19 9 29 9 Q39 9 41 22 L35 16 L23 16 Z" fill="#0f172a" stroke="${hairColor}" stroke-width="1.6"/>`
      }
      <!-- Cybernetic Visor -->
      <rect x="19" y="22" width="20" height="9" rx="3" fill="#020617" stroke="${visorColor}" stroke-width="1.8"/>
      <line x1="22" y1="26.5" x2="36" y2="26.5" stroke="${visorColor}" stroke-width="2.2" stroke-linecap="round"/>
      ${mood === 'shocked' ? `<path d="M12 16 L17 20 M46 16 L41 20" stroke="#fbbf24" stroke-width="2" stroke-linecap="round"/>` : ''}
      <!-- Cheek Cyber Seam -->
      <path d="M21 33 L24 36 M37 33 L34 36" stroke="#64748b" stroke-width="1.3" stroke-linecap="round"/>
      <!-- Mouth -->
      <path d="${mouthPath}" fill="${mood === 'shocked' ? '#020617' : 'none'}" stroke="#0f172a" stroke-width="2" stroke-linecap="round"/>
    </svg>
  `;
}
