# Session Summary

## Goal

Create a small browser app that uses webcam hand tracking as an AI-driven control surface for a theremin-like instrument.

## Research Direction

MediaPipe Hand Landmarker was selected for hand tracking because it is designed for browser/WASM real-time hand landmark detection. ControlNet-style approaches were considered less appropriate because they are aimed at image generation/control rather than low-latency webcam landmark tracking.

Tone.js was used for browser audio synthesis.

## Work Completed

- Created a Vite/TypeScript web app from an empty project directory.
- Added MediaPipe Tasks Vision, Tone.js, and Lucide icons.
- Built a responsive UI with webcam preview, tracking overlay, readouts, and controls.
- Implemented live MediaPipe hand landmark detection.
- Implemented Tone.js synth voices.
- Added camera startup error recovery and timeouts.
- Added hand openness detection for vibrato control.
- Refactored the instrument from one shared voice into two independent side-based voices.
- Added per-side voice controls:
  - Frequency range.
  - Waveform.
  - Maximum vibrato.
- Changed volume mapping:
  - Center line is quiet.
  - Outer side edges are louder.
- Added Free and Scale pitch modes.
- Added common scale selections and micro-bend control.
- Verified production builds with `npm run build`.
- Smoke-tested the UI with headless Chrome where possible.

## Current Behavior

- Left screen half controls the left synth voice.
- Right screen half controls the right synth voice.
- Palm vertical position maps to pitch.
- Palm horizontal distance from center maps to volume.
- Hand openness maps to vibrato depth.
- Free mode is continuous.
- Scale mode keeps pitch near the selected key and scale, with small configurable pitch drift.

## Notes

- Webcam video is processed locally in the browser.
- MediaPipe assets are downloaded from external public URLs at runtime.
- A real camera/browser session is needed to judge musical feel accurately.
