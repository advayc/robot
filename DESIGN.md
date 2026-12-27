---
name: Robot
description: A motion lab for directing a simulated robot and inspecting its response.
colors:
  action: "#d83612"
  on-action: "#fff"
  hover: "#b42e10"
  focus: "#bd381b"
  alert: "#a33017"
  success: "#08794e"
  ready: "#079865"
  ink: "#1c232a"
  slate: "#52606c"
  quiet: "#657079"
  line: "#dfe3e6"
  cloud: "#f3f5f6"
  paper: "#fdfdfc"
  field: "#fff"
  stop: "#29323a"
  stop-hover: "#10171e"
  prompt-edge: "#bbc4cc"
  button-edge: "#d3d8dc"
  pressed: "#e9edf1"
  disabled-ink: "#64717c"
  disabled-fill: "#ebedef"
  status: "#48545e"
  placeholder: "#68737d"
  viewer: "#dde3e9"
  reading: "#94a3af"
  joint-wash: "#fff0ea"
  joint-ink: "#9c311c"
  horizon: "#ebeff2"
  trail: "#41516b"
  cast-shadow: "#25364a"
  dark-action: "#ff7955"
  dark-on-action: "#24130e"
  dark-hover: "#ff987a"
  dark-focus: "#ff9273"
  dark-alert: "#ff9a81"
  dark-success: "#64e2ab"
  dark-ready: "#56dca4"
  dark-ink: "#f1f5fa"
  dark-slate: "#b7c3cf"
  dark-quiet: "#a4b1bf"
  dark-line: "#323c46"
  dark-cloud: "#232c36"
  dark-paper: "#12171d"
  dark-field: "#1b232c"
  dark-stop: "#e0e8ef"
  dark-stop-hover: "#fff"
  dark-prompt-edge: "#4b5b6b"
  dark-button-edge: "#414c59"
  dark-pressed: "#303c49"
  dark-disabled-ink: "#9cabb9"
  dark-disabled-fill: "#27313b"
  dark-status: "#c0cbd5"
  dark-placeholder: "#9ba9b7"
  dark-viewer: "#232d38"
  dark-reading: "#71879b"
  dark-joint-wash: "#40261f"
  dark-joint-ink: "#ffb398"
  dark-horizon: "#1d242e"
  dark-trail: "#c5d5e9"
  dark-cast-shadow: "#03080e"
  marker-red: "#e04036"
  marker-blue: "#2169de"
  marker-green: "#0dac69"
  marker-yellow: "#ffd425"
  marker-purple: "#9357df"
  marker-orange: "#ff821e"
typography:
  display:
    fontFamily: "Manrope, 'Public Sans', sans-serif"
    fontSize: "clamp(32px, 3vw, 50px)"
    fontWeight: 720
    lineHeight: 1.2
    letterSpacing: "-0.04em"
  headline:
    fontFamily: "Manrope, 'Public Sans', sans-serif"
    fontSize: "clamp(24px, 1.87vw, 31px)"
    fontWeight: 750
    lineHeight: 1.2
    letterSpacing: "-0.037em"
  title:
    fontFamily: "Manrope, 'Public Sans', sans-serif"
    fontSize: "17px"
    fontWeight: 735
    lineHeight: 1.2
    letterSpacing: "-0.024em"
  body:
    fontFamily: "'Public Sans', sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.5
  command:
    fontFamily: "'Public Sans', sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.53
    letterSpacing: "-0.009em"
  label:
    fontFamily: "'Public Sans', sans-serif"
    fontSize: "14px"
    fontWeight: 610
    lineHeight: 1.5
  action:
    fontFamily: "'Public Sans', sans-serif"
    fontSize: "14px"
    fontWeight: 640
    lineHeight: 1.15
    letterSpacing: "-0.01em"
  example:
    fontFamily: "'Public Sans', sans-serif"
    fontSize: "14px"
    fontWeight: 470
    lineHeight: 1.4
  utility:
    fontFamily: "'Public Sans', sans-serif"
    fontSize: "13px"
    fontWeight: 550
    lineHeight: 1.5
  reading:
    fontFamily: "'JetBrains Mono', monospace"
    fontSize: "12px"
    fontWeight: 500
    lineHeight: 1.5
