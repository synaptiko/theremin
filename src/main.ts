import "./styles.css";
import {
  Activity,
  AudioWaveform,
  Camera,
  CircleStop,
  Hand,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  Waves,
  createIcons,
} from "lucide";
import {
  DrawingUtils,
  FilesetResolver,
  HandLandmarker,
  type Category,
  type HandLandmarkerResult,
  type NormalizedLandmark,
} from "@mediapipe/tasks-vision";
import * as Tone from "tone";

type VoiceSide = "left" | "right";
type Waveform = "sine" | "triangle" | "sawtooth";
type PitchMode = "free" | "scale";
type ScaleId =
  | "major"
  | "natural-minor"
  | "harmonic-minor"
  | "melodic-minor"
  | "major-pentatonic"
  | "minor-pentatonic"
  | "blues"
  | "dorian"
  | "mixolydian";

type Settings = {
  voices: Record<VoiceSide, VoiceSettings>;
  tuning: TuningSettings;
  smoothingSeconds: number;
  holdTone: boolean;
};

type VoiceSettings = {
  minFrequency: number;
  maxFrequency: number;
  maxVibratoCents: number;
  waveform: Waveform;
};

type TuningSettings = {
  mode: PitchMode;
  root: number;
  scale: ScaleId;
  bendCents: number;
};

type Palm = {
  label: string;
  score: number;
  landmarks: NormalizedLandmark[];
  center: NormalizedLandmark;
  screenX: number;
  screenY: number;
  side: VoiceSide;
};

type VoiceState = {
  pitch: number;
  volume: number;
  vibrato: number;
};

const TASKS_VERSION = "0.10.35";
const CAMERA_TIMEOUT_MS = 20000;
const VIDEO_PLAY_TIMEOUT_MS = 8000;
const VOICE_MAX_GAIN = 0.52;
const WASM_ROOT = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${TASKS_VERSION}/wasm`;
const HAND_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";
const SCALE_INTERVALS: Record<ScaleId, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  "natural-minor": [0, 2, 3, 5, 7, 8, 10],
  "harmonic-minor": [0, 2, 3, 5, 7, 8, 11],
  "melodic-minor": [0, 2, 3, 5, 7, 9, 11],
  "major-pentatonic": [0, 2, 4, 7, 9],
  "minor-pentatonic": [0, 3, 5, 7, 10],
  blues: [0, 3, 5, 6, 7, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
};

const el = <T extends HTMLElement>(id: string) => {
  const node = document.getElementById(id);
  if (!node) {
    throw new Error(`Missing element #${id}`);
  }
  return node as T;
};

const video = el<HTMLVideoElement>("inputVideo");
const canvas = el<HTMLCanvasElement>("landmarkCanvas");
const cameraFrame = el<HTMLDivElement>("cameraFrame");
const trackingBadge = el<HTMLDivElement>("trackingBadge");
const statusText = el<HTMLParagraphElement>("statusText");
const startButton = el<HTMLButtonElement>("startButton");
const muteButton = el<HTMLButtonElement>("muteButton");
const leftPitchValue = el<HTMLElement>("leftPitchValue");
const leftVolumeValue = el<HTMLElement>("leftVolumeValue");
const leftNoteValue = el<HTMLElement>("leftNoteValue");
const leftVibratoReadout = el<HTMLElement>("leftVibratoReadout");
const leftPitchMeter = el<HTMLSpanElement>("leftPitchMeter");
const leftVolumeMeter = el<HTMLSpanElement>("leftVolumeMeter");
const rightPitchValue = el<HTMLElement>("rightPitchValue");
const rightVolumeValue = el<HTMLElement>("rightVolumeValue");
const rightNoteValue = el<HTMLElement>("rightNoteValue");
const rightVibratoReadout = el<HTMLElement>("rightVibratoReadout");
const rightPitchMeter = el<HTMLSpanElement>("rightPitchMeter");
const rightVolumeMeter = el<HTMLSpanElement>("rightVolumeMeter");
const leftMinFrequency = el<HTMLInputElement>("leftMinFrequency");
const leftMaxFrequency = el<HTMLInputElement>("leftMaxFrequency");
const leftVibrato = el<HTMLInputElement>("leftVibrato");
const leftVibratoValue = el<HTMLElement>("leftVibratoValue");
const rightMinFrequency = el<HTMLInputElement>("rightMinFrequency");
const rightMaxFrequency = el<HTMLInputElement>("rightMaxFrequency");
const rightVibrato = el<HTMLInputElement>("rightVibrato");
const rightVibratoValue = el<HTMLElement>("rightVibratoValue");
const scaleRoot = el<HTMLSelectElement>("scaleRoot");
const scaleType = el<HTMLSelectElement>("scaleType");
const scaleBend = el<HTMLInputElement>("scaleBend");
const scaleBendValue = el<HTMLElement>("scaleBendValue");
const smoothing = el<HTMLInputElement>("smoothing");
const smoothingValue = el<HTMLElement>("smoothingValue");
const holdTone = el<HTMLInputElement>("holdTone");

