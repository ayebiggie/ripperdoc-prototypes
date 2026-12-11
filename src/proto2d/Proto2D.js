import { JOBS, getSurgeryStep } from '../jobs.js';
import { sound } from '../audio.js';

const VW = 1280;
const VH = 720;
const INK = '#070b14';

// Logical layout inside the safe central arena (avoids left HUD & right Client Comms)
const MAT = { x: 268, y: 58, w: 636, h: 406 };
const ARM_CX = 528;
const ARM_CY = 258;

const BAY = { x: 415, y: 186, w: 226, h: 144 };
const HATCH_HINGE_Y = 178;

const BOLT_OFFSETS = [
  { dx: -95, dy: -56 },
  { dx: 95, dy: -56 },
  { dx: -95, dy: 56 },
  { dx: 95, dy: 56 }
];

const WIRE_ANCHORS = [
  { y: 214 },
  { y: 258 },
  { y: 302 }
];

const SERVO_SOCKET = { x: 538, y: 258, w: 96, h: 72 };
const SOLDER_PADS = [
  { id: 0, x: 505, y: 220 },
  { id: 1, x: 571, y: 220 },
  { id: 2, x: 538, y: 298 }
];

const SCRAP_BIN = { x: 786, y: 486, w: 130, h: 132 };
const PARTS_TRAY = { x: 274, y: 500, w: 492, h: 112 };
const NEW_PART_HOME = { x: 368, y: 556 };

export class Proto2D {
  constructor(canvas, callbacks) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.cb = callbacks;

    this.state = null;
    this.tool = 'driver';
    this.active = false;
    this.rafId = 0;
    this.lastTs = 0;

    // Visual animation state
    this.hatchAnim = 0; // 0 = closed, 1 = open
    this.boltAnim = [0, 0, 0, 0]; // 0 = seated, 1 = popped
    this.gearAngle = 0;
    this.shake = 0;
    this.flashAlpha = 0;
    this.flashColor = '#ef4444';

    this.pointer = { x: VW / 2, y: VH / 2, inside: false, down: false };
    this.drag = null; // { kind: 'old' | 'new', x, y, vx, vy, offsetX, offsetY }
    this.hoverTarget = null;
    this.particles = [];
    this.smokeTimer = 0;
    this.weldFeedbackCooldown = 0;

    this.view = { scale: 1, ox: 0, oy: 0, w: VW, h: VH };