rounded:
  icon: "7px"
  control: "8px"
  preview: "9px"
  toolbar: "12px"
  prompt: "13px"
  dot: "50%"
spacing:
  segment: "2px"
  inset: "5px"
  reading: "6px"
  control: "8px"
  field: "10px"
  row: "12px"
  gutter: "clamp(23px, 2.35vw, 40px)"
  section: "clamp(26px, 3.65vh, 53px)"
components:
  button-primary:
    backgroundColor: "{colors.action}"
    textColor: "{colors.on-action}"
    typography: "{typography.action}"
    rounded: "{rounded.control}"
    padding: "0 19px"
  button-primary-hover:
    backgroundColor: "{colors.hover}"
  button-primary-disabled:
    backgroundColor: "{colors.disabled-fill}"
    textColor: "{colors.disabled-ink}"
  button-stop:
    backgroundColor: "{colors.stop}"
    textColor: "{colors.paper}"
    typography: "{typography.action}"
    rounded: "{rounded.control}"
    padding: "0 19px"
  button-stop-hover:
    backgroundColor: "{colors.stop-hover}"
  button-secondary:
    textColor: "{colors.ink}"
    typography: "{typography.action}"
    rounded: "{rounded.control}"
    padding: "0 19px"
  button-secondary-hover:
    backgroundColor: "{colors.cloud}"
  button-text:
    textColor: "{colors.ink}"
    typography: "{typography.utility}"
    padding: "5px 0"
  button-icon:
    textColor: "{colors.ink}"
    rounded: "{rounded.icon}"
    width: "39px"
    height: "39px"
  robot-nav:
    textColor: "{colors.slate}"
    padding: "0 1px"
  robot-nav-selected:
    textColor: "{colors.ink}"
  toolbar:
    backgroundColor: "{colors.paper}"
    rounded: "{rounded.toolbar}"
    padding: "{spacing.inset}"
  camera-selected:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    rounded: "{rounded.control}"
    height: "39px"
    padding: "0 14px"
  prompt:
    backgroundColor: "{colors.field}"
    textColor: "{colors.ink}"
    typography: "{typography.command}"
    rounded: "{rounded.prompt}"
    padding: "14px 13px 12px 16px"
  teaching-field:
    backgroundColor: "{colors.field}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "10px 12px"
  example:
    textColor: "{colors.ink}"
    typography: "{typography.example}"
    padding: "10px 0"
  joint-selected:
    backgroundColor: "{colors.joint-wash}"
    textColor: "{colors.joint-ink}"
  measurement:
    typography: "{typography.reading}"
    textColor: "{colors.ink}"
  demo:
    textColor: "{colors.ink}"
    rounded: "{rounded.preview}"
    padding: "12px 15px"
  button-primary-dark:
    backgroundColor: "{colors.dark-action}"
    textColor: "{colors.dark-on-action}"
  button-primary-hover-dark:
    backgroundColor: "{colors.dark-hover}"
  button-primary-disabled-dark:
    backgroundColor: "{colors.dark-disabled-fill}"
    textColor: "{colors.dark-disabled-ink}"
  button-stop-dark:
    backgroundColor: "{colors.dark-stop}"
    textColor: "{colors.dark-paper}"
  button-stop-hover-dark:
    backgroundColor: "{colors.dark-stop-hover}"
  button-secondary-dark:
    textColor: "{colors.dark-ink}"
  button-secondary-hover-dark:
    backgroundColor: "{colors.dark-cloud}"
  button-text-dark:
    textColor: "{colors.dark-ink}"
  button-icon-dark:
    textColor: "{colors.dark-ink}"
  robot-nav-dark:
    textColor: "{colors.dark-slate}"
  robot-nav-selected-dark:
    textColor: "{colors.dark-ink}"
  toolbar-dark:
    backgroundColor: "{colors.dark-paper}"
  camera-selected-dark:
    backgroundColor: "{colors.dark-ink}"
    textColor: "{colors.dark-paper}"
  prompt-dark:
    backgroundColor: "{colors.dark-field}"
    textColor: "{colors.dark-ink}"
  teaching-field-dark:
    backgroundColor: "{colors.dark-field}"
    textColor: "{colors.dark-ink}"
  example-dark:
    textColor: "{colors.dark-ink}"
  joint-selected-dark:
    backgroundColor: "{colors.dark-joint-wash}"
    textColor: "{colors.dark-joint-ink}"
  measurement-dark:
    textColor: "{colors.dark-ink}"
  demo-dark:
    textColor: "{colors.dark-ink}"
