# Ascend Labs user study: protocol

**Goal.** Collect real evidence for the Startup-track rubric item "evidence of real-world problem-solving".
Measure four things: usability (SUS), whether the recommendations feel tailored and encouraging, wellbeing
impact, and willingness to pay (including shopping intent).

**Who:** 8–15 adults (18+), recruited from friends, classmates, and dorm/club members.
Run one participant at a time.

**Time per session:** about 10 minutes per participant.

**Equipment:**
- The participant's own phone (or a laptop) with the live app open: https://ascendlabs-app.vercel.app
- Even, front-facing light
- The Google Form open on the same phone (or a second device)

## Steps
1. **Consent (2 min).** Read `consent_script.md` aloud. Anyone can stop at any time.
   Only the participant's own face is analyzed. Nobody else should be in their photo.
2. **Consultation (5 min).** The participant goes through the chat on their own: the 18+ question,
   calibration and focus, then a selfie or an uploaded front-facing photo. They read "What's working for you",
   step through the areas, and read their personalized routine.
3. **Preview and products (1 min).** If they want, they tap **Show my preview** (this sends their photo to
   Google's Gemini; say so before they tap) and then **Show products picked for me**. Both are optional.
4. **Survey (3 min).** Each participant fills out the Google Form (questions in `survey.md`).
5. **Debrief (1 min).** Remind them that the recommendations come from models trained on one dataset
   (60 young raters, Asian and Caucasian faces only), so they are suggestions, not a judgement of their looks.

## Data handling
- The app stores nothing. The analysis runs on the phone; the optional preview photo is sent to Gemini to make the
  image and is not kept by us. The researcher does not take or keep any photos.
- Export the Google Form responses to `study/responses.csv`.
- Do not write names. Use participant codes P01, P02, … in the form's first question.

## Analysis
```
../training/.venv/bin/python analyze_survey.py      # reads responses.csv
```
It writes tables into `study/out/` and figures into `writeup/figures/`. The write-up and slides use those numbers.
(`analyze_logs.py` still reads optional frame-rate logs recorded in the research view, `?study`.)
