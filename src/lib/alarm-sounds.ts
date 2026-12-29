// ─────────────────────────────────────────────────────────────────────────────
// v2.10.160: ALARM SOUND LIBRARY — multiple notification sounds
// ─────────────────────────────────────────────────────────────────────────────
// User: "اچھا جو نوٹیفکیشن کی اواز ہے وہ بالکل اچھی نہیں ہے نوٹیفکیشن کے
// واضح مختلف فیڈ کرو اپنی مرضی سے یوزر سلیکٹ کر سکے اواز ارہی ہے بالکل
// ٹھیک لیکن ایک ہی ہے اواز مختلف شامل کرو"
// (The notification sound is not good — add DIFFERENT sounds so the user can
//  select their preferred one. The sound works fine but there is only ONE.)
//
// All sounds are synthesized with the Web Audio API — no asset files, works
// fully offline in Electron. The user picks one in Settings → Alarms &
// Reminders; the choice is stored in Settings.alarmSound and played by the
// AppShell alarm engine.
//
// Each generator receives a fresh AudioContext and must schedule its own
// notes. Shared helpers below keep the definitions tiny.

export interface AlarmSound {
  id: string;
  label: string;        // English label shown on the button
  urdu: string;         // Urdu hint shown under the label
  play: (ctx: AudioContext) => void;
}

