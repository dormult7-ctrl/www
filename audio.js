// ================================================================
// AUDIO MANAGER — Arcane Realm
// Place music in audio/ (explore.ogg, boss.ogg), SFX in audio/sfx/
//
// Music style suggestions:
// - explore.ogg: calm exploration, ambient, light fantasy (loop)
// - boss.ogg: intense combat, epic phase, dramatic (loop)
// SFX: short attack/hit/death/pickup/UI/damage clips (OGG/MP3)
// ================================================================
'use strict';

const AUDIO_KEYS = {
  musicExplore: 'audio/explore.ogg',
  musicBoss: 'audio/boss.ogg',
  sfxAttack: 'audio/sfx/attack.ogg',
  sfxEnemyHit: 'audio/sfx/enemy_hit.ogg',
  sfxEnemyDeath: 'audio/sfx/enemy_death.ogg',
  sfxBossHit: 'audio/sfx/boss_hit.ogg',
  sfxPickup: 'audio/sfx/pickup.ogg',
  sfxUIClick: 'audio/sfx/ui_click.ogg',
  sfxDamage: 'audio/sfx/damage.ogg',
};

const STORAGE_KEY = 'arcanerealm_audio';

class AudioManager {
  constructor() {
    this.master = 1;
    this.musicVol = 0.7;
    this.sfxVol = 0.8;
    this._fileProtocol = typeof location !== 'undefined' && location.protocol === 'file:';
    this._loadSettings();
    this._music = null;
    this._musicBoss = null;
    this._currentTrack = null;
    this._sfxPool = [];
    this._fadeId = 0;
    this._ctx = null;
    this._ambientGain = null;
    this._ambientMelodyTimeout = null;
    this._bossGain = null;
    this._bossMelodyTimeout = null;
    this._victoryGain = null;
    this._victoryTimeout = null;
    this._deathGain = null;
    this._deathTimeout = null;
    this._unlocked = false;
    this._muted = false;
    for (let i = 0; i < 6; i++) {
      const a = new Audio();
      a.volume = 0;
      this._sfxPool.push(a);
    }
  }

