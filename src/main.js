import {
  JOBS,
  TOOLS,
  createJobState,
  getChecklistItems,
  computeGrade,
  renderClientPortrait
} from './jobs.js';
import { sound } from './audio.js';
import { Proto2D } from './proto2d/Proto2D.js';
import { Proto3D } from './proto3d/Proto3D.js';

const els = {
  canvas2d: document.getElementById('canvas-2d'),
  canvas3d: document.getElementById('canvas-3d'),

  btnMode2d: document.getElementById('btn-mode-2d'),
  btnMode3d: document.getElementById('btn-mode-3d'),
  btnJobVex: document.getElementById('btn-job-vex'),
  btnJobKira: document.getElementById('btn-job-kira'),

  shadingControls: document.getElementById('shading-controls'),
  btnShadePbr: document.getElementById('btn-shade-pbr'),
  btnShadeCel: document.getElementById('btn-shade-cel'),
  btnResetCam: document.getElementById('btn-reset-cam'),

  btnMute: document.getElementById('btn-mute'),
  muteIcon: document.getElementById('mute-icon'),
  muteLabel: document.getElementById('mute-label'),
  btnResetJob: document.getElementById('btn-reset-job'),

  hudTimer: document.getElementById('hud-timer'),
  hudPayout: document.getElementById('hud-payout'),
  hudSyncVal: document.getElementById('hud-sync-val'),
  hudSyncBar: document.getElementById('hud-sync-bar'),
  syncBarWrap: document.getElementById('sync-bar-wrap'),
  syncIcon: document.getElementById('sync-status-icon'),

  hudTempVal: document.getElementById('hud-temp-val'),
  hudTempBar: document.getElementById('hud-temp-bar'),
  tempBarWrap: document.getElementById('temp-bar-wrap'),
  tempIcon: document.getElementById('temp-status-icon'),

  clientPortrait: document.getElementById('client-portrait'),
  clientName: document.getElementById('client-name'),
  clientJobTitle: document.getElementById('client-job-title'),
  clientDialogue: document.getElementById('client-dialogue'),
  hudChecklist: document.getElementById('hud-checklist'),

  hintStepText: document.getElementById('hint-step-text'),
  hintControlsText: document.getElementById('hint-controls-text'),

  toolButtons: Array.from(document.querySelectorAll('.tool-btn')),

  completeModal: document.getElementById('complete-modal'),
  modalGrade: document.getElementById('modal-grade'),
  modalSync: document.getElementById('modal-sync'),
  modalTime: document.getElementById('modal-time'),
  modalPayout: document.getElementById('modal-payout'),
  modalQuote: document.getElementById('modal-quote'),
  btnModalSwitch: document.getElementById('btn-modal-switch'),
  btnModalReplay: document.getElementById('btn-modal-replay'),
  btnModalNext: document.getElementById('btn-modal-next')
};

let currentMode = '2d'; // '2d' | '3d'
let currentJobId = 'vex';
let currentTool = 'driver';
let currentShading = 'pbr';
let jobState = createJobState(currentJobId);
let lastRenderedSecond = -1;

const callbacks = {
  onTick: () => {
    const sec = Math.floor(jobState.elapsed);
    if (sec !== lastRenderedSecond) {
      lastRenderedSecond = sec;
      els.hudTimer.textContent = formatTime(sec);
    }
  },
  onStateChanged: () => {
    renderHud();
  },
  onDialogue: (text, mood = 'calm') => {
    jobState.dialogue = text;
    jobState.mood = mood;
    renderHud();
  },
  onComplete: () => {
    sound.playSuccess();
    renderHud();
    openCompleteModal();
  }
};

const proto2d = new Proto2D(els.canvas2d, callbacks);
const proto3d = new Proto3D(els.canvas3d, callbacks);