const canvasContext = canvas.getContext("2d");
if (!canvasContext) {
  throw new Error("Canvas 2D context is unavailable.");
}

const context: CanvasRenderingContext2D = canvasContext;
const drawingUtils = new DrawingUtils(context);
const settings: Settings = readSettings();

let handLandmarker: HandLandmarker | undefined;
let mediaStream: MediaStream | undefined;
let animationFrame = 0;
let lastVideoTime = -1;
let isRunning = false;
let isMuted = false;
const sides: VoiceSide[] = ["left", "right"];
const voiceStates: Record<VoiceSide, VoiceState> = {
  left: { pitch: 110, volume: 0, vibrato: 0 },
  right: { pitch: 440, volume: 0, vibrato: 0 },
};

const iconSet = {
  Activity,
  AudioWaveform,
  Camera,
  CircleStop,
  Hand,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  Waves,
};

refreshIcons();

class ThereminVoice {
  private oscillator: Tone.Oscillator | undefined;
  private gain: Tone.Gain | undefined;
  private filter: Tone.Filter | undefined;
  private delay: Tone.FeedbackDelay | undefined;
  private lfo: Tone.LFO | undefined;

  async start(waveform: Waveform) {
    await Tone.start();

    if (this.oscillator) {
      this.setWaveform(waveform);
      return;
    }

    this.gain = new Tone.Gain(0).toDestination();
    this.filter = new Tone.Filter(1600, "lowpass");
    this.delay = new Tone.FeedbackDelay({
      delayTime: 0.075,
      feedback: 0.12,
      wet: 0.11,
    });
    this.oscillator = new Tone.Oscillator(440, waveform);
    this.lfo = new Tone.LFO({
      frequency: 5.4,
      min: 0,
      max: 0,
    });

    this.oscillator.connect(this.filter);
    this.filter.connect(this.delay);
    this.delay.connect(this.gain);
    this.lfo.connect(this.oscillator.detune);
    this.lfo.start();
    this.oscillator.start();
  }

  setWaveform(waveform: Waveform) {
    if (this.oscillator) {
      this.oscillator.type = waveform;
    }
  }

  setVibrato(cents: number) {
    if (!this.lfo) {
      return;
    }
    this.lfo.min = -cents;
    this.lfo.max = cents;
  }

  update(frequency: number, volume: number, rampSeconds: number) {
    if (!this.oscillator || !this.gain || !this.filter) {
      return;
    }

    const audibleVolume = isMuted ? 0 : volume;
    this.oscillator.frequency.rampTo(frequency, rampSeconds);
    this.filter.frequency.rampTo(clamp(frequency * 3.2, 700, 4200), rampSeconds);
    this.gain.gain.rampTo(audibleVolume, Math.max(0.015, rampSeconds));
  }

  silence(rampSeconds = 0.12) {
    if (this.gain) {
      this.gain.gain.rampTo(0, rampSeconds);
    }
  }

  stop() {
    this.silence(0.04);
    this.lfo?.stop();
    this.oscillator?.stop("+0.05");
    window.setTimeout(() => {
      this.oscillator?.dispose();
      this.gain?.dispose();
      this.filter?.dispose();
      this.delay?.dispose();
      this.lfo?.dispose();
      this.oscillator = undefined;
      this.gain = undefined;
      this.filter = undefined;
      this.delay = undefined;
      this.lfo = undefined;
    }, 90);
  }
}

const voices: Record<VoiceSide, ThereminVoice> = {
  left: new ThereminVoice(),
  right: new ThereminVoice(),
};

