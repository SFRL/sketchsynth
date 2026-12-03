# SketchSynth

SketchSynth is a browser-based interface that lets you control a sound synthesiser by drawing. As you sketch, it analyses your drawing in real time and streams control data over OSC to a synth in your DAW.

It is the prototype from my PhD research at the [Centre for Digital Music](https://www.c4dm.eecs.qmul.ac.uk/), Queen Mary University of London: *Sketching Sounds: Using sound-shape associations to build a sketch-based sound synthesiser*. People often describe sounds through cross-modal associations such as colour, movement and shape. The research studies how people express sound ideas as free-form sketches, using online and in-person studies such as the gamified *Seeing Sounds, Hearing Shapes*. The resulting sound-sketch datasets train the machine learning models that drive this interface. The aim is a way to find and shape sounds that does not need synthesis expertise.

**Further reading**
- [Research overview and publications](https://sebastianlobbers.com/research), including:
  - *SketchSynth: cross-modal control of sound synthesis* (EvoMUSART 2023)
  - *SketchSynth: a browser-based sketching interface for sound control* (NIME 2023, demo)
  - *How to sketch timbre: investigating sound-shape associations in free-form graphical representations of sound* (Journal of New Music Research, under review)
  - *Seeing Sounds, Hearing Shapes: a gamified study to evaluate sound-sketches* (ICMC 2022)
  - *Sketching Sounds: an exploratory study on sound-shape associations* (ICMC 2021)
- [Live demo: sketchsynth.com](http://sketchsynth.com)
- [Video demonstration](https://youtu.be/arSFt3iBAUM)
- [Study analysis and model training code](https://github.com/SFRL/PhD_Research_Sketching_Sounds)

## How it works

The app is a React + TypeScript app (Create React App) with a [p5.js](https://p5js.org/) drawing canvas, [TensorFlow.js](https://www.tensorflow.org/js) models, and [osc-js](https://github.com/adzialocha/osc-js) for messaging.

1. **Welcome screen** (`src/App.tsx`): loads the models and asks for the local network IP of the machine running your OSC receiver. The IP is remembered in a cookie.
2. **Drawing** (`src/P5Sketch.tsx`, `src/scripts/sketchClasses.ts`): records strokes as x/y/time points on a 30 fps canvas. Strokes slowly fade and are then removed, so the sketch works like a moving window. What you drew a few seconds ago stops influencing the sound.
3. **Analysis** (`src/scripts/analyseSketch.ts`, `src/scripts/tensorflowModel.ts`): about every 100 ms the sketch is rendered to a 28x28 binary image and fed to two small CNNs in `public/`:
   - the **sound-sketch classifier** looks at the whole sketch and predicts two timbre dimensions from the studies: **noisy / calm** and **thin / thick**.
   - the **sketch-feature classifier** looks at the last 15 points of the current stroke and predicts **Line, Curve, Acute or Obtuse**.

   Geometric features are computed directly: drawing speed, centre x/y, width/height, number of strokes and total length.
4. **Output** (`src/ControlPanel.tsx`): each feature is sent as an OSC message: `/noisy`, `/thin`, `/feature`, `/speed`, `/centerX`, `/centerY`, `/width`, `/height`, `/strokes` and `/length`. The panel also shows what each CNN sees and the current values.
5. **OSC bridge** (`oscBridge.js`): browsers can't send UDP, so a small Node script receives the messages over WebSocket (port 8080) and forwards them as UDP OSC to `localhost:22345`, where your synth listens.

## Install and run

Requires [Node.js](https://nodejs.org/). `.npmrc` sets `legacy-peer-deps`, which the older dependencies need.

```sh
npm install
npm start            # dev server on http://localhost:3000
```

To make sound, run the OSC bridge on the machine with your DAW:

```sh
node oscBridge.js    # prints the IP to enter on the SketchSynth welcome screen
```

Then receive UDP OSC on port 22345 in your synth. For Ableton Live there is a ready-made [Max for Live receiver patch](https://drive.google.com/file/d/1Emau3V3s_01kmxYld6IX5TofY7Ff4XhJ/view?usp=share_link). The bridge looks up the IP of the `en0` network interface, which is the usual interface name on macOS. On other systems you may need to edit that line.

Notes:
- **Use HTTP, not HTTPS.** Browsers block an unencrypted WebSocket to a local IP from an HTTPS page, so use `http://sketchsynth.com` or the local dev server. Safari has worked well.
- `npm run build` creates a production build, and `npm run deploy` publishes it to GitHub Pages.

## Dataset tooling (`tools/`)

The sketch-feature classifier currently only knows four broad classes. `tools/` holds the work towards a richer **feature dataset** with six classes: acute, right and obtuse angles, narrow and wide curves, and straight lines. It contains:

- **`segment_shapes.py`:** cuts [Quick, Draw!](https://quickdraw.withgoogle.com/data) shapes into labelled features. Polygon corners (triangles, squares, hexagons, octagons, zigzags) become angles, labelled by their measured angle. Circle quadrants and halves, and squiggle lobes, become curves, labelled by how far they turn. Straight Quick, Draw! lines become lines. Only single-stroke drawings are used, and each source shape has its own quality checks. It also writes a preview image and statistics.
- **Sketch viewer** (`tools/web/viewer.html`): drop a dataset into the browser and browse every sketch in it. It reads Quick, Draw! ndjson, numeric `.npz`/`.npy` image sets, and the feature datasets.
- **Drawing tool** (`tools/web/draw.html`): draw features by hand and save them under a category, to add to the dataset.
- **`convert_npz.py`:** turns older stroke-3 `.npz` datasets into ndjson for the viewer.

See [tools/README.md](tools/README.md) for setup, usage, the heuristics in detail, and the data format.
