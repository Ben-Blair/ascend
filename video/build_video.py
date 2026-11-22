#!/usr/bin/env python3
"""Build the narrated MogScan demo video (video/mogscan_demo.mp4) from the slides and app screenshots.

Each segment is one still frame (a slide page or a real app screenshot in video/frames/) with a slow zoom
toward the part being discussed, and a macOS text-to-speech narration. The segment lasts as long as its
narration. Requires: macOS `say`, ffmpeg, pdftoppm (poppler), and slides/slides.pdf already built.

    python3 video/build_video.py            # writes video/mogscan_demo.mp4
    VOICE="Samantha" RATE=182 python3 video/build_video.py

To swap in a live-camera clip, record it and put it in video/clips/; see script.md.
"""
import json
import os
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
BUILD = HERE / "build"
SLIDES_PDF = HERE.parent / "slides" / "slides.pdf"
VOICE = os.environ.get("VOICE", "Samantha")
RATE = os.environ.get("RATE", "182")
W, H, FPS = 1920, 1080, 30

# (frame, focus x, focus y, max zoom, narration). Frames: "slide:N" (page N of slides.pdf) or a file in frames/.
SEGMENTS = [
    ("slide:1", .5, .5, 1.04,
     "This is MogScan: real-time, multi-person, explainable face rating that runs entirely in your browser. "
     "We're Ben Blair and Cyril Sokolov, and this is our startup-track final project."),
    ("slide:2", .5, .4, 1.04,
     "Face rating is one of the most downloaded categories of consumer A.I. Umax alone passed seven million downloads, "
     "and in 2026 the webcam game Omoggle went viral on Twitch. But every product we looked at has the same problems. "
     "It turns your face into a competition, or a few vague categories. It gives a number without a reason you can check. "
     "It uploads your face to a server. And none of them show that their score matches what real people think."),
    ("app_01_gate.jpg", .5, .45, 1.10,
     "MogScan starts with an honest promise. Scanning runs on your device, and no image is ever uploaded or stored. "
     "It's for adults only. And the score is a model's estimate of how one panel of raters judged faces, "
     "not a measure of your worth."),
    ("app_03_card.jpg", .9, .25, 1.18,
     "Here's a scan. You can use a live U.S.B. webcam, or upload a photo. The demo faces in this video are A.I.-generated "
     "people who don't exist. MogScan finds the face, waits until it's facing the camera, scans for about two seconds, "
     "then locks the score so it doesn't jitter. You get a P.S.L. score from one to eight, a tier and a percentile, "
     "four pillar sub-scores: harmony, dimorphism, angularity and softmax, and your top three strengths, "
     "and the three things costing you the most points."),
    ("app_07_weights.jpg", .92, .6, 1.25,
     "Nothing is hidden. One click shows all 143 measurements, from canthal tilt and facial width-to-height ratio "
     "to skin texture and jawline shadow. Each one sits next to the average of top-rated faces, "
     "with the model's weight, and exactly how many points it adds or removes."),
    ("app_02_group.jpg", .4, .45, 1.08,
     "It handles groups too. Every face in the camera view, or in a photo, gets its own scan and its own card. "
     "There are deliberately no battles, rankings, or leaderboards."),
    ("app_04_plan.jpg", .92, .55, 1.25,
     "The question everyone has next is: so what do I do? The glow-up plan answers it with non-surgical actions, "
     "picked from your own weak measurements. Each one shows a predicted score, and those predictions are measured, "
     "not guessed. We simulated every action as a photo edit on three hundred held-out faces, and ran them through "
     "the full pipeline. Popular tips like cheekbone contour and stubble actually lowered the score on average, "
     "so the app never suggests them."),
    ("app_05_shop1.jpg", .92, .6, 1.25,
     "This is where generative A.I. comes in. Press Shop this plan, and our server sends Gemini only the plan and a "
     "few of your numbers, never your photo. Gemini explains each step in plain language tied to your measurements, "
     "and picks the product types that fit. Those become Amazon links with our affiliate tag. A validator drops "
     "anything unsafe, like supplements, drugs or surgery. And if Gemini is unavailable, you still get curated picks."),
    ("app_06_shop2.jpg", .92, .5, 1.22,
     "This is also our business model. We earn a commission when someone buys what their plan recommends. "
     "So we make money by helping people act on the plan, not by keeping them anxious behind a weekly paywall."),
    ("slide:6", .5, .35, 1.06,
     "Under the hood, MediaPipe finds 478 landmarks per face. We remove head turn with Procrustes frontalization, "
     "because before that, our symmetry metric was mostly measuring head yaw. We compute 143 features, and score them "
     "with a sign-constrained ridge model, so the explanations can't contradict the data. A MobileNet C.N.N. runs in "
     "the browser with O.N.N.X. Runtime, and we fuse the two into the P.S.L. score."),
    ("slide:7", .3, .45, 1.06,
     "Does it agree with real people? On the SCUT F.B.P. 5500 benchmark, rated by sixty people, our fused model "
     "reaches a correlation of 0.92 on held-out faces. That's above the dataset paper's ResNeXt baseline of 0.88, "
     "while running live in a browser tab. The average error is about 0.3 P.S.L. points."),
    ("slide:8", .7, .4, 1.06,
     "We also tested the community's rules. Canthal tilt, the most famous looksmax metric, has no measurable effect "
     "once head pose is removed. More open eyes, not hooded hunter eyes, were rated higher, and narrower V-shaped jaws "
     "beat wide square ones. That's why MogScan shows the data-derived target next to the community's."),
    ("slide:9", .5, .4, 1.05,
     "Error and bias are similar across the four groups in the data. But the dataset only contains Asian and "
     "Caucasian faces, so results for everyone else are unvalidated. Diverse, licensed data is our first priority "
     "before any commercial launch."),
    ("slide:10", .5, .35, 1.05,
     "Where are we today? The product is live, and anyone can try it. Accuracy is validated against human raters, "
     "and every glow-up action was tested on three hundred faces. Our user study is in progress. It measures "
     "usability, whether people would try the plan and buy a product, willingness to pay, and a wellbeing check. "
     "We'll only report numbers we've actually collected."),
    ("slide:11", .5, .4, 1.05,
     "Compared with Omoggle, Umax and the P.S.L. apps, MogScan is the only one that measures each feature, validates "
     "against human raters, tests its advice, and keeps your photo on your device. And why not just ask ChatGPT? "
     "A chatbot needs your photo, can't measure anything, gives a different number each try, and its advice is "
     "untested. We use generative A.I. only where it's strong."),
    ("slide:12", .5, .4, 1.05,
     "The web app is free, and it's our acquisition channel. Affiliate commerce is live now, and MogScan Pro, at "
     "four ninety-nine a month, will add history, progress tracking and a side-profile scan. Scanning runs on the "
     "user's device, so our costs stay close to zero."),
    ("slide:13", .5, .4, 1.05,
     "Rating faces can hurt people, so we built in safeguards: an eighteen-plus consent screen, no image uploads, "
     "no competitive features, no surgery, drugs or supplements in any recommendation, and a wellbeing question "
     "in our study."),
    ("slide:14", .75, .45, 1.05,
     "Next: a diverse, licensed rating dataset, a side-profile scan, progress tracking against the plan, and live "
     "prices through Amazon's product A.P.I. Try MogScan yourself at mogscan dash app dot vercel dot app, "
     "or scan the QR code on screen."),
    ("slide:15", .5, .5, 1.04,
     "Thanks for watching. MogScan: know where you stand, why, and what to do about it."),
]


