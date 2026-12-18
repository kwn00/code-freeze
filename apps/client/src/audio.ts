/**
 * 효과음과 배경음악. 소리 파일 없이 Web Audio 로 그 자리에서 만든다 (Friday Deploy 와 같은 칩튠 방식).
 * 브라우저는 사용자가 화면을 한 번 누르기 전에는 소리를 내지 못하게 해서, 처음 누를 때 unlock() 으로 깨운다.
 */
export type Wave = OscillatorType | 'noise';
export interface Tone {
  wave: Wave;
  f: number;
  to?: number;
  at?: number;
  dur: number;
  vol: number;
}

export type SfxId =
  | 'shoot'
  | 'hit'
  | 'kill'
  | 'leak'
  | 'install'
  | 'merge'
  | 'audit'
  | 'audit_fail'
  | 'octopus'
  | 'move'
  | 'update'
  | 'uninstall'
  | 'wave'
  | 'clear'
  | 'boss'
  | 'won'
  | 'lost'
  | 'deny'
  | 'knock'
  | 'shove'
  | 'slam'
  | 'spike'
  | 'fall';

export const SFX: Record<SfxId, { tones: Tone[]; gap: number }> = {
  shoot: { tones: [{ wave: 'square', f: 880, to: 660, dur: 0.04, vol: 0.05 }], gap: 60 },
  hit: { tones: [{ wave: 'noise', f: 2400, dur: 0.05, vol: 0.08 }], gap: 50 },
  kill: { tones: [{ wave: 'square', f: 520, to: 1040, dur: 0.07, vol: 0.08 }], gap: 40 },
  leak: { tones: [{ wave: 'sawtooth', f: 200, to: 70, dur: 0.3, vol: 0.18 }], gap: 150 },
  // 3.0.0
  /** npm install: 상자가 툭 떨어지고(낮은 퍽) 뚜껑이 열리며 띵-똥 */
  install: {
    tones: [
      { wave: 'noise', f: 180, dur: 0.05, vol: 0.12 },
      { wave: 'square', f: 140, to: 90, dur: 0.05, vol: 0.06 },
      { wave: 'square', f: 523, at: 0.07, dur: 0.06, vol: 0.08 },
      { wave: 'square', f: 784, at: 0.13, dur: 0.1, vol: 0.08 },
    ],
    gap: 60,
  },
  /** git merge: 둘이 빨려 들어가는 휘익 소리 뒤에 반짝이는 세 음 */
  merge: {
    tones: [
      { wave: 'triangle', f: 196, to: 880, dur: 0.16, vol: 0.12 },
      { wave: 'noise', f: 5000, at: 0.02, dur: 0.12, vol: 0.03 },
      { wave: 'square', f: 784, at: 0.17, dur: 0.06, vol: 0.08 },
      { wave: 'square', f: 1047, at: 0.22, dur: 0.06, vol: 0.08 },
      { wave: 'square', f: 1568, at: 0.27, dur: 0.12, vol: 0.07 },
    ],
    gap: 80,
  },
  /** npm audit fix --force 가 붙었다 (4.0.0): 주사위 구르는 딸깍 셋 뒤에 오르는 두 음 */
  audit: {
    tones: [
      { wave: 'noise', f: 3200, dur: 0.03, vol: 0.06 },
      { wave: 'noise', f: 2600, at: 0.07, dur: 0.03, vol: 0.06 },
      { wave: 'noise', f: 2000, at: 0.15, dur: 0.03, vol: 0.06 },
      { wave: 'square', f: 659, at: 0.24, dur: 0.07, vol: 0.09 },
      { wave: 'square', f: 1319, at: 0.31, dur: 0.16, vol: 0.08 },
    ],
    gap: 80,
  },
  /** npm audit fix --force 가 안 붙었다 (4.0.0): 같은 딸깍 셋 뒤에 내려앉는 소리 (잃은 것은 없으니 짧게) */
  audit_fail: {
    tones: [
      { wave: 'noise', f: 3200, dur: 0.03, vol: 0.06 },
      { wave: 'noise', f: 2600, at: 0.07, dur: 0.03, vol: 0.06 },
      { wave: 'noise', f: 2000, at: 0.15, dur: 0.03, vol: 0.06 },
      { wave: 'triangle', f: 330, to: 247, at: 0.24, dur: 0.16, vol: 0.12 },
    ],
    gap: 80,
  },
  /** git merge --octopus (4.0.0): 셋이 빨려 들어가는 긴 휘익 뒤에 크게 오르는 다섯 음 */
  octopus: {
    tones: [
      { wave: 'triangle', f: 147, to: 880, dur: 0.24, vol: 0.12 },
      { wave: 'noise', f: 5000, at: 0.02, dur: 0.18, vol: 0.03 },
      ...[523, 659, 784, 1047, 1319].map((f, i) => ({ wave: 'square' as const, f, at: 0.26 + i * 0.06, dur: i === 4 ? 0.2 : 0.06, vol: 0.08 })),
    ],
    gap: 200,
  },
  /** git mv: 짧은 두 음 (2.x 의 짓기 소리) */
  move: { tones: [{ wave: 'square', f: 392, dur: 0.06, vol: 0.1 }, { wave: 'square', f: 587, at: 0.06, dur: 0.08, vol: 0.1 }], gap: 0 },
  /** npm update: 오르는 네 음 (2.x 의 올리기 소리) */
  update: { tones: [392, 494, 587, 784].map((f, i) => ({ wave: 'square' as const, f, at: i * 0.05, dur: 0.06, vol: 0.09 })), gap: 0 },
  /** npm uninstall: 내려가는 소리 (2.x 의 팔기 소리) */
  uninstall: { tones: [{ wave: 'triangle', f: 660, to: 330, dur: 0.12, vol: 0.14 }], gap: 0 },
  wave: { tones: [{ wave: 'square', f: 330, dur: 0.1, vol: 0.1 }, { wave: 'square', f: 440, at: 0.12, dur: 0.18, vol: 0.1 }], gap: 0 },
  clear: { tones: [523, 659, 784, 1047].map((f, i) => ({ wave: 'triangle' as const, f, at: i * 0.08, dur: 0.12, vol: 0.16 })), gap: 0 },
  boss: { tones: [{ wave: 'sawtooth', f: 110, dur: 0.4, vol: 0.14 }, { wave: 'sawtooth', f: 104, at: 0.45, dur: 0.5, vol: 0.14 }], gap: 500 },
  won: { tones: [523, 659, 784, 659, 784, 1047].map((f, i) => ({ wave: 'square' as const, f, at: i * 0.12, dur: 0.14, vol: 0.1 })), gap: 0 },
  lost: { tones: [392, 330, 262, 196].map((f, i) => ({ wave: 'sawtooth' as const, f, at: i * 0.18, dur: 0.2, vol: 0.12 })), gap: 0 },
  deny: { tones: [{ wave: 'square', f: 150, dur: 0.08, vol: 0.1 }], gap: 80 },
  // 2.2.0: 밀치는 타워들. 한 번에 여럿이 부딪혀도 시끄럽지 않게 간격(gap)을 둔다
  /** git revert: 테이프를 되감는 듯 내려가는 소리 */
  knock: { tones: [{ wave: 'triangle', f: 720, to: 240, dur: 0.09, vol: 0.12 }], gap: 70 },
  /** git push --force: 낮게 퍽 */
  shove: { tones: [{ wave: 'square', f: 150, to: 70, dur: 0.08, vol: 0.09 }, { wave: 'noise', f: 900, dur: 0.05, vol: 0.06 }], gap: 90 },
  /** 벽에 쿵 (낭떠러지에서 버틸 때도) */
  slam: { tones: [{ wave: 'noise', f: 300, dur: 0.06, vol: 0.1 }, { wave: 'square', f: 110, to: 80, dur: 0.05, vol: 0.05 }], gap: 60 },
  /** 가시에 찔림: 쇠붙이 소리 */
  spike: { tones: [{ wave: 'square', f: 1400, to: 1900, dur: 0.04, vol: 0.05 }, { wave: 'noise', f: 4000, at: 0.01, dur: 0.05, vol: 0.06 }], gap: 70 },
  /**
   * 낭떠러지로 떨어짐: 길게 내려가는 휘파람. 소리가 길어서(0.35초) 간격을 그보다 조금 짧게만 둔다:
   * 낭떠러지 맵에서는 떨어지는 일이 잦아 겹쳐 울리면 휘파람이 끊이지 않는다. 쓰러뜨림(kill)보다 크지 않게
   */
  fall: { tones: [{ wave: 'triangle', f: 880, to: 110, dur: 0.35, vol: 0.09 }], gap: 280 },
};