startButton.addEventListener("click", () => {
  if (isRunning) {
    stopSession();
    return;
  }

  void startSession();
});

muteButton.addEventListener("click", () => {
  isMuted = !isMuted;
  muteButton.innerHTML = isMuted
    ? '<i data-lucide="volume-2"></i><span>Unmute</span>'
    : '<i data-lucide="volume-x"></i><span>Mute</span>';
  refreshIcons();

  if (isMuted) {
    silenceVoices();
  }
});

document
  .querySelectorAll<HTMLInputElement>('input[name="leftWaveform"], input[name="rightWaveform"]')
  .forEach((input) => {
    input.addEventListener("change", () => {
      if (!input.checked) {
        return;
      }
      Object.assign(settings, readSettings());
      voices.left.setWaveform(settings.voices.left.waveform);
      voices.right.setWaveform(settings.voices.right.waveform);
    });
  });

document.querySelectorAll<HTMLInputElement>('input[name="pitchMode"]').forEach((input) => {
  input.addEventListener("change", () => {
    if (!input.checked) {
      return;
    }
    Object.assign(settings, readSettings());
    syncSettingsLabels();
  });
});

[
  leftMinFrequency,
  leftMaxFrequency,
  leftVibrato,
  rightMinFrequency,
  rightMaxFrequency,
  rightVibrato,
  scaleRoot,
  scaleType,
  scaleBend,
  smoothing,
  holdTone,
].forEach((input) => {
  input.addEventListener("input", () => {
    Object.assign(settings, readSettings());
    sides.forEach((side) => voices[side].setVibrato(voiceStates[side].vibrato));
    syncSettingsLabels();
  });
});

syncSettingsLabels();
renderIdle();

async function startSession() {
  setStatus("Starting audio");
  setButtonBusy(true);

  try {
    await Promise.all(sides.map((side) => voices[side].start(settings.voices[side].waveform)));
    setStatus("Loading hand tracker");
    handLandmarker = handLandmarker ?? (await createHandLandmarker());

    setStatus("Opening camera");
    mediaStream = await requestCameraStream();

    video.srcObject = mediaStream;
    await withTimeout(video.play(), VIDEO_PLAY_TIMEOUT_MS, "Camera stream did not start playback.");
    resizeCanvasToVideo();

    isRunning = true;
    lastVideoTime = -1;
    cameraFrame.classList.add("is-live");
    muteButton.disabled = false;
    setStartButton(true);
    setStatus("Tracking");
    renderLoop();
  } catch (error) {
    console.error(error);
    stopSession();
    setStatus(error instanceof Error ? error.message : "Unable to start");
  } finally {
    setButtonBusy(false);
  }
}

function stopSession() {
  isRunning = false;
  isMuted = false;
  resetVoiceStates();
  cancelAnimationFrame(animationFrame);
  mediaStream?.getTracks().forEach((track) => track.stop());
  mediaStream = undefined;
  video.srcObject = null;
  cameraFrame.classList.remove("is-live");
  muteButton.disabled = true;
  muteButton.innerHTML = '<i data-lucide="volume-x"></i><span>Mute</span>';
  setStartButton(false);
  stopVoices();
  renderIdle();
  setStatus("Idle");
}

function requestCameraStream() {
  if (!navigator.mediaDevices?.getUserMedia) {
    return Promise.reject(new Error("Camera access is not available in this browser."));
  }

  let timedOut = false;
  return new Promise<MediaStream>((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      timedOut = true;
      reject(new Error("Camera permission or device startup timed out."));
    }, CAMERA_TIMEOUT_MS);

    navigator.mediaDevices
      .getUserMedia({
        video: {
          facingMode: "user",
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      })
      .then((stream) => {
        if (timedOut) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        window.clearTimeout(timeout);
        resolve(stream);
      })
      .catch((error: unknown) => {
        if (!timedOut) {
          window.clearTimeout(timeout);
          reject(error);
        }
      });
  });
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string) {
  return new Promise<T>((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      reject(new Error(message));
    }, timeoutMs);

    promise
      .then((value) => {
        window.clearTimeout(timeout);
        resolve(value);
      })
      .catch((error: unknown) => {
        window.clearTimeout(timeout);
        reject(error);
      });
  });
}