/** One tone: oscillator + envelope, started at ctx.currentTime + delay. */
function tone(
  ctx: AudioContext,
  opts: {
    freq: number;          // frequency in Hz
    start: number;         // delay from now (seconds)
    dur: number;           // note length (seconds)
    type?: OscillatorType; // sine | square | triangle | sawtooth (default sine)
    volume?: number;       // 0..1 peak (default 0.4)
    glideTo?: number;      // if set, sweep frequency to this value over the note
  }
) {
  const { freq, start, dur, type = "sine", volume = 0.4, glideTo } = opts;
  const t0 = ctx.currentTime + start;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (glideTo !== undefined) {
    osc.frequency.linearRampToValueAtTime(glideTo, t0 + dur);
  }
  // Fast attack, smooth decay so nothing clicks
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(volume, t0 + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}

// Total duration (seconds) the longest sound takes — used to close the
// AudioContext after playback finishes.
const MAX_SOUND_SECONDS = 4.5;

export const ALARM_SOUNDS: AlarmSound[] = [
  // ─── v2.10.161: REAL ALARM sounds — user feedback on v2.10.160: ─────
  //   "ان میں کوئی اواز بھی اتنی اچھی نہیں ہے کہ وہ الرٹ دے... جس طرح
  //   کسی بھی مشین کے اندر خرابی کے وقت وہ ایک خوفناک اواز دیتا ہے،
  //   اس طرح کے الارم کی اوازیں ہونی چاہیے"
  //   (None of the sounds are alert-worthy — I want sounds like a machine
  //   makes when it FAULTS: loud, harsh, impossible to ignore.)
  //   These three are deliberately aggressive: loud volume, square/sawtooth
  //   waves (harsh harmonics), and rapid repetition.
  {
    id: "fault",
    label: "Machine Fault",
    urdu: "مشین فالٹ — خوفناک",
    // Industrial machine-fault KLAXON: alternating low buzzer blasts
    //   (WAH-WAH-WAH), like a factory line fault / heavy machinery
    //   breakdown. Sawtooth + square layers make it genuinely harsh.
    play: (ctx) => {
      // 5 klaxon blasts, each sweeping down like a dying machine
      [0, 0.85, 1.7, 2.55, 3.4].forEach((d) => {
        // harsh buzzer body: low saw sweep 310→150 Hz
        tone(ctx, { freq: 310, start: d, dur: 0.55, glideTo: 150, type: "sawtooth", volume: 0.55 });
        // square overtone for the metallic "claxon" edge
        tone(ctx, { freq: 620, start: d, dur: 0.55, glideTo: 300, type: "square", volume: 0.22 });
        // sub-bass rumble so it's felt, not just heard
        tone(ctx, { freq: 78, start: d, dur: 0.6, type: "square", volume: 0.3 });
      });
    },
  },
  {
    id: "emergency",
    label: "Emergency EE-AA",
    urdu: "ایمرجنسی — ای او",
    // Emergency-vehicle two-tone (EE-AA EE-AA): long alternating notes,
    //   square wave — the classic "everyone stop and look" sound.
    play: (ctx) => {
      // 4 EE-AA pairs (~4.4 s)
      for (let i = 0; i < 4; i++) {
        const t = i * 1.1;
        tone(ctx, { freq: 635, start: t, dur: 0.5, type: "square", volume: 0.5 });      // EE (higher)
        tone(ctx, { freq: 425, start: t + 0.55, dur: 0.5, type: "square", volume: 0.5 }); // AA (lower)
        // layer a triangle octave-up so it cuts through shop noise
        tone(ctx, { freq: 1270, start: t, dur: 0.5, type: "triangle", volume: 0.18 });
        tone(ctx, { freq: 850, start: t + 0.55, dur: 0.5, type: "triangle", volume: 0.18 });
      }
    },
  },
  {
    id: "urgent",
    label: "Urgent Alert",
    urdu: "فوری الرٹ",
    // Smoke-detector style: sharp rapid high beeps in tight groups —
    //   piercing, annoying, impossible to sleep through. Deliberately
    //   the most aggressive pattern in the list.
    play: (ctx) => {
      // 3 groups of (4 fast beeps + short gap), like a fire alarm chirping
      [0, 1.45, 2.9].forEach((g) => {
        for (let i = 0; i < 4; i++) {
          const t = g + i * 0.16;
          tone(ctx, { freq: 2400, start: t, dur: 0.1, type: "square", volume: 0.4 });
          tone(ctx, { freq: 3200, start: t, dur: 0.1, type: "square", volume: 0.22 });
        }
        // low "danger" underbeat between groups
        tone(ctx, { freq: 200, start: g + 0.7, dur: 0.35, type: "sawtooth", volume: 0.3 });
      });
    },
  },
  // ─── softer / melodic sounds (v2.10.160) ────────────────────────────
  {
    id: "beep",
    label: "Classic Beep",
    urdu: "عام بیپ",
    // Six short high beeps — the original v2.10.159 sound
    play: (ctx) => {
      [0, 0.45, 0.9, 1.7, 2.15, 2.6].forEach((d) =>
        tone(ctx, { freq: 880, start: d, dur: 0.35, volume: 0.4 })
      );
    },
  },
  {
    id: "chime",
    label: "Gentle Chime",
    urdu: "نرم چائیم",
    // Soft bell-like chime: three harmonically-rich strikes (C6 E6 G6)
    play: (ctx) => {
      [1046.5, 1318.5, 1568].forEach((f, i) => {
        tone(ctx, { freq: f, start: i * 0.7, dur: 1.0, volume: 0.35 });
        // add a soft octave-below layer for a "bell" body
        tone(ctx, { freq: f / 2, start: i * 0.7, dur: 1.1, volume: 0.15 });
      });
    },
  },
  {
    id: "dingdong",
    label: "Doorbell",
    urdu: "ڈور بیل",
    // Classic ding-dong: two notes, second lower
    play: (ctx) => {
      tone(ctx, { freq: 988, start: 0, dur: 0.6, volume: 0.45 });     // B5 ding
      tone(ctx, { freq: 784, start: 0.55, dur: 0.9, volume: 0.45 });  // G5 dong
      // repeat once so it is noticed
      tone(ctx, { freq: 988, start: 1.7, dur: 0.6, volume: 0.45 });
      tone(ctx, { freq: 784, start: 2.25, dur: 0.9, volume: 0.45 });
    },
  },
  {
    id: "alarm",
    label: "Alarm Clock",
    urdu: "الارم کلاک",
    // Urgent rapid ringing — square wave bursts, like a bedside alarm
    play: (ctx) => {
      // three rings, each a rapid 8-burst trill
      [0, 1.0, 2.0].forEach((ringStart) => {
        for (let i = 0; i < 8; i++) {
          tone(ctx, {
            freq: 1200 + (i % 2 === 0 ? 60 : 0),
            start: ringStart + i * 0.09,
            dur: 0.07,
            type: "square",
            volume: 0.22,
          });
        }
      });
    },
  },
  {
    id: "siren",
    label: "Siren",
    urdu: "سائرن",
    // Rising-falling sweep, repeated — impossible to miss
    play: (ctx) => {
      // three rising sweeps + three falling returns
      [0, 1.1, 2.2].forEach((d) => {
        tone(ctx, { freq: 500, start: d, dur: 0.55, glideTo: 1100, type: "triangle", volume: 0.4 });
      });
      [0.55, 1.65, 2.75].forEach((d) => {
        tone(ctx, { freq: 1100, start: d, dur: 0.55, glideTo: 600, type: "triangle", volume: 0.32 });
      });
    },
  },
  {
    id: "melody",
    label: "Pleasant Melody",
    urdu: "میلوڈی",
    // Little ascending-then-resolving tune: E5 G5 C6 D6 E6 (pentatonic-ish)
    play: (ctx) => {
      const notes: [number, number][] = [
        [659.3, 0.0],   // E5
        [784.0, 0.22],  // G5
        [1046.5, 0.44], // C6
        [1174.7, 0.66], // D6
        [1318.5, 0.88], // E6 — hold
      ];
      notes.forEach(([f, t], i) => {
        const isLast = i === notes.length - 1;
        tone(ctx, { freq: f, start: t, dur: isLast ? 1.2 : 0.3, volume: 0.38 });
        if (isLast) {
          // gentle resolve back to C6
          tone(ctx, { freq: 1046.5, start: t + 0.5, dur: 1.0, volume: 0.28 });
        }
      });
    },
  },
];

// Longest sound decides how long we keep the AudioContext alive (see
// MAX_SOUND_SECONDS at the top of the file).

export const DEFAULT_ALARM_SOUND = "fault";

export function getAlarmSound(id: string | null | undefined): AlarmSound {
  return ALARM_SOUNDS.find((s) => s.id === id) || ALARM_SOUNDS[0];
}

/**
 * Play an alarm sound by id (falls back to the classic beep).
 * Safe to call anywhere — creates its own AudioContext and closes it when
 * done. Web Audio may require a user gesture before playing; the alarm
 * engine runs after user interaction with the app, so this is fine in
 * practice (and the Test Sound button is a direct click).
 */
export function playAlarmSound(id: string | null | undefined): void {
  try {
    const Ctx =
      (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!Ctx) return;
    const ctx: AudioContext = new Ctx();
    getAlarmSound(id).play(ctx);
    setTimeout(() => ctx.close().catch(() => {}), (MAX_SOUND_SECONDS + 1) * 1000);
  } catch {
    // silent — sounds are best-effort
  }
}
