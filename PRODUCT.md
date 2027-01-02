# Robot

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Next.js exports a static site. esbuild bundles the TypeScript simulator and its workers. Three.js renders the scene, MuJoCo runs the physics in WebAssembly and ONNX Runtime Web runs the models. Training uses Python.

## Users

The builder of two Arduino walkers wants to try spoken-style instructions in text, inspect movement, and tune a shared policy for new tasks. Visitors can watch and drive the simulation.

## Purpose

Start with a biped, then a quadruped. Let the user see how a command and the visible scene guide a physical simulation. Make the model and the training procedure available alongside the demonstration.

## Evidence and constraints

The reference builds are advayc/humanoid-robot and advayc/Quadruped. Their sketches define servo channels, neutral positions and motion patterns. Dimensions, masses and fabrication details are inferred. Show real rollouts, including failures. Keep commands, camera observations and lessons local. The two appearances share a single calibrated policy camera. Hardware control and real-world calibration are outside the simulation.
