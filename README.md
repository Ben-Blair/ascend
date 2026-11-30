# Ascend Labs (formerly MogScan)

One selfie in, a personalized grooming and skincare routine out, with **no score and no list of flaws**.
The person sees what's already working for them and the non-surgical steps that help their face most, plus an
optional AI preview of the routine and product picks. Analysis runs in the browser, on-device.

Final project (Startup/Product track) by Ben Blair and Cyril Sokolov.

**Live:** https://ascendlabs-app.vercel.app · **Demo video:** `video/ascendlabs_demo.mp4` (built by `video/build_video.py`)

The engine below still computes an attractiveness score, but only to choose and rank recommendations. The product
(`app/src/consult/`) never shows it. The original live, multi-person interface with visible scores is kept as a
research view at `?classic` (and `?study`).

```
USB cam → MediaPipe FaceLandmarker (≤6 faces, 478 landmarks, head pose)
        → IoU tracker + pose gate (apparent |yaw| < 14°) + EMA smoothing
        → Procrustes frontalization → 143 features: 58 geometry/3D-depth/symmetry (canthal tilt, FWHR,
          orbital vector…), 14 whole-face shape (averageness, dimorphism, PCs), 20 pixel features
          (skin, colouring, hair, leanness), 51 expression blendshapes
        → sign-constrained ridge model (every weight shown) ┐
        → MobileNetV3 CNN via onnxruntime-web (score+sex)   ┴→ fused score → PSL 1–8 → tier
                                                              + Harmony / Dimorphism / Angularity / Softmax pillars
```

## Repo layout
| Path | What |
|---|---|
| `app/` | Vite + React + TypeScript web app (the product) |
| `training/` | Python pipeline: landmark extraction, metrics, geometric + CNN models, ONNX export, evaluation |
| `study/` | User-study protocol, consent script, survey, analysis scripts |
| `writeup/` | LaTeX source for the written deliverable (`application.pdf`) |
| `slides/` | Demo-day slide deck (`slides.pdf`) |
| `video/` | Demo video script, shot list, ffmpeg assembly script |

## Run the app
```bash
cd app
npm install        # also copies the MediaPipe wasm into public/ (works offline)
npm run dev        # open http://localhost:5173 (add ?classic for the live-camera research view)
npm test           # TypeScript ↔ Python feature parity tests (geometry, shape, pixels)
npm run build      # static build in app/dist
npx vercel deploy --prod   # from app/: deploys the static app + the /api/plan and /api/preview functions
```
The product is a chat-style consultation: sign-in (Google or email), man/woman, age band (under-18s are turned
away), height, build, glasses, hairline, focus, then a selfie or uploaded photo. After the face routine, a "Beyond
your face" card (`app/src/consult/beyond.ts`) adds body, style and grooming steps that apply to that person: lifts
and proportions for shorter people, shoulder training and structured jackets by build, neck training when the neck
measures slim, frame shapes for glasses, OTC hairline care and clothing colours from the measured undertone.
Nothing is shown to everyone: every step needs an answer or a measurement from the photo behind it. An "Also spotted in your photo" card (`app/src/consult/detect.ts`) runs colour and texture checks
on the full-resolution photo: red or yellow eye whites (white-balanced first; Lumify for redness, sunglasses and a
doctor note for yellow), oily shine, dark spots, hair between the brows and under-eye bags. These are uncalibrated
heuristics with conservative thresholds (`THRESHOLDS`); each run logs its readings as `[Ascend] spotted:` in the
console for tuning. Harmful or unproven looksmax advice (bonesmashing, jaw gum, PEDs, melanotan, surgery,
prescription drugs) is excluded and filtered out of product picks.
It shows "What's working for you", an area-by-area walkthrough (weaker measurements only appear as the action that
improves them), and a personalized routine whose steps were each tested by simulating them on 300 held-out photos.
`?classic` opens the research view (live USB camera, multi-person, scores visible); `?study` adds its Record button.

