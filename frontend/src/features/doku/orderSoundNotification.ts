// =============================================================================
// OAK HIMS — In-Room Dining Order Sound Notification Engine
// Uses Web Audio API for zero-latency, high-fidelity hotel chime synthesis.
// Persists volume & repeat settings in localStorage per device.
// =============================================================================

export type OrderSoundRepeatCount = '1x' | '3x' | '5x' | '10x' | 'loop';

export interface OrderSoundSettings {
  volume: number; // 0.0 to 1.0 (default 0.8)
  repeat: OrderSoundRepeatCount; // default '3x'
  isEnabled: boolean; // default true
}

export const ORDER_SOUND_REPEAT_OPTIONS: {
  value: OrderSoundRepeatCount;
  label: string;
  desc: string;
  cycles: number;
}[] = [
  { value: '1x', label: '1x Bunyi', desc: '1 kali dering singkat (~2 detik)', cycles: 1 },
  { value: '3x', label: '3x Bunyi (Standar)', desc: '3 kali dering standar (~6 detik)', cycles: 3 },
  { value: '5x', label: '5x Bunyi', desc: '5 kali dering menengah (~10 detik)', cycles: 5 },
  { value: '10x', label: '10x Bunyi', desc: '10 kali dering panjang (~20 detik)', cycles: 10 },
  { value: 'loop', label: 'Berulang Sampai Direspons', desc: 'Terus berbunyi hingga dikonfirmasi / ditutup', cycles: 60 },
];

const STORAGE_KEY = 'oak_order_sound_settings_v1';

const DEFAULT_SETTINGS: OrderSoundSettings = {
  volume: 0.8,
  repeat: '3x',
  isEnabled: true,
};

export function getOrderSoundSettings(): OrderSoundSettings {
  if (typeof window === 'undefined') return DEFAULT_SETTINGS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw);
    const volume = typeof parsed.volume === 'number' && parsed.volume >= 0 && parsed.volume <= 1
      ? parsed.volume
      : DEFAULT_SETTINGS.volume;
    const repeat = ['1x', '3x', '5x', '10x', 'loop'].includes(parsed.repeat)
      ? (parsed.repeat as OrderSoundRepeatCount)
      : DEFAULT_SETTINGS.repeat;
    const isEnabled = typeof parsed.isEnabled === 'boolean' ? parsed.isEnabled : true;
    return { volume, repeat, isEnabled };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveOrderSoundSettings(settings: Partial<OrderSoundSettings>): OrderSoundSettings {
  const current = getOrderSoundSettings();
  const updated: OrderSoundSettings = {
    volume: typeof settings.volume === 'number' ? Math.max(0, Math.min(1, settings.volume)) : current.volume,
    repeat: settings.repeat || current.repeat,
    isEnabled: typeof settings.isEnabled === 'boolean' ? settings.isEnabled : current.isEnabled,
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
      window.dispatchEvent(new CustomEvent('oak-order-sound-settings-changed', { detail: updated }));
    } catch {
      // ignore
    }
  }
  return updated;
}

// ── Audio Context & Playback State ──────────────────────────────────────────
let audioCtx: AudioContext | null = null;
let activeTimers: Array<ReturnType<typeof setTimeout>> = [];
let activeOscillators: OscillatorNode[] = [];
let isSoundPlayingState = false;
const playbackListeners = new Set<(isPlaying: boolean) => void>();

function notifyPlaybackState(isPlaying: boolean) {
  isSoundPlayingState = isPlaying;
  playbackListeners.forEach((fn) => {
    try {
      fn(isPlaying);
    } catch {}
  });
}

export function subscribeOrderSoundPlayback(listener: (isPlaying: boolean) => void): () => void {
  playbackListeners.add(listener);
  listener(isSoundPlayingState);
  return () => {
    playbackListeners.delete(listener);
  };
}