---

# Design System: Robot

## Overview

**Creative North Star: "The maker kit assembly book"**

The live assembly is the illustration. Light catches the screw heads, the feet cast shadows onto a measured grid, and a white ring marks each destination. Keep the silhouette and the points of contact easy to see as the camera moves.

The adjacent page is for working. A builder can type a sentence, watch a joint turn and compare its target with its actual angle. Short headings, fine rules and steady columns of numbers keep that sequence easy to follow.

**Key Characteristics:**

- A blue-gray drafting surface and white workbench in light mode, a slate floor and near-black workbench in dark mode.
- Geometric headings, plain instructions and aligned instrument readings.
- A warm Run button and a neutral Stop button in the same place.
- A visual link between a selected joint and its moving part.

## Colors

### Primary

Run, Train locally, the active robot underline and the selected joint bar share one accent. In light mode, use vermilion with white lettering. In dark mode, use coral with dark lettering. Hover deepens the vermilion and lightens the coral. Use the matching focus tone for keyboard outlines.

### Secondary

Green dots accompany Ready and Complete. Confirmation text shifts from deep green to mint in dark mode. Errors shift from rust to salmon. A selected joint uses dark red lettering on peach in light mode and peach lettering on brown in dark mode. Its measured values keep the normal text color.

The 3D scene has a separate set of six target colors. The twin arms handle red, green and blue cubes and place them on yellow, purple and orange pads. Preserve those identities in the model camera and the annotated map.

### Neutral

Ink carries headings, body text and the selected camera fill. Paper carries the header, workbench and floating tools. In light mode the pair is charcoal and warm white. In dark mode it is pale gray and near-black. Fields have their own surface so the command remains distinct from the workbench. The path changes from dark slate on the light floor to pale blue on the dark floor.

**The Status Rule.** Pair every state dot with a word. Running and Paused share the same accent in either theme.

**The Camera Rule.** Keep the calibrated floor and grid in the model camera in both themes, even when the viewer grid is hidden. The bright sensor preview in dark mode shows the image the policy receives.

## Typography

Manrope gives the robot name and section headings a close, rounded silhouette. Public Sans carries commands and controls. JetBrains Mono keeps values legible as the simulation updates. All three faces load locally as variable fonts.

- **Display and headline** name the body and the open pane. The robot name scales more widely than the pane title.
- **Title** groups examples, vision and teaching controls. Keep these headings in sentence case.
- **Body and command** distinguish explanatory text from the larger editable instruction.
- **Label, action and utility** distinguish field names, action buttons and compact links such as Inspect joints.
- **Reading** aligns changing numbers. Keep the unit beside the value and use tabular figures.

**The Measurement Rule.** Right-align target and actual values in equal columns. Use one decimal place for degrees and millimeters, two for seconds and three for meters.

## Layout

The desktop header spans the full width (66px) and keeps the robot tabs beside the wordmark. Below it, the scene takes the remaining space alongside a separately scrolling rail (clamp(350px, 31vw, 470px)). The caption and lower controls share a gutter. The rail uses horizontal insets (clamp(22px, 2.15vw, 41px)) and larger vertical gaps between sections than between rows.

