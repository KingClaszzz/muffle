---
name: Muffle
description: A BNB Chain testnet wallet drawn as an arcade cabinet in attract mode, near-black ground, bright sprites, one 8px square module.
colors:
  ground: "#07060f"
  panel: "#0e0c1c"
  mark: "#1c1930"
  line: "#2a2645"
  rail: "#3b3566"
  edge: "#655e9e"
  text: "#f4f1ff"
  muted: "#b4aed6"
  pink: "#ff3ea5"
  cyan: "#2de2e6"
  yellow: "#ffe14d"
  green: "#8cff5a"
  danger: "#ff7a59"
  on-bright: "#07060f"
typography:
  display:
    fontFamily: "Jersey 10, Barlow, sans-serif"
    fontSize: "clamp(3.5rem, 7vw, 6.5rem)"
    fontWeight: 400
    lineHeight: 0.95
    letterSpacing: "-0.01em"
  headline:
    fontFamily: "Jersey 10, Barlow, sans-serif"
    fontSize: "clamp(2.5rem, 4.4vw, 3.75rem)"
    fontWeight: 400
    lineHeight: 0.95
  title:
    fontFamily: "Jersey 10, Barlow, sans-serif"
    fontSize: "2rem"
    fontWeight: 400
    lineHeight: 0.95
  wordmark:
    fontFamily: "Jersey 10, Barlow, sans-serif"
    fontSize: "2.25rem"
    fontWeight: 400
    lineHeight: 1
  sprite-label:
    fontFamily: "Jersey 10, Barlow, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 400
    lineHeight: 1.1
  verdict:
    fontFamily: "Jersey 10, Barlow, sans-serif"
    fontSize: "1.375rem"
    fontWeight: 400
    lineHeight: 1.1
  tag:
    fontFamily: "Jersey 10, Barlow, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 400
    lineHeight: 1
  body:
    fontFamily: "Barlow, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 400
    lineHeight: 1.5
  body-small:
    fontFamily: "Barlow, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: 1.5
  control:
    fontFamily: "Barlow, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 700
    lineHeight: 1
  control-small:
    fontFamily: "Barlow, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 700
    lineHeight: 1
  mono:
    fontFamily: "JetBrains Mono, ui-monospace, monospace"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
  figure:
    fontFamily: "JetBrains Mono, ui-monospace, monospace"
    fontSize: "1.25rem"
    fontWeight: 500
    lineHeight: 1.1
    fontFeature: "tnum"
  figure-large:
    fontFamily: "JetBrains Mono, ui-monospace, monospace"
    fontSize: "1.75rem"
    fontWeight: 500
    lineHeight: 1
    fontFeature: "tnum"
rounded:
  none: "0px"
spacing:
  m: "8px"
  m1-5: "12px"
  m2: "16px"
  m3: "24px"
  m4: "32px"
  m5: "40px"
  m6: "48px"
  m10: "80px"
  m16: "128px"
  control: "48px"
  wrap: "1200px"