export function isOrderSoundPlaying(): boolean {
  return isSoundPlayingState;
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
  if (!AudioContextClass) return null;
  if (!audioCtx || audioCtx.state === 'closed') {
    audioCtx = new AudioContextClass();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function unlockAudioContext(): void {
  try {
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  } catch {}
}

/**
 * Synthesizes a single luxury hotel reception chime (Ding-Dong-Ding).
 * Frequency sequence: F5 (698.46Hz) -> A5 (880.00Hz) -> C6 (1046.50Hz)
 */
function playChimeStrike(ctx: AudioContext, masterVolume: number, startTime: number): void {
  const notes = [
    { freq: 698.46, delay: 0.0, duration: 0.65 }, // F5
    { freq: 880.00, delay: 0.22, duration: 0.75 }, // A5
    { freq: 1046.5, delay: 0.44, duration: 1.10 }, // C6
  ];

  notes.forEach((note) => {
    const noteStart = startTime + note.delay;

    // Primary Tone (Sine for warm bell purity)
    const osc1 = ctx.createOscillator();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(note.freq, noteStart);

    // Harmonic Overtone (Triangle for subtle acoustic body)
    const osc2 = ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(note.freq * 2, noteStart);

    const gain1 = ctx.createGain();
    const gain2 = ctx.createGain();

    const noteVol = Math.max(0.001, masterVolume * 0.45);
    const harmonicVol = noteVol * 0.22;

    // Envelope for osc1: quick attack + smooth exponential decay
    gain1.gain.setValueAtTime(0.0001, noteStart);
    gain1.gain.linearRampToValueAtTime(noteVol, noteStart + 0.02);
    gain1.gain.exponentialRampToValueAtTime(0.0001, noteStart + note.duration);

    // Envelope for osc2
    gain2.gain.setValueAtTime(0.0001, noteStart);
    gain2.gain.linearRampToValueAtTime(harmonicVol, noteStart + 0.015);
    gain2.gain.exponentialRampToValueAtTime(0.0001, noteStart + note.duration * 0.7);

    osc1.connect(gain1);
    osc2.connect(gain2);

    gain1.connect(ctx.destination);
    gain2.connect(ctx.destination);

    osc1.start(noteStart);
    osc2.start(noteStart);

    osc1.stop(noteStart + note.duration + 0.05);
    osc2.stop(noteStart + note.duration + 0.05);

    activeOscillators.push(osc1, osc2);

    osc1.onended = () => {
      activeOscillators = activeOscillators.filter((o) => o !== osc1 && o !== osc2);
    };
  });
}

/**
 * Stops all currently playing chimes and clears scheduled repeat timers.
 */
export function stopOrderNotificationSound(): void {
  for (const timer of activeTimers) {
    clearTimeout(timer);
  }
  activeTimers = [];

  for (const osc of activeOscillators) {
    try {
      osc.stop();
    } catch {}
  }
  activeOscillators = [];

  notifyPlaybackState(false);
}

/**
 * Plays the incoming order notification sound based on current or custom settings.
 */
export function playOrderNotificationSound(customSettings?: Partial<OrderSoundSettings>): void {
  stopOrderNotificationSound();

  const cfg = { ...getOrderSoundSettings(), ...(customSettings || {}) };
  if (!cfg.isEnabled || cfg.volume <= 0) return;

  const ctx = getAudioContext();
  if (!ctx) return;

  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }

  const opt = ORDER_SOUND_REPEAT_OPTIONS.find((o) => o.value === cfg.repeat) || ORDER_SOUND_REPEAT_OPTIONS[1];
  const totalCycles = opt.cycles;
  const cycleIntervalMs = 1800; // 1.8 seconds per chime cycle

  notifyPlaybackState(true);

  for (let i = 0; i < totalCycles; i++) {
    const timer = setTimeout(() => {
      if (!audioCtx || audioCtx.state === 'closed') {
        stopOrderNotificationSound();
        return;
      }
      playChimeStrike(audioCtx, cfg.volume, audioCtx.currentTime);

      // If it's the last cycle and not loop, turn off playing state after chime finishes
      if (i === totalCycles - 1 && cfg.repeat !== 'loop') {
        const finalTimer = setTimeout(() => {
          notifyPlaybackState(false);
        }, 1600);
        activeTimers.push(finalTimer);
      }
    }, i * cycleIntervalMs);

    activeTimers.push(timer);
  }
}

/**
 * Quick preview / test helper: toggles sound if currently playing, or starts test chime.
 */
export function toggleTestOrderNotificationSound(customSettings?: Partial<OrderSoundSettings>): boolean {
  if (isOrderSoundPlaying()) {
    stopOrderNotificationSound();
    return false;
  } else {
    playOrderNotificationSound(customSettings);
    return true;
  }
}
