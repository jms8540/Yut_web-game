/* 윷놀이 사운드 — 외부 음원 없이 Web Audio로 직접 합성 (저작권 걱정 없음) */
(function () {
  let ctx = null;
  let master = null;
  let bgmGain = null;
  let sfxGain = null;
  let muted = localStorage.getItem('yut_mute') === '1';
  let bgmOn = false;
  let timer = null;
  let nextTime = 0;
  let step = 0;

  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

  function init() {
    if (ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 1;
    master.connect(ctx.destination);
    bgmGain = ctx.createGain();
    bgmGain.gain.value = 0.16;
    bgmGain.connect(master);
    sfxGain = ctx.createGain();
    sfxGain.gain.value = 0.55;
    sfxGain.connect(master);
  }

  function noiseBuffer() {
    if (noiseBuffer.buf) return noiseBuffer.buf;
    const b = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return (noiseBuffer.buf = b);
  }

  // 음 하나: 파형, 높이(MIDI), 시작, 길이, 볼륨
  function tone(out, type, midi, t, dur, vol, slideTo) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(mtof(midi), t);
    if (slideTo != null) o.frequency.exponentialRampToValueAtTime(mtof(slideTo), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  function noise(out, t, dur, vol, freq, q) {
    const s = ctx.createBufferSource();
    s.buffer = noiseBuffer();
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = freq;
    f.Q.value = q || 1;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(out);
    s.start(t);
    s.stop(t + dur + 0.02);
  }

  // ---------- 효과음 ----------
  const arp = (notes, gap, type, vol, len) => {
    const t = ctx.currentTime;
    notes.forEach((n, i) => tone(sfxGain, type || 'square', n, t + i * gap, len || 0.16, vol || 0.25));
  };

  const SFX = {
    click() {
      tone(sfxGain, 'square', 84, ctx.currentTime, 0.05, 0.18);
    },
    // 윷가락 부딪히는 소리
    throw() {
      const t = ctx.currentTime;
      [0, 0.07, 0.13, 0.2, 0.3].forEach((d, i) => {
        tone(sfxGain, 'triangle', 52 - i * 2, t + d, 0.09, 0.5, 40);
        noise(sfxGain, t + d, 0.05, 0.35, 1800 + i * 300, 2);
      });
    },
    // 결과별 효과음 (도 1 · 개 2 · 걸 3 · 윷 4 · 모 5 · 빽도 -1)
    result(r) {
      if (r < 0) return arp([67, 64, 60], 0.11, 'triangle', 0.35, 0.2);
      if (r === 1) return arp([72], 0.1, 'square', 0.25);
      if (r === 2) return arp([72, 76], 0.09, 'square', 0.25);
      if (r === 3) return arp([72, 76, 79], 0.09, 'square', 0.25);
      if (r === 4) return arp([72, 76, 79, 84, 88], 0.075, 'square', 0.28, 0.2);
      arp([72, 76, 79, 84, 88, 91, 96], 0.065, 'square', 0.3, 0.22);
    },
    step(i) {
      tone(sfxGain, 'square', 72 + Math.min(i, 8) * 2, ctx.currentTime, 0.07, 0.16);
    },
    capture() {
      const t = ctx.currentTime;
      tone(sfxGain, 'sawtooth', 79, t, 0.35, 0.3, 36);
      noise(sfxGain, t, 0.3, 0.5, 900, 0.8);
      tone(sfxGain, 'square', 55, t + 0.12, 0.25, 0.25, 40);
    },
    stack() {
      arp([67, 74], 0.07, 'triangle', 0.35, 0.14);
    },
    finish() {
      arp([79, 83, 86, 91], 0.08, 'square', 0.26, 0.2);
    },
    turn() {
      const t = ctx.currentTime;
      tone(sfxGain, 'sine', 88, t, 0.28, 0.35);
      tone(sfxGain, 'sine', 95, t + 0.09, 0.4, 0.3);
    },
    win() {
      const t = ctx.currentTime;
      const mel = [72, 72, 72, 76, 79, 76, 79, 84];
      const dur = [0.1, 0.1, 0.1, 0.18, 0.18, 0.1, 0.18, 0.7];
      let at = 0;
      mel.forEach((n, i) => {
        tone(sfxGain, 'square', n, t + at, dur[i] + 0.1, 0.28);
        tone(sfxGain, 'triangle', n - 12, t + at, dur[i] + 0.1, 0.3);
        at += dur[i] + 0.03;
      });
    },
    pop() {
      tone(sfxGain, 'sine', 76, ctx.currentTime, 0.08, 0.3, 88);
    },
  };

  // ---------- 배경음악 (8마디 루프, 레트로 칩튠) ----------
  const BPM = 128;
  const SIXTEENTH = 60 / BPM / 4;
  const CHORDS = [
    [60, 64, 67], // C
    [57, 60, 64], // Am
    [53, 57, 60], // F
    [55, 59, 62], // G
  ];
  const ROOTS = [36, 33, 29, 31];
  const N = null;
  const LEAD = [
    [76, N, 79, 76, 74, N, 72, N],
    [72, N, 76, 72, 69, N, 72, 76],
    [77, N, 81, 77, 76, N, 72, N],
    [74, 76, 77, 74, 71, N, 67, N],
    [79, N, 76, 79, 84, N, 79, 76],
    [81, N, 79, 76, 72, N, 76, 79],
    [77, 76, 77, 81, 84, N, 81, 77],
    [74, N, 77, 74, 79, N, 71, 74],
  ];
  const ARP_PATTERN = [0, 1, 2, 1, 0, 1, 2, 1, 0, 1, 2, 1, 2, 1, 0, 1];

  function scheduleStep(s, t) {
    const bar = Math.floor(s / 16) % 8;
    const inBar = s % 16;
    const chord = bar % 4;

    // 리드
    if (inBar % 2 === 0) {
      const n = LEAD[bar][inBar / 2];
      if (n != null) tone(bgmGain, 'square', n, t, SIXTEENTH * 3.2, 0.5);
    }
    // 아르페지오 (은은하게)
    tone(bgmGain, 'triangle', CHORDS[chord][ARP_PATTERN[inBar] % 3] + 12, t, SIXTEENTH * 1.6, 0.22);
    // 베이스
    if (inBar % 4 === 0) {
      const root = ROOTS[chord] + (inBar % 8 === 4 ? 12 : 0);
      tone(bgmGain, 'triangle', root, t, SIXTEENTH * 3.4, 0.9);
    }
    // 드럼
    if (inBar % 8 === 0) tone(bgmGain, 'sine', 48, t, 0.16, 0.9, 30);
    if (inBar % 8 === 4) noise(bgmGain, t, 0.12, 0.45, 2200, 0.7);
    if (inBar % 4 === 2) noise(bgmGain, t, 0.04, 0.22, 7000, 1.5);
  }

  function pump() {
    while (nextTime < ctx.currentTime + 0.3) {
      scheduleStep(step, nextTime);
      nextTime += SIXTEENTH;
      step = (step + 1) % 128;
    }
  }

  function startBgm() {
    init();
    if (!ctx || bgmOn) return;
    bgmOn = true;
    if (ctx.state === 'suspended') ctx.resume();
    nextTime = ctx.currentTime + 0.08;
    pump();
    timer = setInterval(pump, 80);
  }

  function stopBgm() {
    bgmOn = false;
    clearInterval(timer);
  }

  // ---------- 공개 API ----------
  function play(name, arg) {
    if (muted) return;
    init();
    if (!ctx) return;
    if (ctx.state === 'suspended') ctx.resume();
    SFX[name]?.(arg);
  }

  function setMuted(m) {
    muted = m;
    localStorage.setItem('yut_mute', m ? '1' : '0');
    if (master) master.gain.setTargetAtTime(m ? 0 : 1, ctx.currentTime, 0.05);
  }

  // 브라우저 정책상 첫 터치/클릭 뒤에야 소리가 난다
  function unlock() {
    startBgm();
    document.removeEventListener('pointerdown', unlock);
    document.removeEventListener('keydown', unlock);
  }
  document.addEventListener('pointerdown', unlock);
  document.addEventListener('keydown', unlock);

  // 버튼 클릭음
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b && !b.disabled && b.id !== 'btn-sound' && !b.closest('#board')) play('click');
  });

  // 음소거 버튼
  window.addEventListener('DOMContentLoaded', () => {
    const btn = document.getElementById('btn-sound');
    if (!btn) return;
    const sync = () => {
      btn.textContent = muted ? '🔇' : '🔊';
      btn.setAttribute('aria-pressed', muted ? 'true' : 'false');
    };
    btn.onclick = () => {
      init();
      if (ctx && ctx.state === 'suspended') ctx.resume();
      startBgm();
      setMuted(!muted);
      sync();
    };
    sync();
  });

  window.Sound = { play, startBgm, stopBgm };
})();