components:
  button-primary:
    backgroundColor: "{colors.pink}"
    textColor: "{colors.on-bright}"
    typography: "{typography.control}"
    rounded: "{rounded.none}"
    padding: "0 24px"
    height: "{spacing.control}"
  button-primary-hover:
    backgroundColor: "{colors.text}"
    textColor: "{colors.on-bright}"
  button:
    backgroundColor: "transparent"
    textColor: "{colors.text}"
    typography: "{typography.control}"
    rounded: "{rounded.none}"
    padding: "0 24px"
    height: "{spacing.control}"
  button-hover:
    backgroundColor: "{colors.text}"
    textColor: "{colors.on-bright}"
  button-quiet:
    backgroundColor: "transparent"
    textColor: "{colors.text}"
    typography: "{typography.control}"
    rounded: "{rounded.none}"
    padding: "0 24px"
    height: "{spacing.control}"
  button-small:
    typography: "{typography.control-small}"
    padding: "0 12px"
    height: "{spacing.m4}"
  input:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.text}"
    typography: "{typography.body}"
    rounded: "{rounded.none}"
    padding: "0 16px"
    height: "{spacing.control}"
    width: "100%"
  tab:
    backgroundColor: "transparent"
    textColor: "{colors.text}"
    typography: "{typography.control}"
    rounded: "{rounded.none}"
    padding: "0 16px"
    height: "{spacing.m5}"
  tab-selected:
    backgroundColor: "{colors.cyan}"
    textColor: "{colors.on-bright}"
  chip:
    backgroundColor: "{colors.yellow}"
    textColor: "{colors.on-bright}"
    typography: "{typography.tag}"
    rounded: "{rounded.none}"
    padding: "0 8px"
    height: "{spacing.m3}"
  panel:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.text}"
    rounded: "{rounded.none}"
    padding: "{spacing.m3}"
  consent:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.text}"
    typography: "{typography.body-small}"
    rounded: "{rounded.none}"
    padding: "{spacing.m2}"
  code-block:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.text}"
    typography: "{typography.mono}"
    rounded: "{rounded.none}"
    padding: "{spacing.m3}"
---

# Design System: Muffle

## Overview

**Creative North Star: "The Attract-Mode Cabinet"**

Muffle looks like an arcade machine left running in attract mode, except that the demo reel is real traffic. A near-black ground holds a few bright sprites. Every request is a square that flies down a pixel lane, lights each gate it passes and comes back as a reply. The landing and the wallet are the same cabinet: the landing replays a recorded run, the wallet plays the visitor's own requests in the same lane.

The system is built from hard materials: one 8px square module, 2px borders, square corners, a pixel display face, and colour used as a signal rather than as decoration. Reading text stays in a plain grotesk and every standalone figure sits in a monospace with tabular numerals, so the arcade look never costs legibility. Depth is flat and tonal: a ground, a slightly lighter panel, and rules.

Rejected on purpose: the dark wallet hero with a phone screenshot over three feature cards, glow halos, gradients, rounded cards and glass. Where the build moved away from the direction contract, the build is the record: scanlines live only inside the lane canvas, not across the page, and score numbers moved from the pixel face to the monospace after review.

**Key Characteristics:**
- A violet-tinted near-black ground with four bright sprite colours, each tied to one kind of traffic.
- One 8px module: 48px controls, square corners, 2px borders, a 2px press.
- Jersey 10 for titles and sprite labels, Barlow for reading, JetBrains Mono for figures, addresses, hosts and commands.
- Flat: no shadows, no glow, no gradients. Panels separate by tone and border.
- A canvas lane drawn at a third of CSS resolution and scaled up with hard pixels.

## Colors

A violet-tinted near-black cabinet with four arcade brights that each mean something specific, and one warm orange for faults.

### Primary