async function createHandLandmarker() {
  const vision = await FilesetResolver.forVisionTasks(WASM_ROOT);
  const baseOptions = {
    modelAssetPath: HAND_MODEL_URL,
  };

  try {
    return await HandLandmarker.createFromOptions(vision, {
      baseOptions: { ...baseOptions, delegate: "GPU" },
      runningMode: "VIDEO",
      numHands: 2,
      minHandDetectionConfidence: 0.58,
      minHandPresenceConfidence: 0.55,
      minTrackingConfidence: 0.55,
    });
  } catch (error) {
    console.warn("GPU hand tracking unavailable; falling back to CPU.", error);
    return HandLandmarker.createFromOptions(vision, {
      baseOptions,
      runningMode: "VIDEO",
      numHands: 2,
      minHandDetectionConfidence: 0.58,
      minHandPresenceConfidence: 0.55,
      minTrackingConfidence: 0.55,
    });
  }
}

function renderLoop() {
  if (!isRunning || !handLandmarker) {
    return;
  }

  if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
    resizeCanvasToVideo();

    if (video.currentTime !== lastVideoTime) {
      const result = handLandmarker.detectForVideo(video, performance.now());
      updateFromResult(result);
      lastVideoTime = video.currentTime;
    }
  }

  animationFrame = requestAnimationFrame(renderLoop);
}

function updateFromResult(result: HandLandmarkerResult) {
  context.clearRect(0, 0, canvas.width, canvas.height);

  const palms = extractPalms(result);
  drawSplitGuide();
  drawPalms(palms);
  trackingBadge.textContent = `${palms.length} ${palms.length === 1 ? "palm" : "palms"}`;

  sides.forEach((side) => {
    const palm = selectSidePalm(palms, side);
    const state = voiceStates[side];
    const voiceSettings = settings.voices[side];

    if (!palm) {
      if (!settings.holdTone) {
        state.volume = smooth(state.volume, 0, settings.smoothingSeconds);
        state.vibrato = smooth(state.vibrato, 0, settings.smoothingSeconds);
        voices[side].setVibrato(state.vibrato);
        voices[side].update(state.pitch, state.volume, settings.smoothingSeconds);
      }

      updateReadouts(side, state);
      return;
    }

    const pitchNorm = clamp(1 - palm.screenY, 0, 1);
    const volumeNorm = sideVolume(palm.screenX, side);
    const targetPitch = mappedFrequencyFromNorm(
      pitchNorm,
      voiceSettings.minFrequency,
      voiceSettings.maxFrequency,
      settings.tuning,
    );
    const targetVolume = Math.pow(volumeNorm, 1.35) * VOICE_MAX_GAIN;
    const targetVibrato = handOpenness(palm.landmarks) * voiceSettings.maxVibratoCents;

    state.pitch = smooth(state.pitch, targetPitch, settings.smoothingSeconds);
    state.volume = smooth(state.volume, targetVolume, settings.smoothingSeconds);
    state.vibrato = smooth(state.vibrato, targetVibrato, settings.smoothingSeconds);
    voices[side].setVibrato(state.vibrato);
    voices[side].update(state.pitch, state.volume, settings.smoothingSeconds);
    updateReadouts(side, state);
  });
}

function drawSplitGuide() {
  context.save();
  context.setLineDash([12, 12]);
  context.strokeStyle = "rgba(255, 253, 248, 0.34)";
  context.lineWidth = 3;
  context.beginPath();
  context.moveTo(canvas.width / 2, 0);
  context.lineTo(canvas.width / 2, canvas.height);
  context.stroke();
  context.restore();
}

function extractPalms(result: HandLandmarkerResult): Palm[] {
  return result.landmarks.map((landmarks, index) => {
    const category = bestCategory(result.handedness[index]);
    const center = palmCenter(landmarks);
    return {
      label: category?.categoryName ?? "Palm",
      score: category?.score ?? 0,
      landmarks,
      center,
      screenX: 1 - center.x,
      screenY: center.y,
      side: 1 - center.x < 0.5 ? "left" : "right",
    };
  });
}