    this._onPointerMove = this._handlePointerMove.bind(this);
    this._onPointerDown = this._handlePointerDown.bind(this);
    this._onPointerUp = this._handlePointerUp.bind(this);
    this._onPointerLeave = () => {
      this.pointer.inside = false;
      this.pointer.down = false;
      this.drag = null;
    };
    this._loop = this._tick.bind(this);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.canvas);
    this.bindEvents();
    this.resize();
  }

  bindEvents() {
    this.canvas.addEventListener('pointermove', this._onPointerMove);
    this.canvas.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointerup', this._onPointerUp);
    this.canvas.addEventListener('pointerleave', this._onPointerLeave);
  }

  destroy() {
    this.pause();
    this.resizeObserver.disconnect();
    this.canvas.removeEventListener('pointermove', this._onPointerMove);
    this.canvas.removeEventListener('pointerdown', this._onPointerDown);
    window.removeEventListener('pointerup', this._onPointerUp);
    this.canvas.removeEventListener('pointerleave', this._onPointerLeave);
  }

  setState(state) {
    this.state = state;
    this.hatchAnim = state.hatchState === 'open' ? 1 : 0;
    this.boltAnim = state.bolts.map((b) => (b ? 0 : 1));
    this.drag = null;
    this.particles = [];
    this.shake = 0;
  }

  setTool(toolId) {
    this.tool = toolId;
    if (toolId !== 'grab') {
      this.drag = null;
    }
  }

  resume() {
    if (this.active) return;
    this.active = true;
    this.resize();
    this.lastTs = performance.now();
    this.rafId = requestAnimationFrame(this._loop);
  }

  pause() {
    this.active = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const scale = Math.min(w / VW, h / VH);
    this.view = {
      scale,
      ox: (w - VW * scale) * 0.5,
      oy: (h - VH * scale) * 0.5,
      w,
      h
    };
  }

  toVirtual(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    return {
      x: (sx - this.view.ox) / this.view.scale,
      y: (sy - this.view.oy) / this.view.scale
    };
  }

  _handlePointerMove(e) {
    const pt = this.toVirtual(e.clientX, e.clientY);
    if (this.drag) {
      const nextX = pt.x - this.drag.offsetX;
      const nextY = pt.y - this.drag.offsetY;
      this.drag.vx = (nextX - this.drag.x) * 0.45;
      this.drag.vy = (nextY - this.drag.y) * 0.45;
      this.drag.x = nextX;
      this.drag.y = nextY;
    }
    this.pointer.x = pt.x;
    this.pointer.y = pt.y;
    this.pointer.inside = true;
    this._updateHover();
  }

  _handlePointerDown(e) {
    if (e.button !== 0 || !this.state || this.state.completed) return;
    const pt = this.toVirtual(e.clientX, e.clientY);
    this.pointer.x = pt.x;
    this.pointer.y = pt.y;
    this.pointer.inside = true;
    this.pointer.down = true;
    this._updateHover();

    const s = this.state;
    const def = JOBS[s.jobId];

    // 1. Hex Driver: unscrew bolts OR close & lock hatch at the end
    if (this.tool === 'driver') {
      if (s.hatchState === 'closed') {
        for (let i = 0; i < 4; i++) {
          if (!s.bolts[i]) continue;
          const bx = ARM_CX + BOLT_OFFSETS[i].dx;
          const by = ARM_CY + BOLT_OFFSETS[i].dy;
          if (Math.hypot(pt.x - bx, pt.y - by) <= 22) {
            s.bolts[i] = false;
            sound.playBolt();
            this._spawnParticles(bx, by, 10, '#38bdf8', 110);
            if (s.bolts.every((b) => !b)) {
              s.hatchState = 'open';
              sound.playHatch();
              this.shake = 5;
              this.cb.onDialogue(def.lines.onHatchOpen, 'calm');
            }
            this.cb.onStateChanged();
            return;
          }
        }
      } else if (s.hatchState === 'open' && getSurgeryStep(s) === 4 && s.temp <= 38) {
        if (this._hitOpenHatch(pt.x, pt.y)) {
          this._lockHatchAndFinish();
          return;
        }
      }
    }

    // Allow clicking the open hatch to close it at final step even with grab tool
    if (
      (this.tool === 'grab' || this.tool === 'coolant') &&
      s.hatchState === 'open' &&
      getSurgeryStep(s) === 4 &&
      s.temp <= 38 &&
      this._hitOpenHatch(pt.x, pt.y)
    ) {
      this._lockHatchAndFinish();
      return;
    }

    // 2. Wire Cutters: cut wires
    if (this.tool === 'cutter' && s.hatchState === 'open') {
      for (let i = 0; i < s.wires.length; i++) {
        const w = s.wires[i];
        if (w.cut) continue;
        const wy = WIRE_ANCHORS[i].y;
        if (pt.x >= BAY.x + 12 && pt.x <= BAY.x + 88 && Math.abs(pt.y - wy) <= 15) {
          w.cut = true;
          if (w.type === 'burnt') {
            sound.playSnip();
            this._spawnParticles(BAY.x + 48, wy, 12, '#fbbf24', 140);
            const allBurntDone = s.wires.filter((x) => x.type === 'burnt').every((x) => x.cut);
            if (allBurntDone) {
              this.cb.onDialogue(def.lines.onGoodSnip, 'happy');
            }
          } else {
            // Shock!
            sound.playShock();
            s.sync = Math.max(0, s.sync - 15);
            this.shake = 12;
            this.flashAlpha = 0.45;
            this.flashColor = '#ef4444';
            this._spawnParticles(BAY.x + 48, wy, 20, '#22d3ee', 210);
            this.cb.onDialogue(def.lines.onBadSnip, 'shocked');
          }
          this.cb.onStateChanged();
          return;
        }
      }
    }

    // 3. Extractor / Grab: drag old fried servo or new chrome part
    if (this.tool === 'grab') {
      const burntDone = s.wires.filter((x) => x.type === 'burnt').every((x) => x.cut);
      if (
        s.hatchState === 'open' &&
        burntDone &&
        s.oldServoState === 'installed' &&
        this._hitRect(pt.x, pt.y, SERVO_SOCKET.x - 52, SERVO_SOCKET.y - 40, 104, 80)
      ) {
        sound.playPickup();
        s.oldServoState = 'removed';
        this.drag = {
          kind: 'old',
          x: SERVO_SOCKET.x,
          y: SERVO_SOCKET.y,
          vx: 0,
          vy: 0,
          offsetX: pt.x - SERVO_SOCKET.x,
          offsetY: pt.y - SERVO_SOCKET.y
        };
        this.cb.onStateChanged();
        return;
      }

      if (
        s.oldServoState === 'scrapped' &&
        s.newServoState === 'tray' &&
        Math.hypot(pt.x - NEW_PART_HOME.x, pt.y - NEW_PART_HOME.y) <= 58
      ) {
        sound.playPickup();
        this.drag = {
          kind: 'new',
          x: NEW_PART_HOME.x,
          y: NEW_PART_HOME.y,
          vx: 0,
          vy: 0,
          offsetX: pt.x - NEW_PART_HOME.x,
          offsetY: pt.y - NEW_PART_HOME.y
        };
        return;
      }
    }
  }

  _handlePointerUp() {
    this.pointer.down = false;
    if (!this.drag || !this.state) return;

    const s = this.state;
    const def = JOBS[s.jobId];
    const d = this.drag;
    this.drag = null;

    if (d.kind === 'old') {
      if (
        this._hitRect(
          d.x,
          d.y,
          SCRAP_BIN.x - 24,
          SCRAP_BIN.y - 24,
          SCRAP_BIN.w + 48,
          SCRAP_BIN.h + 48
        )
      ) {
        s.oldServoState = 'scrapped';
        sound.playSnap();
        this._spawnParticles(SCRAP_BIN.x + SCRAP_BIN.w / 2, SCRAP_BIN.y + 40, 16, '#f59e0b', 150);
        this.cb.onDialogue(def.lines.onOldRemoved, 'happy');
      } else {
        s.oldServoState = 'installed';
      }
      this.cb.onStateChanged();
      return;
    }

    if (d.kind === 'new') {
      if (
        s.hatchState === 'open' &&
        Math.hypot(d.x - SERVO_SOCKET.x, d.y - SERVO_SOCKET.y) <= 78
      ) {
        s.newServoState = 'installed';
        sound.playSnap();
        this.shake = 6;
        this._spawnParticles(SERVO_SOCKET.x, SERVO_SOCKET.y, 18, def.accent, 160);
        this.cb.onDialogue(def.lines.onNewInstalled, 'calm');
      }
      this.cb.onStateChanged();
    }
  }

  _lockHatchAndFinish() {
    const s = this.state;
    const def = JOBS[s.jobId];
    s.hatchState = 'locked';
    s.completed = true;
    s.mood = 'happy';
    sound.playHatch();
    this.shake = 7;
    this._spawnParticles(ARM_CX, ARM_CY, 26, '#10b981', 200);
    this.cb.onDialogue(def.lines.onComplete, 'happy');
    this.cb.onComplete();
  }

  _hitRect(px, py, x, y, w, h) {
    return px >= x && px <= x + w && py >= y && py <= y + h;
  }

  _hitOpenHatch(px, py) {
    return this._hitRect(px, py, BAY.x - 10, HATCH_HINGE_Y - 125, BAY.w + 20, 130);
  }

  _updateHover() {
    if (!this.state) {
      this.hoverTarget = null;
      return;
    }
    const pt = this.pointer;
    const s = this.state;
    this.hoverTarget = null;

    if (this.tool === 'driver' && s.hatchState === 'closed') {
      for (let i = 0; i < 4; i++) {
        if (!s.bolts[i]) continue;
        const bx = ARM_CX + BOLT_OFFSETS[i].dx;
        const by = ARM_CY + BOLT_OFFSETS[i].dy;
        if (Math.hypot(pt.x - bx, pt.y - by) <= 22) {
          this.hoverTarget = { type: 'bolt', index: i };
          return;
        }
      }
    }

    if (this.tool === 'cutter' && s.hatchState === 'open') {
      for (let i = 0; i < s.wires.length; i++) {
        if (s.wires[i].cut) continue;
        const wy = WIRE_ANCHORS[i].y;
        if (pt.x >= BAY.x + 12 && pt.x <= BAY.x + 88 && Math.abs(pt.y - wy) <= 15) {
          this.hoverTarget = { type: 'wire', index: i };
          return;
        }
      }
    }

    if (this.tool === 'grab') {
      const burntDone = s.wires.filter((x) => x.type === 'burnt').every((x) => x.cut);
      if (
        s.hatchState === 'open' &&
        burntDone &&
        s.oldServoState === 'installed' &&
        this._hitRect(pt.x, pt.y, SERVO_SOCKET.x - 52, SERVO_SOCKET.y - 40, 104, 80)
      ) {
        this.hoverTarget = { type: 'oldServo' };
        return;
      }
      if (
        s.oldServoState === 'scrapped' &&
        s.newServoState === 'tray' &&
        Math.hypot(pt.x - NEW_PART_HOME.x, pt.y - NEW_PART_HOME.y) <= 58
      ) {
        this.hoverTarget = { type: 'newServo' };
        return;
      }
    }

    if (this.tool === 'welder' && s.newServoState === 'installed') {
      for (const pad of SOLDER_PADS) {
        if (Math.hypot(pt.x - pad.x, pt.y - pad.y) <= 24) {
          this.hoverTarget = { type: 'pad', index: pad.id };
          return;
        }
      }
    }

    if (s.hatchState === 'open' && getSurgeryStep(s) === 4 && s.temp <= 38) {
      if (this._hitOpenHatch(pt.x, pt.y)) {
        this.hoverTarget = { type: 'hatchClose' };
      }
    }
  }

  _spawnParticles(x, y, count, color, speed = 130) {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (0.3 + Math.random() * 0.7) * speed;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life: 0.28 + Math.random() * 0.35,
        maxLife: 0.63,
        size: 2.5 + Math.random() * 3.5,
        color,
        kind: 'spark'
      });
    }
  }

  _spawnMist(x, y) {
    for (let i = 0; i < 3; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 25 + Math.random() * 65;
      this.particles.push({
        x: x + (Math.random() - 0.5) * 20,
        y: y + (Math.random() - 0.5) * 20,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 20,
        life: 0.45 + Math.random() * 0.3,
        maxLife: 0.75,
        size: 7 + Math.random() * 9,
        color: '#67e8f9',
        kind: 'mist'
      });
    }
  }

  _tick(ts) {
    if (!this.active) return;
    const dt = Math.min(0.05, Math.max(0.001, (ts - this.lastTs) / 1000));
    this.lastTs = ts;

    this._update(dt);
    this._render();

    this.rafId = requestAnimationFrame(this._loop);
  }

  _update(dt) {
    if (!this.state) return;
    const s = this.state;
    const def = JOBS[s.jobId];

    this.gearAngle += dt * 1.4;
    this.shake = Math.max(0, this.shake - dt * 26);
    this.flashAlpha = Math.max(0, this.flashAlpha - dt * 1.4);
    this.weldFeedbackCooldown = Math.max(0, this.weldFeedbackCooldown - dt);

    // Animate hatch & bolts smoothly
    const targetHatch = s.hatchState === 'open' ? 1 : 0;
    this.hatchAnim += (targetHatch - this.hatchAnim) * Math.min(1, dt * 11);
    for (let i = 0; i < 4; i++) {
      const target = s.bolts[i] ? 0 : 1;
      this.boltAnim[i] += (target - this.boltAnim[i]) * Math.min(1, dt * 14);
    }

    if (!s.completed) {
      s.elapsed += dt;
      this.cb.onTick(dt);
    }

    // Smoke from fried servo while still present
    if (s.hatchState === 'open' && s.oldServoState === 'installed') {
      this.smokeTimer += dt;
      if (this.smokeTimer >= 0.18) {
        this.smokeTimer = 0;
        this.particles.push({
          x: SERVO_SOCKET.x + (Math.random() - 0.5) * 24,
          y: SERVO_SOCKET.y - 10,
          vx: (Math.random() - 0.5) * 16,
          vy: -32 - Math.random() * 18,
          life: 0.7,
          maxLife: 0.7,
          size: 8 + Math.random() * 6,
          color: '#64748b',
          kind: 'mist'
        });
      }
    }

    // Continuous Micro-Welder
    if (!s.completed && this.pointer.down && this.tool === 'welder' && s.newServoState === 'installed') {
      const pad = SOLDER_PADS.find((p) => Math.hypot(this.pointer.x - p.x, this.pointer.y - p.y) <= 26);
      if (pad) {
        const idx = pad.id;
        const wasDone = s.solderProgress[idx] >= 1;
        s.solderProgress[idx] += def.weldSpeed * dt;
        s.temp = Math.min(120, s.temp + def.heatPerSec * dt);
        sound.playWeldTick();

        if (Math.random() < 0.75) {
          this._spawnParticles(pad.x, pad.y, 2, '#fbbf24', 170);
        }

        if (!wasDone && s.solderProgress[idx] >= 1) {
          sound.playWeldComplete();
          this._spawnParticles(pad.x, pad.y, 12, '#10b981', 140);
          if (s.solderProgress.every((p) => p >= 1)) {
            s.needsCooling = true;
            s.temp = Math.max(s.temp, 86);
            this.cb.onDialogue(def.lines.onWeldDone, 'calm');
          }
        }

        if (s.solderProgress[idx] > 1.25 && !s.solderScorched[idx]) {
          s.solderScorched[idx] = true;
          s.sync = Math.max(0, s.sync - 6);
          sound.playShock();
          this.shake = 9;
          this.flashAlpha = 0.35;
          this.flashColor = '#f97316';
          this.cb.onDialogue(def.lines.onOverheat, 'shocked');
        } else if (s.temp > 105 && this.weldFeedbackCooldown <= 0) {
          this.weldFeedbackCooldown = 1.1;
          s.sync = Math.max(0, s.sync - 3);
          this.cb.onDialogue(def.lines.onOverheat, 'shocked');
        }

        this.cb.onStateChanged();
      }
    }

    // Continuous Cryo Coolant
    if (
      !s.completed &&
      this.pointer.down &&
      this.tool === 'coolant' &&
      s.hatchState === 'open' &&
      this._hitRect(this.pointer.x, this.pointer.y, BAY.x, BAY.y, BAY.w, BAY.h)
    ) {
      sound.playCoolant();
      this._spawnMist(this.pointer.x, this.pointer.y);
      if (s.temp > 30) {
        const prevTemp = s.temp;
        s.temp = Math.max(30, s.temp - 38 * dt);
        if (prevTemp > 38 && s.temp <= 38 && s.solderProgress.every((p) => p >= 1)) {
          this.cb.onDialogue(def.lines.onCooled, 'happy');
        }
        this.cb.onStateChanged();
      }
    }

    // Update particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.kind === 'spark') {
        p.vy += 240 * dt;
      }
    }
  }

  _render() {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.view.w, this.view.h);

    ctx.save();
    ctx.translate(this.view.ox, this.view.oy);
    ctx.scale(this.view.scale, this.view.scale);

    if (this.shake > 0.2) {
      ctx.translate((Math.random() - 0.5) * this.shake, (Math.random() - 0.5) * this.shake);
    }

    this._drawWorkbenchBackdrop(ctx);
    this._drawSurgicalMat(ctx);
    this._drawScrapBin(ctx);
    this._drawPartsTray(ctx);
    this._drawForearmAssembly(ctx);
    this._drawDraggedItem(ctx);
    this._drawParticles(ctx);
    this._drawToolCursor(ctx);

    if (this.flashAlpha > 0.01) {
      ctx.fillStyle = this.flashColor;
      ctx.globalAlpha = this.flashAlpha;
      ctx.fillRect(0, 0, VW, VH);
      ctx.globalAlpha = 1;
    }

    ctx.restore();
  }

  _drawWorkbenchBackdrop(ctx) {
    const bg = ctx.createRadialGradient(540, 300, 80, 540, 340, 740);
    bg.addColorStop(0, '#162238');
    bg.addColorStop(1, '#080d17');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, VW, VH);

    // Subtle tabletop seam lines
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
    ctx.lineWidth = 2;
    for (let x = 180; x < VW; x += 220) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, VH);
      ctx.stroke();
    }
  }

  _drawSurgicalMat(ctx) {
    // Drop shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    this._roundRect(ctx, MAT.x + 6, MAT.y + 8, MAT.w, MAT.h, 18);
    ctx.fill();

    // Base steel mat
    const matGrad = ctx.createLinearGradient(MAT.x, MAT.y, MAT.x, MAT.y + MAT.h);
    matGrad.addColorStop(0, '#1a263b');
    matGrad.addColorStop(1, '#111a2b');
    ctx.fillStyle = matGrad;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 4;
    this._roundRect(ctx, MAT.x, MAT.y, MAT.w, MAT.h, 18);
    ctx.fill();
    ctx.stroke();

    // Inner neon trim
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.4)';
    ctx.lineWidth = 2;
    this._roundRect(ctx, MAT.x + 10, MAT.y + 10, MAT.w - 20, MAT.h - 20, 12);
    ctx.stroke();

    // Blueprint grid
    ctx.save();
    ctx.beginPath();
    this._roundRect(ctx, MAT.x + 12, MAT.y + 12, MAT.w - 24, MAT.h - 24, 10);
    ctx.clip();
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.09)';
    ctx.lineWidth = 1;
    for (let x = MAT.x + 12; x < MAT.x + MAT.w; x += 28) {
      ctx.beginPath();
      ctx.moveTo(x, MAT.y + 12);
      ctx.lineTo(x, MAT.y + MAT.h - 12);
      ctx.stroke();
    }
    for (let y = MAT.y + 12; y < MAT.y + MAT.h; y += 28) {
      ctx.beginPath();
      ctx.moveTo(MAT.x + 12, y);
      ctx.lineTo(MAT.x + MAT.w - 12, y);
      ctx.stroke();
    }
    ctx.restore();

    // Mat corner label (placed at bottom-left so open hatch never covers it)
    ctx.fillStyle = 'rgba(34, 211, 238, 0.65)';
    ctx.font = '700 11px "JetBrains Mono", monospace';
    ctx.fillText('NEURAL-PREP BAY // ANTI-STATIC MAT', MAT.x + 22, MAT.y + MAT.h - 18);
  }

  _drawScrapBin(ctx) {
    const isTarget = this.drag?.kind === 'old';
    const b = SCRAP_BIN;

    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    this._roundRect(ctx, b.x + 5, b.y + 7, b.w, b.h, 12);
    ctx.fill();

    ctx.fillStyle = isTarget ? '#451a03' : '#1e293b';
    ctx.strokeStyle = isTarget ? '#f59e0b' : INK;
    ctx.lineWidth = isTarget ? 4 : 3.5;
    this._roundRect(ctx, b.x, b.y, b.w, b.h, 12);
    ctx.fill();
    ctx.stroke();

    // Bin opening
    ctx.fillStyle = '#090d16';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.5;
    this._roundRect(ctx, b.x + 14, b.y + 38, b.w - 28, b.h - 54, 8);
    ctx.fill();
    ctx.stroke();

    // Hazard stripe header
    ctx.fillStyle = isTarget ? '#fbbf24' : '#f59e0b';
    ctx.font = '800 12px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText('SCRAP BIN', b.x + b.w / 2, b.y + 24);
    ctx.textAlign = 'left';

    if (this.state?.oldServoState === 'scrapped') {
      ctx.save();
      ctx.translate(b.x + b.w / 2, b.y + 98);
      ctx.rotate(-0.22);
      this._drawServoSprite(ctx, 0, 0, 'old', 0.68);
      ctx.restore();
    }
  }

  _drawPartsTray(ctx) {
    const t = PARTS_TRAY;
    const def = JOBS[this.state?.jobId || 'vex'];

    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    this._roundRect(ctx, t.x + 5, t.y + 7, t.w, t.h, 14);
    ctx.fill();

    const trayGrad = ctx.createLinearGradient(t.x, t.y, t.x, t.y + t.h);
    trayGrad.addColorStop(0, '#334155');
    trayGrad.addColorStop(1, '#1e293b');
    ctx.fillStyle = trayGrad;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3.5;
    this._roundRect(ctx, t.x, t.y, t.w, t.h, 14);
    ctx.fill();
    ctx.stroke();

    // 3 compartments
    const slotW = 148;
    for (let i = 0; i < 3; i++) {
      const sx = t.x + 18 + i * (slotW + 10);
      const sy = t.y + 14;
      ctx.fillStyle = '#0f172a';
      ctx.strokeStyle = i === 0 && this.state?.oldServoState === 'scrapped' && this.state?.newServoState === 'tray' ? def.accent : '#475569';
      ctx.lineWidth = 2.5;
      this._roundRect(ctx, sx, sy, slotW, t.h - 28, 9);
      ctx.fill();
      ctx.stroke();
    }

    // Slot 1: Required Chrome Implant
    if (this.state?.newServoState === 'tray' && this.drag?.kind !== 'new') {
      const hovered = this.hoverTarget?.type === 'newServo';
      ctx.save();
      ctx.translate(NEW_PART_HOME.x, NEW_PART_HOME.y - (hovered ? 4 : 0));
      ctx.scale(hovered ? 1.08 : 1, hovered ? 1.08 : 1);
      this._drawServoSprite(ctx, 0, 0, 'new', 0.92, def.accent);
      ctx.restore();
    }
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '700 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(def.partName.toUpperCase(), NEW_PART_HOME.x, t.y + t.h - 19);

    // Slot 2: Decorative Red-Lens Cyber Eye
    this._drawCyberEyeSprite(ctx, t.x + 246, t.y + 52);
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('KIROSHI OPTIC', t.x + 246, t.y + t.h - 19);

    // Slot 3: Decorative Neural Chip
    this._drawChipSprite(ctx, t.x + 402, t.y + 52);
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('BIOS CHIP v4', t.x + 402, t.y + t.h - 19);
    ctx.textAlign = 'left';
  }

  _drawForearmAssembly(ctx) {
    const s = this.state;
    const def = JOBS[s.jobId];

    // Surgical clamps holding arm on mat
    ctx.fillStyle = '#475569';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    this._roundRect(ctx, 348, ARM_CY - 82, 26, 164, 6);
    ctx.fill();
    ctx.stroke();
    this._roundRect(ctx, 678, ARM_CY - 74, 24, 148, 6);
    ctx.fill();
    ctx.stroke();

    // Forearm outer shadow
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    this._drawArmSilhouette(ctx, ARM_CX + 6, ARM_CY + 8);
    ctx.fill();

    // Forearm metallic cel-shaded shell
    const armGrad = ctx.createLinearGradient(0, ARM_CY - 85, 0, ARM_CY + 85);
    armGrad.addColorStop(0, '#94a3b8');
    armGrad.addColorStop(0.28, '#cbd5e1');
    armGrad.addColorStop(0.7, '#64748b');
    armGrad.addColorStop(1, '#334155');
    ctx.fillStyle = armGrad;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 4;
    this._drawArmSilhouette(ctx, ARM_CX, ARM_CY);
    ctx.fill();
    ctx.stroke();

    // Mechanical fingers / knuckles on right
    for (let i = -2; i <= 1; i++) {
      const fy = ARM_CY + i * 21 + 10;
      ctx.fillStyle = '#94a3b8';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3;
      this._roundRect(ctx, 731, fy - 8, 42 - Math.abs(i) * 4, 16, 6);
      ctx.fill();
      ctx.stroke();
    }

    // Glowing accent strips on cuff
    ctx.strokeStyle = def.accent;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(325, ARM_CY - 48);
    ctx.lineTo(388, ARM_CY - 48);
    ctx.moveTo(325, ARM_CY + 48);
    ctx.lineTo(388, ARM_CY + 48);
    ctx.stroke();

    // Internal recessed bay
    ctx.fillStyle = '#090e1a';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3.5;
    this._roundRect(ctx, BAY.x, BAY.y, BAY.w, BAY.h, 12);
    ctx.fill();
    ctx.stroke();

    // PCB traces & spinning mini-gears inside bay
    this._drawBayInternals(ctx, def);

    // 3 Wires
    this._drawWires(ctx);

    // Servo Socket
    const socketHighlight =
      (this.drag?.kind === 'new' && s.hatchState === 'open') ||
      (s.oldServoState === 'scrapped' && s.newServoState === 'tray');
    ctx.fillStyle = '#111827';
    ctx.strokeStyle = socketHighlight ? def.accent : '#334155';
    ctx.lineWidth = socketHighlight ? 3 : 2;
    this._roundRect(
      ctx,
      SERVO_SOCKET.x - SERVO_SOCKET.w / 2,
      SERVO_SOCKET.y - SERVO_SOCKET.h / 2,
      SERVO_SOCKET.w,
      SERVO_SOCKET.h,
      10
    );
    ctx.fill();
    ctx.stroke();

    // Installed Old or New Servo
    if (s.oldServoState === 'installed') {
      const hovered = this.hoverTarget?.type === 'oldServo';
      ctx.save();
      ctx.translate(SERVO_SOCKET.x, SERVO_SOCKET.y - (hovered ? 3 : 0));
      ctx.scale(hovered ? 1.05 : 1, hovered ? 1.05 : 1);
      this._drawServoSprite(ctx, 0, 0, 'old', 1);
      ctx.restore();
    } else if (s.newServoState === 'installed') {
      this._drawServoSprite(ctx, SERVO_SOCKET.x, SERVO_SOCKET.y, 'new', 1, def.accent);
      // Thermal heat glow overlay when hot
      if (s.temp > 42) {
        const heatAlpha = Math.min(0.65, (s.temp - 38) / 75);
        ctx.save();
        ctx.fillStyle = `rgba(239, 68, 68, ${heatAlpha})`;
        this._roundRect(
          ctx,
          SERVO_SOCKET.x - 42,
          SERVO_SOCKET.y - 30,
          84,
          60,
          8
        );
        ctx.fill();
        ctx.restore();
      }
      // 3 Solder Pads
      this._drawSolderPads(ctx);
    }

    // Hinged Titanium Hatch (scales up/flips upward as hatchAnim -> 1)
    this._drawHatch(ctx, def);
  }

  _drawArmSilhouette(ctx, cx, cy) {
    ctx.beginPath();
    ctx.moveTo(cx - 210, cy - 66);
    ctx.lineTo(cx + 150, cy - 56);
    ctx.quadraticCurveTo(cx + 215, cy - 46, cx + 215, cy);
    ctx.quadraticCurveTo(cx + 215, cy + 46, cx + 150, cy + 56);
    ctx.lineTo(cx - 210, cy + 66);
    ctx.quadraticCurveTo(cx - 235, cy, cx - 210, cy - 66);
    ctx.closePath();
  }

  _drawBayInternals(ctx, def) {
    ctx.save();
    ctx.beginPath();
    this._roundRect(ctx, BAY.x + 2, BAY.y + 2, BAY.w - 4, BAY.h - 4, 10);
    ctx.clip();

    // Circuit lines
    ctx.strokeStyle = 'rgba(16, 185, 129, 0.35)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(BAY.x + 12, BAY.y + 26);
    ctx.lineTo(BAY.x + 95, BAY.y + 26);
    ctx.lineTo(BAY.x + 115, BAY.y + 46);
    ctx.moveTo(BAY.x + 160, BAY.y + 122);
    ctx.lineTo(BAY.x + 212, BAY.y + 122);
    ctx.stroke();

    // Animated micro gear
    ctx.save();
    ctx.translate(BAY.x + 202, BAY.y + 34);
    ctx.rotate(this.gearAngle);
    ctx.fillStyle = '#64748b';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    for (let i = 0; i < 6; i++) {
      ctx.rotate(Math.PI / 3);
      ctx.fillRect(-3, -15, 6, 30);
    }
    ctx.beginPath();
    ctx.arc(0, 0, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = def.accent;
    ctx.beginPath();
    ctx.arc(0, 0, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.restore();
  }

  _drawWires(ctx) {
    const s = this.state;
    const t = performance.now() / 1000;

    for (let i = 0; i < s.wires.length; i++) {
      const w = s.wires[i];
      const y = WIRE_ANCHORS[i].y;
      const x0 = BAY.x + 12;
      const x1 = SERVO_SOCKET.x - 46;
      const hovered = this.hoverTarget?.type === 'wire' && this.hoverTarget.index === i;

      const isBurnt = w.type === 'burnt';
      const strokeColor = isBurnt ? (Math.sin(t * 14 + i) > 0 ? '#f97316' : '#ef4444') : '#22d3ee';

      ctx.lineCap = 'round';
      if (!w.cut) {
        // Ink outline
        ctx.strokeStyle = hovered ? '#ffffff' : INK;
        ctx.lineWidth = hovered ? 11 : 9;
        ctx.beginPath();
        ctx.moveTo(x0, y);
        ctx.quadraticCurveTo((x0 + x1) / 2, y + (i - 1) * 10, x1, y);
        ctx.stroke();

        // Wire body
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(x0, y);
        ctx.quadraticCurveTo((x0 + x1) / 2, y + (i - 1) * 10, x1, y);
        ctx.stroke();
      } else {
        // Split ends
        ctx.strokeStyle = INK;
        ctx.lineWidth = 8;
        ctx.beginPath();
        ctx.moveTo(x0, y);
        ctx.lineTo(x0 + 18, y + 6);
        ctx.moveTo(x1, y);
        ctx.lineTo(x1 - 16, y - 5);
        ctx.stroke();

        ctx.strokeStyle = '#64748b';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(x0, y);
        ctx.lineTo(x0 + 18, y + 6);
        ctx.moveTo(x1, y);
        ctx.lineTo(x1 - 16, y - 5);
        ctx.stroke();
      }
    }
  }

  _drawSolderPads(ctx) {
    const s = this.state;
    for (const pad of SOLDER_PADS) {
      const prog = s.solderProgress[pad.id];
      const scorched = s.solderScorched[pad.id];
      const hovered = this.hoverTarget?.type === 'pad' && this.hoverTarget.index === pad.id;

      // Copper ring
      ctx.fillStyle = scorched ? '#7c2d12' : prog >= 1 ? '#e2e8f0' : '#d97706';
      ctx.strokeStyle = hovered ? '#ffffff' : INK;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(pad.x, pad.y, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Solder bead in center
      if (prog > 0.05) {
        ctx.fillStyle = scorched ? '#f97316' : prog >= 1 ? '#10b981' : '#fbbf24';
        ctx.beginPath();
        ctx.arc(pad.x, pad.y, Math.min(7, 2 + prog * 5), 0, Math.PI * 2);
        ctx.fill();
      }

      // Progress arc
      if (prog > 0 && prog < 1.35) {
        ctx.strokeStyle = prog > 1.05 ? '#ef4444' : prog >= 1 ? '#10b981' : '#fbbf24';
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.arc(pad.x, pad.y, 15, -Math.PI / 2, -Math.PI / 2 + Math.min(1, prog) * Math.PI * 2);
        ctx.stroke();
      }
    }
  }

  _drawHatch(ctx, def) {
    const s = this.state;
    const open = this.hatchAnim;

    ctx.save();
    ctx.translate(BAY.x + BAY.w / 2, HATCH_HINGE_Y);
    // Flip upward into top hinge space
    const scaleY = 1 - open * 1.65;
    ctx.scale(1, Math.max(-0.72, scaleY));

    const hw = BAY.w + 16;
    const hh = BAY.h + 16;
    const readyClose = s.hatchState === 'open' && getSurgeryStep(s) === 4 && s.temp <= 38;
    const hoveredClose = this.hoverTarget?.type === 'hatchClose';

    const grad = ctx.createLinearGradient(0, 0, 0, hh);
    grad.addColorStop(0, '#cbd5e1');
    grad.addColorStop(1, '#64748b');

    ctx.fillStyle = grad;
    ctx.strokeStyle = readyClose ? (hoveredClose ? '#ffffff' : '#10b981') : INK;
    ctx.lineWidth = readyClose ? 4 : 3.5;
    this._roundRect(ctx, -hw / 2, 0, hw, hh, 12);
    ctx.fill();
    ctx.stroke();

    // Panel detail & warning stripe
    ctx.fillStyle = '#0f172a';
    this._roundRect(ctx, -64, 44, 128, 56, 8);
    ctx.fill();

    ctx.restore();

    // Draw upright label separately so swinging open never mirrors/inverts the text!
    const labelY = HATCH_HINGE_Y + 76 * Math.max(-0.72, scaleY);
    ctx.save();
    ctx.fillStyle = readyClose ? '#10b981' : def.accent;
    ctx.font = '800 11.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(open > 0.5 ? 'CLICK TO SEAL' : 'NEURAL SERVO BAY', BAY.x + BAY.w / 2, labelY);
    ctx.textAlign = 'left';
    ctx.restore();

    // Draw the 4 corner bolts when hatch is closed or mid-pop
    if (s.hatchState === 'closed' || open < 0.35) {
      for (let i = 0; i < 4; i++) {
        const pop = this.boltAnim[i];
        if (pop > 0.95) continue;
        const bx = ARM_CX + BOLT_OFFSETS[i].dx;
        const by = ARM_CY + BOLT_OFFSETS[i].dy - pop * 18;
        const hovered = this.hoverTarget?.type === 'bolt' && this.hoverTarget.index === i;

        ctx.save();
        ctx.globalAlpha = 1 - pop;
        ctx.translate(bx, by);
        ctx.rotate(pop * 4);
        ctx.fillStyle = hovered ? '#22d3ee' : '#e2e8f0';
        ctx.strokeStyle = INK;
        ctx.lineWidth = 2.8;
        ctx.beginPath();
        ctx.arc(0, 0, 11, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Hex slot
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(-4.5, -2, 9, 4);
        ctx.fillRect(-2, -4.5, 4, 9);
        ctx.restore();
      }
    }
  }

  _drawServoSprite(ctx, x, y, variant, scale = 1, accent = '#22d3ee') {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);

    const isOld = variant === 'old';
    const bodyGrad = ctx.createLinearGradient(-38, -26, 38, 26);
    if (isOld) {
      bodyGrad.addColorStop(0, '#57534e');
      bodyGrad.addColorStop(1, '#292524');
    } else {
      bodyGrad.addColorStop(0, '#f8fafc');
      bodyGrad.addColorStop(0.5, '#94a3b8');
      bodyGrad.addColorStop(1, '#475569');
    }

    ctx.fillStyle = bodyGrad;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    this._roundRect(ctx, -40, -28, 80, 56, 8);
    ctx.fill();
    ctx.stroke();

    // Inner core
    ctx.fillStyle = isOld ? '#451a03' : '#0f172a';
    this._roundRect(ctx, -20, -15, 40, 30, 5);
    ctx.fill();
    ctx.stroke();

    // Core glow
    ctx.fillStyle = isOld ? '#f97316' : accent;
    ctx.beginPath();
    ctx.arc(0, 0, 8, 0, Math.PI * 2);
    ctx.fill();

    if (isOld) {
      // Scorch crack lines
      ctx.strokeStyle = '#0c0a09';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-28, -18);
      ctx.lineTo(-10, -4);
      ctx.moveTo(16, 18);
      ctx.lineTo(28, 4);
      ctx.stroke();
    }

    ctx.restore();
  }

  _drawCyberEyeSprite(ctx, x, y) {
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = '#cbd5e1';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.arc(0, 0, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.arc(0, 0, 12, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.arc(0, 0, 6.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(-2.5, -2.5, 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  _drawChipSprite(ctx, x, y) {
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = '#f59e0b';
    for (let i = -2; i <= 2; i++) {
      ctx.fillRect(i * 8 - 2, -23, 4, 46);
      ctx.fillRect(-23, i * 8 - 2, 46, 4);
    }
    ctx.fillStyle = '#0f172a';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.8;
    this._roundRect(ctx, -18, -18, 36, 36, 5);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#22d3ee';
    ctx.fillRect(-7, -7, 14, 14);
    ctx.restore();
  }

  _drawDraggedItem(ctx) {
    if (!this.drag) return;
    const def = JOBS[this.state.jobId];
    const tilt = Math.max(-0.28, Math.min(0.28, this.drag.vx * 0.015));

    ctx.save();
    ctx.translate(this.drag.x + 12, this.drag.y + 18);
    ctx.rotate(tilt);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    this._roundRect(ctx, -42, -30, 84, 60, 8);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.translate(this.drag.x, this.drag.y);
    ctx.rotate(tilt);
    this._drawServoSprite(ctx, 0, 0, this.drag.kind, 1.12, def.accent);
    ctx.restore();
  }

  _drawParticles(ctx) {
    for (const p of this.particles) {
      const alpha = Math.max(0, p.life / p.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (p.kind === 'mist' ? 1.5 - alpha * 0.5 : 1), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  _drawToolCursor(ctx) {
    if (!this.pointer.inside) return;
    const { x, y } = this.pointer;
    ctx.save();
    ctx.translate(x, y);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.5;

    if (this.tool === 'driver') {
      ctx.rotate(-0.55);
      ctx.fillStyle = '#22d3ee';
      this._roundRect(ctx, -6, 6, 12, 24, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(-2.5, -10, 5, 16);
      ctx.strokeRect(-2.5, -10, 5, 16);
    } else if (this.tool === 'cutter') {
      ctx.fillStyle = '#f43f5e';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(-9, 18);
      ctx.lineTo(-2, 18);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(9, 18);
      ctx.lineTo(2, 18);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (this.tool === 'grab') {
      ctx.fillStyle = this.pointer.down ? '#f59e0b' : '#e2e8f0';
      ctx.beginPath();
      ctx.arc(0, 0, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (this.tool === 'welder') {
      ctx.rotate(-0.4);
      ctx.fillStyle = '#f97316';
      this._roundRect(ctx, -5, 4, 10, 24, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = this.pointer.down ? '#fef08a' : '#fbbf24';
      ctx.beginPath();
      ctx.arc(0, -3, this.pointer.down ? 6 : 4, 0, Math.PI * 2);
      ctx.fill();
    } else if (this.tool === 'coolant') {
      ctx.rotate(-0.35);
      ctx.fillStyle = '#06b6d4';
      this._roundRect(ctx, -7, 4, 14, 24, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#cffafe';
      ctx.fillRect(-3, -6, 6, 10);
      ctx.strokeRect(-3, -6, 6, 10);
    }
    ctx.restore();
  }

  _roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
  }
}