- **Insert-Coin Pink** (#ff3ea5): the primary action fill (Open the wallet, Send, Save on this device, Unlock, Bridge), text selection, broadcast traffic in the lane and legends, the current send step, and the favicon mark.

### Secondary

- **Read Cyan** (#2de2e6): links, the text caret, the focused input border, the selected tab fill, and BSC testnet reads.

### Tertiary

- **Attention Yellow** (#ffe14d): the keyboard focus ring, the consent box border, the Testnet chip, the visitor's revealed address, opBNB testnet reads, direct routes, and the waiting status.
- **Exit Green** (#8cff5a): whatever went through or held. The Nym exit address, Mixnet route labels, Blocked verdicts, finished step squares, the confirmed result border, the ready status, and price traffic.
- **Fault Orange** (#ff7a59, token `danger`): errors, invalid fields, failed steps, Missed and Leaked verdicts, reverted transactions, and replies that come back failed in the lane.

### Neutral

- **Cabinet Black** (#07060f, token `ground`): the page, input fills, the consent box, the lane background, the browser theme colour. The same value is the ink on every bright fill (token `on-bright`).
- **Bezel** (#0e0c1c, token `panel`): wallet panels and the code block.
- **Floor Marker** (#1c1930, token `mark`): only the scrolling floor markers inside the lane canvas.
- **Dotted Rule** (#2a2645, token `line`): panel borders, dotted row rules, the app bar and footer rules, the side lane border.
- **Rail Violet** (#3b3566, token `rail`): table head rules, the code block border, lane rails and unlit gates, the scrollbar thumb, and the unlit placeholder address behind Reveal.
- **Control Edge** (#655e9e, token `edge`): the 2px border of inputs, selects, quiet buttons and tabs. It holds 3.35:1 on the panel and 3.5:1 on the ground, so a field's boundary stays visible where Rail Violet would not.
- **Phosphor White** (#f4f1ff, token `text`): body text, default button borders, the hover fill of every button, echo traffic, the lane destination label.
- **Dim Lilac** (#b4aed6, token `muted`): field labels, table heads, captions, secondary lines, pending and finished step text, the select arrow.

### Named Rules

**The Shared Palette Rule.** The lane canvas reads its colours from the CSS custom properties at runtime (`FLOW_TOKEN` in `src/web/lane.ts`), so a sprite and its legend square are always the same token: cyan for BSC reads, yellow for opBNB reads, pink for broadcasts, green for price, text for echo. A colour changes in `styles.css` or nowhere.

**The Brights Are Sprites Rule.** Pink, cyan, yellow and green fill only small things: a primary button, the selected tab, the Testnet chip, an 8px legend square, a step marker, text selection. Panels, sections and the ground never take a bright fill.

**The Green Means It Held Rule.** Green marks the safe outcome (through the mixnet, blocked, confirmed, ready), orange marks the fault, and yellow marks what is direct or still waiting.

## Typography

**Display Font:** Jersey 10 (fallback Barlow, sans-serif), self-hosted woff2, one weight (400). A condensed pixel face whose B, 5 and 8 stay distinct, so "BNB" reads correctly in the headline. It replaced Pixelify Sans, whose B read as G and whose ffl ligature turned "Muffle" into "Muffe".

**Body Font:** Barlow 400 and 700 (fallback system-ui, sans-serif), self-hosted woff2. A plain grotesk for everything a person reads at length. Weight 700 appears only on button and tab labels.

**Mono Font:** JetBrains Mono (variable, fallback ui-monospace, monospace), self-hosted woff2. Addresses, hashes, hosts, commands and standalone figures.

### Hierarchy

- **Display** (Jersey 10 400, clamp(3.5rem, 7vw, 6.5rem), line-height 0.95, tracking -0.01em): the landing headline and the closing line.
- **Headline** (Jersey 10 400, clamp(2.5rem, 4.4vw, 3.75rem), line-height 0.95): landing section heads.
- **Title** (Jersey 10 400, 2rem, line-height 0.95): wallet panel headings.
- **Wordmark** (Jersey 10 400, 2.25rem, line-height 1): "Muffle" in the top bar and app bar.
- **Sprite label** (Jersey 10 400, 1.5rem, line-height 1.1): route names (Mixnet, Direct), send step names, h3 inside panels.
- **Verdict** (Jersey 10 400, 1.375rem, line-height 1.1): Blocked, Not covered, Missed, Leaked, and the tunnel status headline.
- **Tag** (Jersey 10 400, 1.125rem, line-height 1): the Testnet chip and the lane labels.
- **Body** (Barlow 400, 1.125rem, line-height 1.5): reading text, held to 30rem to 44rem measures. The hero sub-line steps up to 1.25rem.
- **Body small** (Barlow 400, 0.9375rem): field labels, table heads (line-height 1.3), captions, the consent text, error lines.
- **Control** (Barlow 700, 1rem, line-height 1) and **Control small** (Barlow 700, 0.9375rem): button and tab labels.
- **Mono** (JetBrains Mono 400, 0.875rem): inline addresses, hosts, hashes and commands. The code block runs it at line-height 1.7.
- **Figure** (JetBrains Mono 500, 1.25rem, line-height 1.1, tabular numerals): score line values and the unlit placeholder address. **Figure large** (1.75rem, line-height 1) is for balances. The high-score times (1.5rem) and the exit address in What servers see (1.375rem) sit between the two.

### Named Rules

**The Run Small Rule.** Jersey 10 sits small on its body, so every display size is set about a third larger than a regular face would need, and headings close up to line-height 0.95. It has one weight: never ask it for bold.

**The Figures in Mono Rule.** A figure that stands as a value (a balance, an IP address, a score, a timing) is set in JetBrains Mono 500 with tabular numerals. A figure inside a sentence or a log row keeps the body face and takes the `.num` class for tabular numerals. Figures never go in the display face.

**The Sentence Case Rule.** Labels are sentence case, in Barlow at body-small size and Dim Lilac. Nothing is uppercased or letter-spaced.

## Layout

The module is 8px (`--m`). Gaps and padding are written as `calc(var(--m) * n)` with n at 1, 1.5, 2, 3, 4, 5, 6, 10 or 16. The only smaller values are 2px and 4px, used for borders and for the gap between a label and its value (score cells, the tunnel status, What servers see, stacked table rows).

- **Landing container:** `.wrap`, max 1200px, 24px side padding. The hero is a full-bleed canvas between 640px and 900px tall (100svh between those), with the copy block top-left at max 36rem and the legend and caption bottom-right at max 26rem. Sections sit 128px apart (80px under 760px). Section heads run to max 44rem with 48px below. Two-column sections split 5fr to 7fr with a 48px gap.
- **Wallet container:** an app bar with a 2px Dotted Rule underline, then a grid of max 1440px split 7fr to 5fr with 24px gaps and padding. Account and actions sit left; the live lane, What servers see, Requests and Try to leak sit right.
- **Density:** the landing is generous and sectioned; the wallet is dense, with panels stacked 24px apart.
- **Breakpoints:** 960px puts the wallet in one column with 16px padding. 760px stacks the landing hero (copy, then a 300px to 440px lane, then the caption), stacks the boards into labelled grids, and moves the lane's vanishing point from 72% across to the centre. 560px puts form rows, balances and What servers see in one column, drops panel padding to 16px, makes tabs equal-width, and hides the gate labels.

### Named Rules

**The Module Rule.** Every size is a multiple of 8px: controls 48px, small buttons 32px, tabs 40px, the chip 24px, legend squares 8px, step squares 12px. A value off the module is a border or a label gap, nothing else.

## Elevation & Depth

Flat, with tonal layering. The ground (#07060f) carries the page; wallet panels and the code block step up to Bezel (#0e0c1c) and close with a 2px border. The only overlay is the Reveal consent box, which rises on z-index with a 2px yellow border on a ground fill and no shadow. Scanlines exist only inside the lane canvas, where every other pixel row is darkened at rgba(0, 0, 0, 0.22).

**Shadow Vocabulary:** none. `box-shadow` is not used anywhere in the build.

### Named Rules

**The Flat Cabinet Rule.** Nothing floats: no soft shadows, no glow halos, no gradients, no blur. A pressed control moves down 2px; a layered element gets a border, not a shadow. One exception: a card under the pointer shows a solid Rail Violet side, cut in 2px steps, like a key cap.

## Shapes

Square corners everywhere, with `border-radius: 0` set explicitly on buttons, inputs and tabs. Borders are 2px: solid on the edges of controls, panels and the consent and result boxes, and 2px dotted for the rules between table rows, list items and form sections. Markers are squares: 8px legend squares, 12px step squares (hollow while pending, filled when done or current), and the lane's sprites (filled on the way out, hollow on the way back). The select arrow and the favicon are drawn on a pixel grid with `shape-rendering: crispEdges`, and the lane canvas scales with `image-rendering: pixelated` and draws one-pixel Bresenham lines.

### Named Rules

**The Square Rule.** If it marks something, it is a square on the module. If it has a corner, the corner is 90 degrees.

## Components

### Buttons

Hard-edged arcade buttons that press down.

- **Shape:** 48px tall, 0 24px padding, square corners, 2px border, Barlow 700 1rem, 8px gap between content.
- **Primary** (`.btn-primary`): pink fill and border, Cabinet Black text. Used for the one action a view exists for: Open the wallet, Send, Save on this device, Unlock, Bridge, Show my address.
- **Default** (`.btn`): transparent with a 2px Phosphor White border and white text. See the routes, Mint, Run the test, Reveal.
- **Quiet** (`.btn-quiet`): the same with a Control Edge border, for secondary actions: Cancel, Copy, Refresh, Lock, New exit, Clear.
- **Small** (`.btn-small`): 32px tall, 0 12px padding, 0.9375rem. Used in bars, panel heads and next to a value.
- **Hover** (fine pointers only): fill and border turn Phosphor White, text turns Cabinet Black, over 150ms.
- **Active:** `translateY(2px)` over 100ms on the ease-out curve, cubic-bezier(0.23, 1, 0.32, 1).
- **Focus:** the global 2px yellow outline at 2px offset.
- **Disabled:** opacity 0.4, `cursor: not-allowed`, no press, no hover.

### Links

Cyan with a 2px underline at 4px offset; white on hover for fine pointers. Hashes and contract addresses in links are set in mono.

### Inputs and selects

- **Shape:** 48px tall, full width, 0 16px padding, ground fill, 2px Control Edge border, square.
- **Field:** a body-small Dim Lilac label above the control with an 8px gap. Key and address inputs are mono; amount inputs use `.num`.
- **Focus:** the border turns cyan over 150ms and the yellow focus ring applies.
- **Invalid** (`aria-invalid="true"`): orange border, with an orange body-small error line under the field.
- **Select:** native arrow removed for a 10 by 6 pixel arrow in Dim Lilac, 16px from the right edge, with 40px right padding.

### Tabs

- **Shape:** 40px tall, 0 16px padding, 2px Control Edge border, Barlow 700 1rem, 8px apart.
- **Selected:** cyan fill and border, Cabinet Black text.
- **Hover** (fine pointers, unselected only): the border turns white.
- **Keyboard:** arrow keys move between tabs. Under 560px tabs become equal-width columns with no side padding.

### Testnet chip

24px tall, 0 8px padding, yellow fill, Cabinet Black text, Jersey 10 at 1.125rem. Sits beside the wordmark in the app bar.

### Panels

Wallet sections: Bezel fill, 2px Dotted Rule border, 24px padding (16px under 560px), 16px internal gap. The h2 uses the title size and h3 the sprite-label size. A panel head puts the title left and a small quiet button right. A 2px dotted Dotted Rule line (`.rule`) divides sections inside a panel.

### Boards

The landing tables and the wallet logs.

- **Head:** body small, Dim Lilac, left aligned, with a 2px solid Rail Violet underline.
- **Rows:** 16px vertical padding on the landing, 8px in the wallet logs, with a 2px dotted Dotted Rule line between rows.
- **Verdict cells:** Jersey 10 at 1.375rem. Blocked is green, Not covered and Unclear are Dim Lilac, Missed and Leaked are orange.
- **Route cells:** Jersey 10 at 1.5rem. Mixnet is green, Direct is yellow.
- **High-score times:** mono figures at 1.5rem. Through Nym is green, Direct is yellow, Added stays Phosphor White.
- **Narrow screens:** under 760px on the landing and 560px in the wallet log, rows become grids and each cell carries its own label from `data-label`.

### Score line

The landing top bar. Each cell is a body-small Dim Lilac label over a mono figure 2px below. The exit address is green; the revealed visitor address is yellow.

### Legend

An inline list of 8px squares in `currentColor`, each followed by Dim Lilac text, with 4px by 16px gaps. Its colours match the lane through the Shared Palette Rule.

### Code block and result box

- **Code block:** Bezel fill, 2px Rail Violet border, 24px padding, mono 0.875rem at line-height 1.7, the prompt in Dim Lilac. It scrolls sideways rather than wrapping.
- **Result box:** 2px green border (orange on failure), 16px padding, 8px gap. It states the block and the total time, with the explorer link in mono.

### Send steps (signature)

A build booklet: finished steps step back, the current one blinks.

- **Anatomy:** an ordered list with 12px between rows. Each row has a 16px marker column, the step name in Jersey 10 at 1.5rem over a body-small Dim Lilac detail line, and the step time right-aligned in tabular figures.
- **Marker:** a 12px square with a 2px border in `currentColor`.
- **Pending:** Dim Lilac text, hollow square.
- **Done:** Dim Lilac text, green filled square, its time shown.
- **Current:** pink text, pink filled square blinking once a second (`steps(2, jump-none)`).
- **Failed:** orange text and square.
- **Motion:** colour changes take 200ms. With reduced motion there is no blink and no transition.

### Reveal (signature)

The visitor's own address stays unlit until they ask, because showing it costs one direct request.

- **Unlit:** "???.???.???.???" in Rail Violet at figure size, hidden from assistive tech, beside a small default Reveal button.
- **Consent box:** ground fill, 2px yellow border, 16px padding, max 22rem, body small. It names the one service that will see the address, then offers a small primary Show my address and a small quiet Cancel. Focus moves to the primary button and Escape closes it. On the landing it drops 8px below the score line, aligned right.
- **Shown:** the address becomes a yellow figure.

### Lane (signature)

The cabinet's screen: requests fly down a 3D lane through five gates.

- **Rendering:** a canvas drawn at one third of CSS resolution (3 CSS pixels per lane pixel) and scaled with `image-rendering: pixelated`. Lines are one-pixel Bresenham lines.
- **Scene:** a ground fill, rails and unlit gates in Rail Violet, floor markers in Floor Marker scrolling toward the viewer, and a small rail block at the horizon for the destination.
- **Gates:** entry gateway, mix layers 1 to 3, exit gateway. The two gateways draw 2 pixels wide, the mix layers 1 pixel. Each gate lights for 150ms in the colour of the sprite that crossed it.
- **Sprites:** filled squares on the way out, hollow squares on the way back, orange when the reply failed, 2 to 7 lane pixels by depth.
- **Labels:** an HTML overlay in the tag style on a ground patch, Dim Lilac. The exit label is green and the destination is white. Gate labels hide in the wallet's side lane and under 560px.
- **Placements:** on the landing the lane is full-bleed, with the vanishing point 72% across and the horizon at 42% (centre and 30% under 760px), replaying recorded requests every 640ms at their real duration. In the wallet it is a 304px (38 modules) lane with a 2px Dotted Rule border and a centred vanishing point, showing live requests.
- **Reduced motion:** the floor stops, sprites park at the exit gate, and the canvas only redraws while sprites exist. It also stops drawing when it is off screen or the tab is hidden.

## Motion

Motion explains where something came from or confirms that something changed. Every curve is the ease-out token, cubic-bezier(0.23, 1, 0.32, 1). Only `transform`, `translate`, `opacity` and `clip-path` move.

- **Headline:** on load each word of the hero headline stands up from the floor, hinged on its baseline (rotateX from -80°, 560ms each, 70ms apart), then the sentence and the actions rise in. Once per visit.
- **Parallax:** while the hero scrolls away, the lane drifts down 22svh and tips back 14°, so it moves slower than the text over it and recedes like a cabinet screen. Scroll-driven, so it costs no script.
- **Rows and panels:** flow table rows rise 16px as each reaches the screen; landing proof panels rise 24px (`rise`). The two records beside the code come in 24px from the right instead (`slide`). Panels never turn. Driven by the scroll position, so the stagger comes from the layout, not from timers.
- **Split-flap verdicts:** in the leak, "who sees your IP" and score tables, each verdict or figure flips down into place (rotateX from -90°) as its row scrolls up, one column after the next, like a departures board. Scroll-driven.
- **Print:** the net.ts excerpt is revealed top to bottom in twenty hard steps, like a terminal printing. The timeline is named on the `<pre>`, because the `<pre>` scrolls sideways.
- **Magnetic actions:** the landing's two calls to action follow a fine pointer by at most 3px across and 2px down, through `translate`, so the 2px press still works. Only those buttons; wallet controls never move.
- **Card lift:** a proof panel or the RPC code block under a fine pointer moves at most 3px sideways and 6px up, and shows its side: always some of the bottom, and the left or right one, whichever is away from the pointer. It never turns. A report part only lifts 4px, and the rail over it fills with cyan in twelve hard steps.
- **Moving ground:** behind five landing sections (report, exits, box, rpc, close) a worn grid of 40px cells carries packets, one cell every 90ms. A packet keeps to its row until one of three mix columns, then leaves on another row. Most are cover traffic in Rail Violet; about a third carry a flow colour. Cells under content are never drawn, so packets pass behind it. The cell under the pointer lights cyan. It runs only while the section is on screen.
- **Row cursor:** the row under the pointer gets an 8px cyan square in the gutter, like the cursor of an arcade menu, and its dotted rule brightens to Rail Violet. No text moves. It runs in 120ms.
- **Wallet pointer feedback:** a panel's border brightens to Rail Violet and log rows take the row cursor. The live lane leans toward the pointer while it is over the lane. Panels and forms never tilt.
- **Wallet entrance:** panels come in 12px from below, 60ms apart, when the wallet opens. A balance that changed ticks down 4px in green and settles to white. A new request row slides in 6px from above.
- **Reduced motion:** entrances become plain fades; parallax, print, rows, flaps, slide, card lift and magnetic movement are off, and the ground is a still grid.

Rejected on purpose: animated gradients, liquid page transitions, morphing blobs and floating objects. They break the Flat Cabinet Rule.

## Do's and Don'ts

### Do:

- **Do** set every control on the 8px module: 48px default, 32px small, 40px tabs, 24px chip, with 2px borders and 0 radius.
- **Do** read lane colours from the CSS custom properties through `FLOW_TOKEN`, so the canvas, the legends and the page share one palette.
- **Do** set standalone figures (balances, IP addresses, scores, timings) in JetBrains Mono 500 with tabular numerals, and give figures inside a sentence or log row the `.num` class.
- **Do** size Jersey 10 about a third larger than a regular face would need and keep headings at line-height 0.95.
- **Do** ghost send steps by colour: pending Dim Lilac with a hollow square, done Dim Lilac with a green square, current pink and blinking.
- **Do** separate rows with a 2px dotted `--line` rule and underline table heads with a 2px solid `--rail` rule.
- **Do** border inputs, selects, quiet buttons and tabs with `--edge`. `--rail` is for rules, rails and unlit things.
- **Do** keep hover fills behind `(hover: hover) and (pointer: fine)`, and turn off the blink, the transitions and lane travel under `prefers-reduced-motion: reduce`.

### Don't:

- **Don't** put figures in the display face. Jersey 10 is for titles, the wordmark, sprite labels, verdicts and tags.
- **Don't** round corners or add `box-shadow`, glow halos, gradients or blur. The press is a 2px translate.
- **Don't** ghost steps with opacity. Opacity 0.4 belongs to disabled controls only.
- **Don't** fill a panel, section or the ground with pink, cyan, yellow or green. Brights fill only controls, the chip and markers.
- **Don't** uppercase or letter-space labels.
- **Don't** set prose in mono. Mono carries addresses, hashes, hosts, commands and figures.
- **Don't** hard-code a hex colour in the canvas. The only literal there is the scanline darkening, rgba(0, 0, 0, 0.22).