function drawPalms(palms: Palm[]) {
  palms.forEach((palm) => {
    const color = palm.side === "left" ? "#00a19b" : "#d9951d";
    drawingUtils.drawConnectors(palm.landmarks, HandLandmarker.HAND_CONNECTIONS, {
      color,
      lineWidth: 4,
    });
    drawingUtils.drawLandmarks(palm.landmarks, {
      color: "#fffdf8",
      fillColor: color,
      lineWidth: 1,
      radius: 3.8,
    });

    context.beginPath();
    context.arc(palm.center.x * canvas.width, palm.center.y * canvas.height, 13, 0, Math.PI * 2);
    context.fillStyle = color;
    context.globalAlpha = 0.62;
    context.fill();
    context.globalAlpha = 1;
  });
}

function selectSidePalm(palms: Palm[], side: VoiceSide) {
  return palms
    .filter((palm) => palm.side === side)
    .reduce<Palm | undefined>(
      (best, palm) => (!best || palm.score > best.score ? palm : best),
      undefined,
    );
}

function sideVolume(screenX: number, side: VoiceSide) {
  const raw = side === "left" ? (0.5 - screenX) / 0.5 : (screenX - 0.5) / 0.5;
  return smoothStep(0.04, 0.96, clamp(raw, 0, 1));
}

function palmCenter(landmarks: NormalizedLandmark[]): NormalizedLandmark {
  const palmIndices = [0, 1, 5, 9, 13, 17];
  const center = palmIndices.reduce(
    (sum, index) => {
      const point = landmarks[index];
      return {
        x: sum.x + point.x,
        y: sum.y + point.y,
        z: sum.z + point.z,
        visibility: sum.visibility + (point.visibility ?? 0),
      };
    },
    { x: 0, y: 0, z: 0, visibility: 0 },
  );

  return {
    x: center.x / palmIndices.length,
    y: center.y / palmIndices.length,
    z: center.z / palmIndices.length,
    visibility: center.visibility / palmIndices.length,
  };
}

function handOpenness(landmarks: NormalizedLandmark[]) {
  const fingers = [
    { mcp: 5, pip: 6, tip: 8 },
    { mcp: 9, pip: 10, tip: 12 },
    { mcp: 13, pip: 14, tip: 16 },
    { mcp: 17, pip: 18, tip: 20 },
  ];
  const wrist = landmarks[0];
  const scores = fingers.map(({ mcp, pip, tip }) => {
    const reachRatio =
      distance3d(wrist, landmarks[tip]) / Math.max(0.001, distance3d(wrist, landmarks[pip]));
    const reachScore = smoothStep(1.02, 1.38, reachRatio);
    const angleScore = smoothStep(2.25, 2.95, angleAt(landmarks[mcp], landmarks[pip], landmarks[tip]));

    return reachScore * 0.62 + angleScore * 0.38;
  });

  return clamp(scores.reduce((sum, score) => sum + score, 0) / scores.length, 0, 1);
}

function distance3d(a: NormalizedLandmark, b: NormalizedLandmark) {
  return Math.hypot(a.x - b.x, a.y - b.y, (a.z ?? 0) - (b.z ?? 0));
}

function angleAt(a: NormalizedLandmark, b: NormalizedLandmark, c: NormalizedLandmark) {
  const ab = { x: a.x - b.x, y: a.y - b.y, z: (a.z ?? 0) - (b.z ?? 0) };
  const cb = { x: c.x - b.x, y: c.y - b.y, z: (c.z ?? 0) - (b.z ?? 0) };
  const dot = ab.x * cb.x + ab.y * cb.y + ab.z * cb.z;
  const magnitude = Math.hypot(ab.x, ab.y, ab.z) * Math.hypot(cb.x, cb.y, cb.z);

  return Math.acos(clamp(dot / Math.max(0.000001, magnitude), -1, 1));
}

function bestCategory(categories: Category[] | undefined) {
  return categories?.reduce<Category | undefined>(
    (best, category) => (!best || category.score > best.score ? category : best),
    undefined,
  );
}

function frequencyFromNorm(norm: number, minHz: number, maxHz: number) {
  const low = Math.max(20, Math.min(minHz, maxHz - 1));
  const high = Math.max(low + 1, maxHz);
  return Math.exp(Math.log(low) + (Math.log(high) - Math.log(low)) * norm);
}

function mappedFrequencyFromNorm(
  norm: number,
  minHz: number,
  maxHz: number,
  tuning: TuningSettings,
) {
  const rawFrequency = frequencyFromNorm(norm, minHz, maxHz);
  if (tuning.mode === "free") {
    return rawFrequency;
  }

  return scaleConstrainedFrequency(rawFrequency, minHz, maxHz, tuning);
}