def run(*cmd):
    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)


def duration(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "json", str(path)],
                         check=True, capture_output=True, text=True).stdout
    return float(json.loads(out)["format"]["duration"])


def frame_image(frame):
    if frame.startswith("slide:"):
        n = int(frame.split(":")[1])
        out = BUILD / f"slide-{n:02d}.png"
        if not out.exists():
            run("pdftoppm", "-png", "-singlefile", "-f", str(n), "-l", str(n), "-scale-to-x", str(W),
                "-scale-to-y", str(H), str(SLIDES_PDF), str(out.with_suffix("")))
        return out
    return HERE / "frames" / frame


def main():
    if not SLIDES_PDF.exists():
        sys.exit("Build slides/slides.pdf first (cd slides && latexmk -pdf slides.tex).")
    BUILD.mkdir(exist_ok=True)
    for p in BUILD.glob("slide-*.png"):
        p.unlink()  # slides may have changed
    parts = []
    total = 0.0
    for i, (frame, fx, fy, zmax, text) in enumerate(SEGMENTS, 1):
        img = frame_image(frame)
        voice = BUILD / f"seg{i:02d}.aiff"
        run("say", "-v", VOICE, "-r", RATE, "-o", str(voice), text)
        speech = duration(voice)
        dur = speech + 1.1  # 0.4 s lead-in, 0.7 s tail
        frames = int(round(dur * FPS))
        inc = (zmax - 1) / frames
        vf = (f"scale={W}:{H}:force_original_aspect_ratio=decrease,pad={W}:{H}:(ow-iw)/2:(oh-ih)/2:color=0x07070b,"
              f"scale={W * 2}:{H * 2},"
              f"zoompan=z='min(1+{inc:.6f}*on,{zmax})':x='(iw-iw/zoom)*{fx}':y='(ih-ih/zoom)*{fy}'"
              f":d={frames}:s={W}x{H}:fps={FPS},"
              f"fade=t=in:st=0:d=0.35,fade=t=out:st={dur - 0.35:.3f}:d=0.35,format=yuv420p")
        out = BUILD / f"seg{i:02d}.mp4"
        run("ffmpeg", "-y", "-loop", "1", "-framerate", str(FPS), "-i", str(img), "-i", str(voice),
            "-filter_complex", f"[0:v]{vf}[v];[1:a]adelay=400|400,apad,aresample=48000[a]",
            "-map", "[v]", "-map", "[a]", "-t", f"{dur:.3f}", "-c:v", "libx264", "-preset", "medium", "-crf", "18",
            "-c:a", "aac", "-b:a", "160k", "-ac", "2", str(out))
        parts.append(out)
        total += dur
        print(f"{i:2d}/{len(SEGMENTS)} {frame:20s} {dur:5.1f}s  (total {total / 60:.1f} min)")
    lst = BUILD / "list.txt"
    lst.write_text("".join(f"file '{p.name}'\n" for p in parts))
    final = HERE / "mogscan_demo.mp4"
    run("ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", str(lst), "-c", "copy", "-movflags", "+faststart", str(final))
    print(f"wrote {final} ({duration(final) / 60:.2f} min)")


if __name__ == "__main__":
    main()