  unlock() {
    this._unlocked = true;
    const ctx = this._getCtx();
    if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
  }
  _getCtx() {
    if (!this._ctx) {
      try { this._ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (_) {}
    }
    return this._ctx;
  }

  _beep(freq, dur, type, volMul) {
    const ctx = this._getCtx();
    if (!ctx) return;
    const g = ctx.createGain();
    g.gain.setValueAtTime((volMul != null ? volMul : 1) * 0.15 * this.master * this.sfxVol, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
    g.connect(ctx.destination);
    const o = ctx.createOscillator();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, ctx.currentTime);
    o.connect(g);
    o.start(ctx.currentTime);
    o.stop(ctx.currentTime + dur);
  }

  _loadSettings() {
    try {
      const s = localStorage.getItem(STORAGE_KEY);
      if (s) {
        const o = JSON.parse(s);
        if (typeof o.master === 'number') this.master = Math.max(0, Math.min(1, o.master));
        if (typeof o.musicVol === 'number') this.musicVol = Math.max(0, Math.min(1, o.musicVol));
        if (typeof o.sfxVol === 'number') this.sfxVol = Math.max(0, Math.min(1, o.sfxVol));
        if (typeof o._muted === 'boolean') this._muted = o._muted;
      }
    } catch (_) {}
  }

  saveSettings() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        master: this.master,
        musicVol: this.musicVol,
        sfxVol: this.sfxVol,
        _muted: this._muted,
      }));
    } catch (_) {}
  }

  setMaster(v) { this.master = Math.max(0, Math.min(1, v)); this.saveSettings(); }
  setMusicVol(v) { this.musicVol = Math.max(0, Math.min(1, v)); this.saveSettings(); }
  setSfxVol(v) { this.sfxVol = Math.max(0, Math.min(1, v)); this.saveSettings(); }
  setMuted(v) { this._muted = !!v; this.saveSettings(); if (v) this._stopAmbient(); }
  isMuted() { return this._muted; }

  _getMusicEl(track) {
    if (track === 'boss') {
      if (!this._musicBoss) {
        this._musicBoss = new Audio();
        this._musicBoss.loop = true;
        this._musicBoss.volume = 0;
      }
      return this._musicBoss;
    }
    if (!this._music) {
      this._music = new Audio();
      this._music.loop = true;
      this._music.volume = 0;
    }
    return this._music;
  }

  _startAmbient() {
    if (this._ambientGain || this._muted) return;
    if (!this._unlocked) return;
    const ctx = this._getCtx();
    if (!ctx) return;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const vol = 0.028 * this.master * this.musicVol;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, ctx.currentTime);
    g.gain.linearRampToValueAtTime(vol, ctx.currentTime + 2);
    g.connect(ctx.destination);
    this._ambientGain = g;
    const melody = [
      [262, 0.55], [294, 0.5], [330, 0.6], [349, 0.5], [392, 0.65], [440, 0.55], [392, 0.5], [330, 0.6], [262, 0.7], [220, 0.5],
      [247, 0.5], [262, 0.55], [330, 0.6], [392, 0.65], [523, 0.6], [392, 0.5], [330, 0.55], [262, 0.75], [196, 0.5],
      [262, 0.5], [330, 0.55], [349, 0.6], [440, 0.65], [523, 0.6], [587, 0.55], [523, 0.5], [440, 0.6], [349, 0.7], [330, 0.5],
      [392, 0.55], [440, 0.6], [494, 0.65], [587, 0.6], [494, 0.5], [440, 0.55], [392, 0.7], [262, 0.5],
      [294, 0.55], [349, 0.6], [392, 0.65], [440, 0.6], [392, 0.55], [349, 0.5], [294, 0.65], [262, 0.8],
      [262, 0.5], [330, 0.55], [392, 0.7], [330, 0.55], [262, 0.75], [165, 0.55], [196, 0.5], [262, 0.85]
    ];
    const self = this;
    function playNote(idx) {
      if (!self._ambientGain) return;
      const ctx = self._getCtx();
      if (!ctx) return;
      const [freq, dur] = melody[idx];
      const now = ctx.currentTime;
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(freq * (0.998 + Math.random() * 0.004), now);
      const noteG = ctx.createGain();
      noteG.gain.setValueAtTime(0.45, now);
      noteG.gain.exponentialRampToValueAtTime(0.003, now + dur);
      o.connect(noteG);
      noteG.connect(self._ambientGain);
      o.start(now);
      o.stop(now + dur);
      self._ambientMelodyTimeout = setTimeout(() => playNote((idx + 1) % melody.length), dur * 1000);
    }
    playNote(0);
  }

  _stopAmbient() {
    if (this._ambientMelodyTimeout) {
      clearTimeout(this._ambientMelodyTimeout);
      this._ambientMelodyTimeout = null;
    }
    if (this._ambientGain) {
      try {
        const ctx = this._getCtx();
        if (ctx) {
          const t = ctx.currentTime + 0.2;
          this._ambientGain.gain.exponentialRampToValueAtTime(0.001, t);
        }
      } catch (_) {}
      this._ambientGain = null;
    }
  }