function scaleConstrainedFrequency(
  rawFrequency: number,
  minHz: number,
  maxHz: number,
  tuning: TuningSettings,
) {
  const lowMidi = frequencyToMidi(Math.max(20, minHz));
  const highMidi = frequencyToMidi(Math.max(minHz + 1, maxHz));
  const rawMidi = frequencyToMidi(rawFrequency);
  const scaleNotes = scaleMidiNotes(lowMidi, highMidi, tuning.root, tuning.scale);

  if (scaleNotes.length === 0) {
    return rawFrequency;
  }

  const nearest = scaleNotes.reduce((best, note) =>
    Math.abs(note - rawMidi) < Math.abs(best - rawMidi) ? note : best,
  );
  const bendSemitones = tuning.bendCents / 100;
  const bentMidi = nearest + clamp(rawMidi - nearest, -bendSemitones, bendSemitones);

  return midiToFrequency(clamp(bentMidi, scaleNotes[0], scaleNotes[scaleNotes.length - 1]));
}

function scaleMidiNotes(lowMidi: number, highMidi: number, root: number, scale: ScaleId) {
  const intervals = SCALE_INTERVALS[scale];
  const notes: number[] = [];

  for (let octave = -2; octave <= 10; octave += 1) {
    const octaveRoot = root + octave * 12;
    intervals.forEach((interval) => {
      const note = octaveRoot + interval;
      if (note >= lowMidi && note <= highMidi) {
        notes.push(note);
      }
    });
  }

  return notes.sort((a, b) => a - b);
}

function frequencyToMidi(frequency: number) {
  return 69 + 12 * Math.log2(frequency / 440);
}

function midiToFrequency(midi: number) {
  return 440 * 2 ** ((midi - 69) / 12);
}

function smooth(current: number, target: number, seconds: number) {
  const coefficient = clamp(seconds * 8, 0.12, 0.92);
  return current + (target - current) * (1 - coefficient);
}

function smoothStep(edge0: number, edge1: number, value: number) {
  const x = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return x * x * (3 - 2 * x);
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function numericInput(input: HTMLInputElement | HTMLSelectElement, fallback: number) {
  const value = Number(input.value);
  return Number.isFinite(value) ? value : fallback;
}

function selectedWaveform(name: string, fallback: Waveform): Waveform {
  const value = document.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)?.value;
  return value === "sine" || value === "triangle" || value === "sawtooth" ? value : fallback;
}

function selectedPitchMode(): PitchMode {
  const value = document.querySelector<HTMLInputElement>('input[name="pitchMode"]:checked')?.value;
  return value === "scale" ? "scale" : "free";
}

function selectedScale(): ScaleId {
  const value = scaleType.value;
  return value in SCALE_INTERVALS ? (value as ScaleId) : "major";
}

function readSettings(): Settings {
  return {
    voices: {
      left: {
        minFrequency: numericInput(leftMinFrequency, 55),
        maxFrequency: numericInput(leftMaxFrequency, 440),
        maxVibratoCents: numericInput(leftVibrato, 30),
        waveform: selectedWaveform("leftWaveform", "sine"),
      },
      right: {
        minFrequency: numericInput(rightMinFrequency, 220),
        maxFrequency: numericInput(rightMaxFrequency, 1760),
        maxVibratoCents: numericInput(rightVibrato, 45),
        waveform: selectedWaveform("rightWaveform", "sawtooth"),
      },
    },
    tuning: {
      mode: selectedPitchMode(),
      root: clamp(Math.round(numericInput(scaleRoot, 0)), 0, 11),
      scale: selectedScale(),
      bendCents: numericInput(scaleBend, 18),
    },
    smoothingSeconds: Number(smoothing.value) / 1000,
    holdTone: holdTone.checked,
  };
}

function readoutRefs(side: VoiceSide) {
  return side === "left"
    ? {
        pitchValue: leftPitchValue,
        volumeValue: leftVolumeValue,
        noteValue: leftNoteValue,
        vibratoValue: leftVibratoReadout,
        pitchMeter: leftPitchMeter,
        volumeMeter: leftVolumeMeter,
      }
    : {
        pitchValue: rightPitchValue,
        volumeValue: rightVolumeValue,
        noteValue: rightNoteValue,
        vibratoValue: rightVibratoReadout,
        pitchMeter: rightPitchMeter,
        volumeMeter: rightVolumeMeter,
      };
}