- On short desktops (height up to 825px), the header contracts to 62px and rows tighten. The rail loses more vertical padding at 742px. At widths up to 1000px the side rail is 341px wide.
- At 800px and below, robot selection takes the second header row. The scene stays above the scrolling controls at clamp(296px, 47svh, 610px). On short screens up to 610px tall, it scrolls with the page at clamp(265px, 48svh, 310px). The workbench centers at a maximum width of 600px.
- Camera labels collapse below 670px of **viewer width**. Below 455px, the lower toolbar controls shrink to 35 × 36px and the groups draw closer together. At a viewport width of 365px or less the page gutter narrows to 14px.
- In Biped Orbit, raise the optical center as the canvas narrows below 488px. The offset is 18% of the width shortfall, capped at 24px. At 320px the red marker and feet remain above the playback controls.

## Elevation & Depth

The floor fades toward the horizon. Grid lines darken the light floor and lighten the dark floor. A stronger line marks every fourth interval. Soft cast shadows show light direction, while small contact shadows ground the assembly. The dark floor uses a deeper cast shadow (48% opacity, up from 18.5%). Detailed ambient shadows can be switched off in the guide.

**The Overlay Rule.** Reserve the two soft shadows for controls and demonstration status floating over the scene. Dark mode adds a fine translucent edge to those overlays. Keep the workbench flat and separate its rows with fine rules.

## Shapes

Use a softly rounded shell around the prompt and toolbar groups, with tighter corners on the controls inside. Status dots are circular. Sensor previews are square with clipped corners. The model uses rings and fine white crosshairs to make a destination recognizable at oblique angles.

## Components

### Appearance

Set the theme before first paint and match the browser theme color to the workbench. Follow the system setting until the user chooses a theme. The header button shows a moon to switch to dark mode and a sun to switch to light mode. Give the icon the matching action label. Save the choice locally and sync it across tabs when storage is available.

### Robot selection and cameras

The four body names remain visible on narrow screens. Give the pressed name more weight and a bottom rule (3px). Camera selection uses an ink segment with paper-colored text and an outline icon. Keep accessible names when labels collapse. Camera changes take 510ms, or switch immediately with reduced motion. In the gripper close-up, fade the scene title while the active arm moves across its position. Keep the work surface clear of the lower camera controls.

### Command and playback

Keep Clear and Run inside the field with a shared focus border. Enter runs a nonempty instruction. Shift+Enter inserts a line break. While a command runs, Stop replaces Run. Editing the prompt reveals Redirect. Live demos and controller trials keep the field read-only. Stop uses charcoal in light mode and pale gray in dark mode. Show status beside the pane title, progress beneath the field and errors in place.

Primary and outlined actions share a minimum height (41px). Text actions sit beside the heading they affect. Buttons compress to 97.5% on press. Use the visible focus outline (3px with a 3px offset) on buttons, links and selects. Reduced motion disables CSS transitions and animations.

### Examples and teaching

Three suggested commands use a trailing arrow that moves 3px on hover. Browse all opens the searchable command list for the selected body. Suggest follow-ups when a question names a target or an arm holds a cube. Teaching fields use visible labels and a fine border. In the pose editor, place the joint angle next to the slider and the pose count beside Add pose.

### Vision and joint inspection

The annotated map opens the overhead view. Keep the raw model camera (96 × 96 RGB) separate from the map with its heading arrow and target outlines. Walkers show position and heading. Twin arms show both tool heights and contact count.

In the inspector, each full-width row pairs a joint name with two 65px numeric columns. A thin bar (2px) measures actual travel through the joint range. Hover or focus locates the part on the assembly. Select to pin the highlight, then select again to release it.

## Do's and Don'ts

### Do

- Do check the feet, targets and lower controls together at the narrowest supported width.
- Do keep a joint's values visible while its corresponding part is highlighted.
- Do preserve the distinction between a measured outcome and the requested target.
- Do switch the workbench, viewer and browser theme color together.

### Don't

- Don't use color alone to distinguish running from paused.
- Don't draw the map's heading arrow into the raw camera input.
- Don't tint the model camera or its targets when the theme changes.
- Don't wrap each measurement or example in a separate raised panel.