/** 짓는 동안의 배경음악: 느긋한 아르페지오 (A 단조). [음 이름, 8분음표 길이] */
const NOTES: Record<string, number> = { A2: 110, C3: 130.8, D3: 146.8, E3: 164.8, F2: 87.3, G2: 98, A3: 220, C4: 261.6, D4: 293.7, E4: 329.6, F4: 349.2, G4: 392, A4: 440, B3: 246.9, C5: 523.3, E5: 659.3 };
const BASS = ['A2', 'F2', 'C3', 'G2'];
const ARPS = [
  ['A3', 'C4', 'E4', 'C4'],
  ['F4', 'A3', 'C4', 'A3'],
  ['C4', 'E4', 'G4', 'E4'],
  ['B3', 'D4', 'G4', 'D4'],
];

export class Audio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private last = new Map<SfxId, number>();
  private musicTimer = 0;
  private musicStep = 0;
  private nextNoteAt = 0;
  muted = false;
  /** 배경음악 빠르기: 짓는 중 1, 웨이브 중 1.4 */
  tempo = 1;

  unlock(): void {
    if (!this.ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.8;
      this.master.connect(this.ctx.destination);
      const len = this.ctx.sampleRate * 0.5;
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.startMusic();
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.8, this.ctx.currentTime, 0.02);
  }

  suspend(): void {
    if (this.ctx?.state === 'running') void this.ctx.suspend();
  }

  play(id: SfxId): void {
    if (!this.ctx || !this.master || this.muted) return;
    const def = SFX[id];
    const now = performance.now();
    if (now - (this.last.get(id) ?? -1e9) < def.gap) return;
    this.last.set(id, now);
    for (const t of def.tones) this.tone(t, this.ctx.currentTime + (t.at ?? 0));
  }

  private tone(t: Tone, at: number, out: AudioNode = this.master!): void {
    const ctx = this.ctx!;
    const g = ctx.createGain();
    g.gain.setValueAtTime(t.vol, at);
    g.gain.exponentialRampToValueAtTime(0.0001, at + t.dur);
    g.connect(out);
    let src: AudioScheduledSourceNode;
    if (t.wave === 'noise') {
      const n = ctx.createBufferSource();
      n.buffer = this.noise;
      const f = ctx.createBiquadFilter();
      f.type = 'highpass';
      f.frequency.value = t.f;
      n.connect(f).connect(g);
      src = n;
    } else {
      const o = ctx.createOscillator();
      o.type = t.wave;
      o.frequency.setValueAtTime(t.f, at);
      if (t.to) o.frequency.exponentialRampToValueAtTime(t.to, at + t.dur);
      o.connect(g);
      src = o;
    }
    src.start(at);
    src.stop(at + t.dur + 0.02);
  }

  private startMusic(): void {
    const ctx = this.ctx!;
    this.nextNoteAt = ctx.currentTime + 0.1;
    const tick = (): void => {
      if (ctx.state === 'running' && !this.muted) {
        const eighth = 60 / (96 * this.tempo) / 2;
        while (this.nextNoteAt < ctx.currentTime + 0.25) {
          const bar = Math.floor(this.musicStep / 8) % 4;
          const i = this.musicStep % 8;
          const lead = ARPS[bar]![i % 4]!;
          this.tone({ wave: 'triangle', f: NOTES[lead]!, dur: eighth * 0.9, vol: 0.05 }, this.nextNoteAt);
          if (i % 4 === 0) this.tone({ wave: 'square', f: NOTES[BASS[bar]!]!, dur: eighth * 3.5, vol: 0.035 }, this.nextNoteAt);
          if (this.tempo > 1 && i % 2 === 1) this.tone({ wave: 'noise', f: 6000, dur: 0.03, vol: 0.03 }, this.nextNoteAt);
          this.nextNoteAt += eighth;
          this.musicStep++;
        }
      } else {
        this.nextNoteAt = ctx.currentTime + 0.1;
      }
      this.musicTimer = window.setTimeout(tick, 100);
    };
    window.clearTimeout(this.musicTimer);
    tick();
  }
}