function syncSettingsLabels() {
  smoothingValue.textContent = `${Math.round(settings.smoothingSeconds * 1000)} ms`;
  leftVibratoValue.textContent = `${settings.voices.left.maxVibratoCents} cents`;
  rightVibratoValue.textContent = `${settings.voices.right.maxVibratoCents} cents`;
  scaleBendValue.textContent = `${settings.tuning.bendCents} cents`;
  const scaleControlsDisabled = settings.tuning.mode === "free";
  scaleRoot.disabled = scaleControlsDisabled;
  scaleType.disabled = scaleControlsDisabled;
  scaleBend.disabled = scaleControlsDisabled;

  sides.forEach((side) => {
    const voiceSettings = settings.voices[side];
    if (voiceSettings.minFrequency < voiceSettings.maxFrequency) {
      return;
    }

    const maxInput = side === "left" ? leftMaxFrequency : rightMaxFrequency;
    maxInput.value = String(voiceSettings.minFrequency + 10);
    voiceSettings.maxFrequency = voiceSettings.minFrequency + 10;
  });
}

function updateReadouts(side: VoiceSide, state: VoiceState) {
  const voiceSettings = settings.voices[side];
  const pitchPercent =
    (Math.log(state.pitch) - Math.log(voiceSettings.minFrequency)) /
    (Math.log(voiceSettings.maxFrequency) - Math.log(voiceSettings.minFrequency));
  const refs = readoutRefs(side);

  refs.pitchValue.textContent = `${Math.round(state.pitch)} Hz`;
  refs.volumeValue.textContent = `${Math.round((state.volume / VOICE_MAX_GAIN) * 100)}%`;
  refs.noteValue.textContent = nearestNote(state.pitch);
  refs.vibratoValue.textContent = `${Math.round(state.vibrato)}c`;
  refs.pitchMeter.style.width = `${clamp(pitchPercent, 0, 1) * 100}%`;
  refs.volumeMeter.style.width = `${clamp(state.volume / VOICE_MAX_GAIN, 0, 1) * 100}%`;
}

function renderIdle() {
  context.clearRect(0, 0, canvas.width, canvas.height);
  trackingBadge.textContent = "0 palms";
  sides.forEach((side) => {
    const refs = readoutRefs(side);
    refs.pitchValue.textContent = "-- Hz";
    refs.volumeValue.textContent = "0%";
    refs.noteValue.textContent = "--";
    refs.vibratoValue.textContent = "0c";
    refs.pitchMeter.style.width = "0%";
    refs.volumeMeter.style.width = "0%";
  });
}

function nearestNote(frequency: number) {
  const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const midi = Math.round(69 + 12 * Math.log2(frequency / 440));
  const name = names[((midi % 12) + 12) % 12];
  const octave = Math.floor(midi / 12) - 1;
  return `${name}${octave}`;
}

function resizeCanvasToVideo() {
  const width = video.videoWidth || 1280;
  const height = video.videoHeight || 720;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
    cameraFrame.style.aspectRatio = `${width} / ${height}`;
  }
}

function setStatus(status: string) {
  statusText.textContent = status;
}

function setButtonBusy(isBusy: boolean) {
  startButton.disabled = isBusy;
  if (isBusy) {
    startButton.querySelector("span")!.textContent = "Starting";
  } else if (!isRunning) {
    startButton.querySelector("span")!.textContent = "Start";
  }
}

function setStartButton(running: boolean) {
  startButton.innerHTML = running
    ? '<i data-lucide="circle-stop"></i><span>Stop</span>'
    : '<i data-lucide="camera"></i><span>Start</span>';
  refreshIcons();
}

function refreshIcons() {
  createIcons({ icons: iconSet });
}

function silenceVoices() {
  sides.forEach((side) => voices[side].silence());
}

function stopVoices() {
  sides.forEach((side) => voices[side].stop());
}

function resetVoiceStates() {
  voiceStates.left = { pitch: 110, volume: 0, vibrato: 0 };
  voiceStates.right = { pitch: 440, volume: 0, vibrato: 0 };
}