function formatTime(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const mins = String(Math.floor(s / 60)).padStart(2, '0');
  const secs = String(s % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

function getActiveProto() {
  return currentMode === '2d' ? proto2d : proto3d;
}

function startJob(jobId) {
  currentJobId = jobId;
  jobState = createJobState(jobId);
  lastRenderedSecond = -1;

  if (els.completeModal.open) {
    els.completeModal.close();
  }

  proto2d.setState(jobState);
  proto3d.setState(jobState);
  setTool('driver', false);

  els.btnJobVex.classList.toggle('is-active', jobId === 'vex');
  els.btnJobVex.setAttribute('aria-pressed', String(jobId === 'vex'));
  els.btnJobKira.classList.toggle('is-active', jobId === 'kira');
  els.btnJobKira.setAttribute('aria-pressed', String(jobId === 'kira'));

  renderHud();
}

function setMode(mode) {
  if (mode === currentMode) return;
  currentMode = mode;
  sound.playClick();

  const is2d = mode === '2d';
  els.canvas2d.classList.toggle('is-hidden', !is2d);
  els.canvas3d.classList.toggle('is-hidden', is2d);
  els.shadingControls.classList.toggle('is-hidden', is2d);
  els.btnResetCam.classList.toggle('is-hidden', is2d);

  els.btnMode2d.classList.toggle('is-active', is2d);
  els.btnMode2d.setAttribute('aria-pressed', String(is2d));
  els.btnMode3d.classList.toggle('is-active', !is2d);
  els.btnMode3d.setAttribute('aria-pressed', String(!is2d));

  els.hintControlsText.textContent = is2d
    ? 'LMB: Use Tool / Drag Parts • 1-5: Switch Tools • R: Reset'
    : 'LMB: Use Tool / Drag Parts • RMB Drag: Orbit Camera • Scroll: Zoom • 1-5: Tools';

  if (is2d) {
    proto3d.pause();
    proto2d.setState(jobState);
    proto2d.setTool(currentTool);
    proto2d.resume();
  } else {
    proto2d.pause();
    proto3d.setState(jobState);
    proto3d.setTool(currentTool);
    proto3d.setShadingMode(currentShading);
    proto3d.resume();
  }
}

function setTool(toolId, playSfx = true) {
  currentTool = toolId;
  if (playSfx) sound.playClick();

  for (const btn of els.toolButtons) {
    const active = btn.dataset.tool === toolId;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  }

  proto2d.setTool(toolId);
  proto3d.setTool(toolId);
}

function setShading(mode) {
  currentShading = mode;
  sound.playClick();
  const isPbr = mode === 'pbr';
  els.btnShadePbr.classList.toggle('is-active', isPbr);
  els.btnShadePbr.setAttribute('aria-pressed', String(isPbr));
  els.btnShadeCel.classList.toggle('is-active', !isPbr);
  els.btnShadeCel.setAttribute('aria-pressed', String(!isPbr));
  proto3d.setShadingMode(mode);
}

function renderHud() {
  const def = JOBS[jobState.jobId];
  const syncPct = Math.round(jobState.sync);
  const tempVal = Math.round(jobState.temp);
  const payout = Math.round(def.basePay * (0.5 + (syncPct / 100) * 0.5));

  els.hudTimer.textContent = formatTime(jobState.elapsed);
  els.hudPayout.textContent = `¥${payout.toLocaleString()}`;

  els.hudSyncVal.textContent = `${syncPct}%`;
  els.hudSyncBar.style.width = `${syncPct}%`;
  els.syncBarWrap.setAttribute('aria-valuenow', String(syncPct));
  els.hudSyncBar.classList.toggle('is-warn', syncPct < 80 && syncPct >= 55);
  els.hudSyncBar.classList.toggle('is-crit', syncPct < 55);
  els.syncIcon.textContent = syncPct < 55 ? '⚠️' : '⚡';

  const tempPct = Math.max(4, Math.min(100, ((tempVal - 20) / 100) * 100));
  els.hudTempVal.textContent = `${tempVal}°C`;
  els.hudTempBar.style.width = `${tempPct}%`;
  els.tempBarWrap.setAttribute('aria-valuenow', String(tempVal));
  els.hudTempBar.classList.toggle('is-hot', tempVal > 42);
  els.tempIcon.textContent = tempVal > 75 ? '🔥' : '🌡️';

  els.clientName.textContent = def.clientName;
  els.clientJobTitle.textContent = def.title;
  els.clientDialogue.textContent = jobState.dialogue;
  els.clientPortrait.innerHTML = renderClientPortrait(def.id, jobState.mood);

  const items = getChecklistItems(jobState);
  els.hudChecklist.innerHTML = '';
  let activeHint = 'Operation complete! Review results or switch modes.';

  for (const item of items) {
    const li = document.createElement('li');
    li.className = 'checklist-item';
    if (item.done) li.classList.add('is-done');
    if (item.current) {
      li.classList.add('is-current');
      activeHint = item.hint;
    }

    const box = document.createElement('span');
    box.className = 'check-box';
    box.setAttribute('aria-hidden', 'true');
    box.textContent = item.done ? '✓' : item.current ? '▶' : ' ';

    const label = document.createElement('span');
    label.textContent = item.label;

    li.append(box, label);
    els.hudChecklist.appendChild(li);
  }

  els.hintStepText.textContent = activeHint;
}

function openCompleteModal() {
  const def = JOBS[jobState.jobId];
  const syncPct = Math.round(jobState.sync);
  const payout = Math.round(def.basePay * (0.5 + (syncPct / 100) * 0.5));
  const grade = computeGrade(syncPct, jobState.elapsed);

  els.modalGrade.textContent = grade;
  els.modalSync.textContent = `${syncPct}%`;
  els.modalTime.textContent = formatTime(jobState.elapsed);
  els.modalPayout.textContent = `¥${payout.toLocaleString()}`;
  els.modalQuote.textContent = def.lines.onComplete;
  els.btnModalSwitch.textContent = currentMode === '2d' ? 'Try Same Job in 3D' : 'Try Same Job in Clean 2D';

  if (!els.completeModal.open) {
    els.completeModal.showModal();
  }
}

// Event Wiring
els.btnMode2d.addEventListener('click', () => setMode('2d'));
els.btnMode3d.addEventListener('click', () => setMode('3d'));

els.btnJobVex.addEventListener('click', () => {
  sound.playClick();
  startJob('vex');
});
els.btnJobKira.addEventListener('click', () => {
  sound.playClick();
  startJob('kira');
});

els.btnShadePbr.addEventListener('click', () => setShading('pbr'));
els.btnShadeCel.addEventListener('click', () => setShading('cel'));
els.btnResetCam.addEventListener('click', () => {
  sound.playClick();
  proto3d.resetCamera();
});

els.btnMute.addEventListener('click', () => {
  const nextMuted = !sound.muted;
  sound.setMuted(nextMuted);
  els.btnMute.setAttribute('aria-pressed', String(nextMuted));
  els.muteIcon.textContent = nextMuted ? '🔇' : '🔊';
  els.muteLabel.textContent = nextMuted ? 'Muted' : 'SFX On';
  if (!nextMuted) sound.playClick();
});

els.btnResetJob.addEventListener('click', () => {
  sound.playClick();
  startJob(currentJobId);
});

for (const btn of els.toolButtons) {
  btn.addEventListener('click', () => setTool(btn.dataset.tool));
}

els.btnModalReplay.addEventListener('click', () => {
  sound.playClick();
  startJob(currentJobId);
});

els.btnModalNext.addEventListener('click', () => {
  sound.playClick();
  startJob(currentJobId === 'vex' ? 'kira' : 'vex');
});

els.btnModalSwitch.addEventListener('click', () => {
  const targetMode = currentMode === '2d' ? '3d' : '2d';
  startJob(currentJobId);
  setMode(targetMode);
});

window.addEventListener('keydown', (e) => {
  if (e.target && ['INPUT', 'TEXTAREA'].includes(e.target.tagName)) return;
  const toolMatch = TOOLS.find((t) => t.key === e.key);
  if (toolMatch) {
    setTool(toolMatch.id);
    return;
  }
  if (e.key === 'r' || e.key === 'R') {
    sound.playClick();
    startJob(currentJobId);
  }
});

// Boot
startJob('vex');
proto2d.resume();
getActiveProto();