_startBossBattle() {
    if (this._bossGain || this._muted) return;
    if (!this._unlocked) return;
    const ctx = this._getCtx();
    if (!ctx) return;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const vol = 0.022 * this.master * this.musicVol;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, ctx.currentTime);
    g.gain.linearRampToValueAtTime(vol, ctx.currentTime + 0.8);
    g.connect(ctx.destination);
    this._bossGain = g;
    const bossMelody = [
      [110, 0.35], [110, 0.2], [131, 0.4], [147, 0.35], [165, 0.5], [147, 0.3], [131, 0.4],
      [98, 0.4], [123, 0.35], [147, 0.45], [165, 0.4], [185, 0.5], [165, 0.3], [147, 0.4],
      [131, 0.35], [165, 0.35], [196, 0.45], [220, 0.4], [165, 0.35], [131, 0.5],
      [110, 0.35], [131, 0.3], [147, 0.4], [165, 0.45], [147, 0.35], [131, 0.4], [110, 0.55]
    ];
    const self = this;
    function playBossNote(idx) {
      if (!self._bossGain) return;
      const c = self._getCtx();
      if (!c) return;
      const [freq, dur] = bossMelody[idx];
      const now = c.currentTime;
      const o = c.createOscillator();
      o.type = 'triangle';
      o.frequency.setValueAtTime(freq, now);
      const noteG = c.createGain();
      noteG.gain.setValueAtTime(0.5, now);
      noteG.gain.exponentialRampToValueAtTime(0.02, now + dur);
      o.connect(noteG);
      noteG.connect(self._bossGain);
      o.start(now);
      o.stop(now + dur);
      self._bossMelodyTimeout = setTimeout(() => playBossNote((idx + 1) % bossMelody.length), dur * 1000 * 0.92);
    }
    playBossNote(0);
  }

  _stopBossBattle() {
    if (this._bossMelodyTimeout) {
      clearTimeout(this._bossMelodyTimeout);
      this._bossMelodyTimeout = null;
    }
    if (this._bossGain) {
      try {
        const ctx = this._getCtx();
        if (ctx) {
          this._bossGain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
        }
      } catch (_) {}
      this._bossGain = null;
    }
  }

  _startVictoryFanfare() {
    if (this._victoryGain || this._muted) return;
    if (!this._unlocked) return;
    const ctx = this._getCtx();
    if (!ctx) return;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const vol = 0.025 * this.master * this.musicVol;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, ctx.currentTime);
    g.gain.linearRampToValueAtTime(vol, ctx.currentTime + 0.3);
    g.connect(ctx.destination);
    this._victoryGain = g;
    const fanfare = [
      [523, 0.25], [659, 0.22], [784, 0.5], [659, 0.2], [784, 0.6],
      [1047, 0.35], [784, 0.25], [659, 0.3], [523, 0.4], [392, 0.5],
      [523, 0.3], [659, 0.35], [784, 0.7]
    ];
    const self = this;
    let idx = 0;
    function playVictoryNote() {
      if (!self._victoryGain || idx >= fanfare.length) {
        if (self._victoryGain) {
          try {
            const c = self._getCtx();
            if (c) self._victoryGain.gain.exponentialRampToValueAtTime(0.001, c.currentTime + 0.5);
          } catch (_) {}
          self._victoryGain = null;
        }
        return;
      }
      const c = self._getCtx();
      if (!c) return;
      const [freq, dur] = fanfare[idx];
      const now = c.currentTime;
      const o = c.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(freq, now);
      const noteG = c.createGain();
      noteG.gain.setValueAtTime(0.55, now);
      noteG.gain.exponentialRampToValueAtTime(0.005, now + dur);
      o.connect(noteG);
      noteG.connect(self._victoryGain);
      o.start(now);
      o.stop(now + dur);
      idx++;
      self._victoryTimeout = setTimeout(playVictoryNote, dur * 1000);
    }
    playVictoryNote();
  }

  _stopVictoryFanfare() {
    if (this._victoryTimeout) {
      clearTimeout(this._victoryTimeout);
      this._victoryTimeout = null;
    }
    if (this._victoryGain) {
      try {
        const ctx = this._getCtx();
        if (ctx) this._victoryGain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.2);
      } catch (_) {}
      this._victoryGain = null;
    }
  }

  _startDeathJingle() {
    if (this._deathGain || this._muted) return;
    if (!this._unlocked) return;
    const ctx = this._getCtx();
    if (!ctx) return;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const vol = 0.032 * this.master * this.musicVol;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, ctx.currentTime);
    g.gain.linearRampToValueAtTime(vol, ctx.currentTime + 0.4);
    g.connect(ctx.destination);
    this._deathGain = g;
    const melody = [
      [392, 0.4], [349, 0.35], [330, 0.4], [294, 0.5], [262, 0.6], [220, 0.7], [196, 1.2]
    ];
    const self = this;
    let idx = 0;
    function playDeathNote() {
      if (!self._deathGain || idx >= melody.length) {
        if (self._deathGain) {
          try {
            const c = self._getCtx();
            if (c) self._deathGain.gain.exponentialRampToValueAtTime(0.001, c.currentTime + 0.6);
          } catch (_) {}
          self._deathGain = null;
        }
        return;
      }
      const c = self._getCtx();
      if (!c) return;
      const [freq, dur] = melody[idx];
      const now = c.currentTime;
      const o = c.createOscillator();
      o.type = 'triangle';
      o.frequency.setValueAtTime(freq, now);
      const noteG = c.createGain();
      noteG.gain.setValueAtTime(0.6, now);
      noteG.gain.exponentialRampToValueAtTime(0.01, now + dur);
      o.connect(noteG);
      noteG.connect(self._deathGain);
      o.start(now);
      o.stop(now + dur);
      idx++;
      self._deathTimeout = setTimeout(playDeathNote, dur * 1000 * 1.05);
    }
    playDeathNote();
  }

  _stopDeathJingle() {
    if (this._deathTimeout) {
      clearTimeout(this._deathTimeout);
      this._deathTimeout = null;
    }
    if (this._deathGain) {
      try {
        const ctx = this._getCtx();
        if (ctx) this._deathGain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
      } catch (_) {}
      this._deathGain = null;
    }
  }

  playMusic(track, fadeMs = 600) {
    if (this._muted) return;
    const next = track === 'boss' ? 'boss' : track === 'victory' ? 'victory' : track === 'death' ? 'death' : 'explore';
    if (this._fileProtocol) {
      if (next === 'explore') {
        this._stopBossBattle();
        this._stopVictoryFanfare();
        this._stopDeathJingle();
        this._startAmbient();
      } else if (next === 'boss') {
        this._stopAmbient();
        this._stopVictoryFanfare();
        this._stopDeathJingle();
        this._startBossBattle();
      } else if (next === 'death') {
        this._stopAmbient();
        this._stopBossBattle();
        this._stopVictoryFanfare();
        this._startDeathJingle();
      } else {
        this._stopAmbient();
        this._stopBossBattle();
        this._stopDeathJingle();
        this._startVictoryFanfare();
      }
      return;
    }
    if (this._currentTrack === next) return;
    if (next === 'victory') {
      const outEl = this._currentTrack ? this._getMusicEl(this._currentTrack) : null;
      this._currentTrack = null;
      if (outEl && outEl.src) {
        const fadeId = ++this._fadeId;
        const start = outEl.volume;
        let t = 0;
        const step = 20;
        const fadeOut = () => {
          if (fadeId !== this._fadeId) return;
          t += step;
          outEl.volume = Math.max(0, start * (1 - t / 400));
          if (t < 400) requestAnimationFrame(fadeOut);
          else { outEl.pause(); outEl.currentTime = 0; }
        };
        fadeOut();
      }
      return;
    }
    if (next === 'death') {
      const outEl = this._currentTrack ? this._getMusicEl(this._currentTrack) : null;
      this._currentTrack = null;
      if (outEl && outEl.src) {
        const fadeId = ++this._fadeId;
        const start = outEl.volume;
        let t = 0;
        const step = 20;
        const fadeOut = () => {
          if (fadeId !== this._fadeId) return;
          t += step;
          outEl.volume = Math.max(0, start * (1 - t / 500));
          if (t < 500) requestAnimationFrame(fadeOut);
          else { outEl.pause(); outEl.currentTime = 0; }
        };
        fadeOut();
      }
      return;
    }
    const fadeId = ++this._fadeId;
    const outEl = this._currentTrack ? this._getMusicEl(this._currentTrack) : null;
    const inEl = this._getMusicEl(next);
    const url = next === 'boss' ? AUDIO_KEYS.musicBoss : AUDIO_KEYS.musicExplore;
    const targetVol = this.master * this.musicVol;
    if (outEl && outEl.src) {
      const start = outEl.volume;
      let t = 0;
      const step = 20;
      const fadeOut = () => {
        if (fadeId !== this._fadeId) return;
        t += step;
        outEl.volume = Math.max(0, start * (1 - t / fadeMs)) * this.master * this.musicVol;
        if (t < fadeMs) requestAnimationFrame(fadeOut);
        else { outEl.pause(); outEl.currentTime = 0; }
      };
      fadeOut();
    }
    fetch(url, { method: 'HEAD' }).then(r => {
      if (fadeId !== this._fadeId) return;
      if (!r.ok) return;
      inEl.src = url;
      this._currentTrack = next;
      inEl.currentTime = 0;
      inEl.volume = 0;
      inEl.play().catch(() => {});
      let t = 0;
      const step = 20;
      const fadeIn = () => {
        if (fadeId !== this._fadeId) return;
        t += step;
        inEl.volume = Math.min(targetVol, (t / fadeMs) * targetVol);
        if (t < fadeMs) requestAnimationFrame(fadeIn);
      };
      requestAnimationFrame(fadeIn);
    }).catch(() => {});
  }

  stopMusic(fadeMs = 400) {
    if (this._fileProtocol) {
      this._stopAmbient();
      this._stopBossBattle();
      this._stopVictoryFanfare();
      this._stopDeathJingle();
      return;
    }
    const el = this._currentTrack ? this._getMusicEl(this._currentTrack) : null;
    this._currentTrack = null;
    if (!el) return;
    const fadeId = ++this._fadeId;
    const start = el.volume;
    const step = 20;
    let t = 0;
    const fadeOut = () => {
      if (fadeId !== this._fadeId) return;
      t += step;
      el.volume = Math.max(0, start * (1 - t / fadeMs));
      if (t < fadeMs) requestAnimationFrame(fadeOut);
      else { el.pause(); el.currentTime = 0; }
    };
    fadeOut();
  }

  _playSfx(key) {
    if (this._muted) return;
    if (this._fileProtocol) {
      this._playSfxFallback(key);
      return;
    }
    const src = AUDIO_KEYS[key];
    const vol = (key === 'sfxUIClick' ? 0.3 : key === 'sfxAttack' ? 0.48 : 1) * this.master * this.sfxVol;
    if (src) {
      const a = this._sfxPool.find(el => el.paused || el.ended) || this._sfxPool[0];
      a.volume = vol;
      a.src = src;
      a.currentTime = 0;
      a.play().catch(() => { this._playSfxFallback(key); });
    } else this._playSfxFallback(key);
  }

  _playSfxFallback(id) {
    const map = { sfxAttack: [520, 0.05], sfxEnemyHit: [280, 0.03], sfxEnemyDeath: [180, 0.08], sfxBossHit: [140, 0.06], sfxPickup: [640, 0.04], sfxUIClick: [720, 0.025], sfxDamage: [120, 0.1] };
    const [freq, dur] = map[id] || [360, 0.04];
    const volMul = id === 'sfxUIClick' ? 0.3 : id === 'sfxAttack' ? 0.48 : 1;
    this._beep(freq, dur, 'sine', volMul);
  }

  playSfx(id) {
    const map = {
      attack: 'sfxAttack',
      enemyHit: 'sfxEnemyHit',
      enemyDeath: 'sfxEnemyDeath',
      bossHit: 'sfxBossHit',
      pickup: 'sfxPickup',
      uiClick: 'sfxUIClick',
      damage: 'sfxDamage',
    };
    const k = map[id] || (AUDIO_KEYS[id] ? id : null);
    if (k && AUDIO_KEYS[k]) this._playSfx(k);
  }
}

window.AudioManager = AudioManager;
window.AUDIO_KEYS = AUDIO_KEYS;
