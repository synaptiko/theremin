# Palm Theremin

A browser-based theremin-like instrument controlled by webcam hand tracking.

[Play Palm Theremin](https://jiri-prokop-pb.github.io/theremin/)

The app uses MediaPipe Hand Landmarker to track palm positions and hand openness in real time, then maps each half of the screen to an independent synth voice. It is intended as an experimental musical interface: expressive enough for free theremin-style glides, but with an optional scale mode for more melodic control.

## Features

- Webcam hand tracking through MediaPipe Tasks Vision.
- Two independent voices:
  - Left half of the camera frame controls the left voice.
  - Right half controls the right voice.
- Per-voice settings:
  - Frequency range.
  - Waveform: sine, triangle, or saw.
  - Maximum vibrato depth.
- Position mapping:
  - Vertical hand position controls pitch.
  - Horizontal distance from the center line controls volume.
  - Near the center line is quiet; near the outer edge is loud.
- Hand openness mapping:
  - Closed hand produces little or no vibrato.
  - Open hand approaches the configured maximum vibrato.
- Pitch modes:
  - Free mode keeps continuous theremin-style pitch.
  - Scale mode constrains pitch to a selected key and scale.
  - Micro bend allows limited pitch drift around scale tones.
- Common scales:
  - Major.
  - Natural minor.
  - Harmonic minor.
  - Melodic minor.
  - Major pentatonic.
  - Minor pentatonic.
  - Blues.
  - Dorian.
  - Mixolydian.

## Tech Stack

- Vite
- TypeScript
- MediaPipe Tasks Vision
- Tone.js
- Lucide icons

## How It Works

The app reads webcam frames in the browser and sends them to MediaPipe Hand Landmarker. Each detected hand produces 21 normalized landmarks. The app derives:

- Palm center from wrist and palm landmarks.
- Screen side from mirrored palm center `x`.
- Pitch from palm center `y`.
- Volume from distance to the side's outer edge.
- Vibrato from an averaged finger openness score.

The synth layer uses one Tone.js oscillator per side. Each voice has its own oscillator, gain, low-pass filter, short delay, and vibrato LFO.

In scale mode, raw continuous pitch is converted to MIDI space, pulled toward the nearest note in the selected key/scale, and then allowed to drift by the configured micro-bend amount. This keeps edge positions musically grounded while retaining some theremin-like motion.

## Local Development

Install dependencies:

```sh
npm install
```

Run the dev server:

```sh
npm run dev -- --port 5173
```

Open:

```text
http://127.0.0.1:5173/
```

Build:

```sh
npm run build
```

Preview the production build:

```sh
npm run preview
```

## Browser Requirements

- A modern browser with webcam access.
- Camera permission must be granted.
- Localhost works for camera access in modern browsers.
- The MediaPipe WASM runtime and hand model are loaded from public CDN/model URLs.

## Privacy

Webcam frames are processed in the browser. The app does not implement recording or upload of camera video. The browser still downloads the MediaPipe runtime and model assets from external URLs.

## Current Limitations

- Hand tracking depends on lighting, camera quality, and hand visibility.
- If both hands cross the center line, voices follow the screen half where each palm center is detected.
- Scale mode is intentionally simple: it constrains pitch globally for both voices rather than per voice.
- There is no preset saving yet.
- There is no MIDI, recording, or audio export yet.

## Project Session Summary

This project started as a small AI-assisted webcam theremin prototype. The first implementation used MediaPipe Hand Landmarker for live hand tracking and Tone.js for a continuous synth voice.

The app then evolved through several iterations:

1. Added hand openness detection so a closed hand reduces vibrato and an open hand increases it.
2. Changed from one shared voice to two independent side-based voices.
3. Changed volume mapping so each side is quiet near the center and louder toward its outer edge.
4. Added per-voice frequency, waveform, and vibrato settings.
5. Added Free and Scale pitch modes with common scales and micro-bend control.

The current version is a playable two-hand browser instrument with expressive continuous control and optional musical pitch constraint.