### AI preview (Gemini image model)
After the routine, an opt-in **Show my preview** button sends a downscaled photo and the routine's step ids to
`app/api/preview.ts`, which asks Gemini's image model to apply only those cosmetic steps. The browser re-runs the
landmarker on the result and discards it if the face moved (98th-percentile landmark drift > 0.012 inter-pupil
distances; see `app/src/consult/preview.ts`), so the preview can't show a different face.

### Product picks (Gemini + Amazon)
`app/api/plan.ts` (a Vercel serverless function; also served by `npm run dev`) sends only the routine's step names
and a few measurements, plus the chosen gender and age band, never the photo or a score, to Gemini. Gemini uses
Grounding with Google Search to pick specific, currently sold products suited to that person (for men, products that
don't read as makeup; for 45+, formulas for mature skin) and writes an encouraging note per step. Each pick becomes
an Amazon search for the exact product name, with the Associates tag. Google's search-suggestion chips are shown
under grounded picks, as Google's terms require. If grounding fails it retries without search; without a key, or if
Gemini fails, curated gender- and age-aware picks are used.

### Sign-in (Firebase Authentication)
`app/src/consult/auth.ts` signs people in with Google, a phone number (SMS code) or an email magic link. Without the
`VITE_FIREBASE_*` variables, sign-in is skipped. Set-up: create a Firebase project, add a Web app, and under
Authentication > Sign-in method enable **Google**, **Phone** and **Email/Password** with **Email link** on. Under
Authentication > Settings > Authorized domains, add the Vercel domains. Phone sign-in is hidden unless
`VITE_FIREBASE_PHONE=true`: real SMS needs the paid Blaze plan, and on the free Spark plan it only works with test
numbers added under the Phone provider.

| Env var (Vercel project settings, or `app/.env.local`) | Purpose |
|---|---|
| `GEMINI_API_KEY` | Google AI Studio key. Optional; without it the curated picks are shown. |
| `GEMINI_MODEL` | Optional, default `gemini-3.5-flash-lite` (product picks). |
| `GEMINI_IMAGE_MODEL` | Optional, default `gemini-3.1-flash-image` (AI preview). |
| `AMAZON_ASSOC_TAG` | Amazon Associates tracking ID, e.g. `yourname-20`. Optional; links are untagged without it. |
| `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID` | From the Firebase web-app config. Public by design (sent to the browser). Optional; without them sign-in is skipped. |

Set `VITE_FEEDBACK_URL` (for example in `app/.env.local`) to show a Feedback button that links to your Google Form.

## Reproduce the models
```bash
cd training
python3 -m venv .venv && .venv/bin/pip install torch torchvision mediapipe scikit-learn onnx onnxruntime onnxscript gdown pandas matplotlib scipy pytest
mkdir -p data && cd data && ../.venv/bin/gdown 1w0TorBfTIqbquQVd6k3h_77ypnrvfGwf && unzip SCUT-FBP5500_v2.1.zip && cd ..
.venv/bin/python extract_landmarks.py   # MediaPipe on 5,500 faces (landmarks + blendshapes)
.venv/bin/python build_features.py      # frontal template, shape model, all 143 features
.venv/bin/python train_geometric.py     # ridge models (free + sign-constrained) + per-group ablations
.venv/bin/python train_cnn.py           # MobileNetV3 fine-tune (~35 min on Apple-silicon MPS)
.venv/bin/python fuse_calibrate.py      # fusion weights, PSL calibration, headline results
.venv/bin/python export_onnx.py         # app/public/models/mognet.onnx
.venv/bin/python eval_bias.py           # subgroup accuracy and bias
.venv/bin/python simulate_glowup.py      # simulate glow-up actions on test photos → app/public/models/glowup.json
.venv/bin/python make_figures.py        # figures + LaTeX number macros for the write-up
.venv/bin/python make_parity_fixture.py # fixtures for the TS parity test
```
All reported numbers come from `training/out/results*.json`. The write-up pulls them in automatically from
`writeup/generated/`.

Dataset: [SCUT-FBP5500](https://github.com/HCIILAB/SCUT-FBP5500-Database-Release) (Liang et al., ICPR 2018).
It is licensed for non-commercial research. Its images are not redistributed here.

## Build the documents
```bash
cd writeup && latexmk -pdf application.tex
cd slides && latexmk -pdf slides.tex
```
