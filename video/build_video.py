#!/usr/bin/env python3
"""Build the narrated Ascend Labs demo video (video/ascendlabs_demo.mp4) from the slides and app screenshots.

Each segment is one still frame (a slide page or a real app screenshot in video/frames/) with a slow zoom
toward the part being discussed, and a macOS text-to-speech narration. The segment lasts as long as its
narration. Requires: macOS `say`, ffmpeg, pdftoppm (poppler), and slides/slides.pdf already built.

    python3 video/build_video.py            # writes video/ascendlabs_demo.mp4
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
     "This is Ascend Labs: one selfie in, a personalized grooming and skincare routine out, with no score and no "
     "list of flaws. We're Ben Blair and Cyril Sokolov, and this is our startup-track final project."),
    ("slide:2", .5, .4, 1.04,
     "Face rating is one of the most downloaded categories of consumer A.I. Umax alone passed seven million downloads, "
     "and in 2026 the webcam game Omoggle went viral on Twitch. But every product we looked at has the same problems. "
     "It turns your face into a competition, or a few vague categories. It gives a number without a reason you can check. "
     "None of them show that their score matches what real people think. And they hand you a number and a list of flaws."),
    ("slide:3", .5, .4, 1.05,
     "Ascend Labs does the opposite. It tells you what's already working for you, and what you can do, and nothing else."),
    ("al_01_start.jpg", .5, .45, 1.06,
     "It works like a short consultation in a chat. You confirm you're eighteen or older, pick what you'd like help "
     "with, and take a selfie. The demo faces in this video are A.I.-generated people who don't exist. The analysis "
     "runs on your phone: it maps 478 points on your face and takes 143 measurements."),
    ("al_02_strengths.jpg", .5, .35, 1.10,
     "First you see what's working for you, in plain words. Then it walks through your face area by area. Strengths "
     "get a check mark. A weaker measurement only ever appears as the step that improves it, and things no routine can "
     "change, like bone structure, are never mentioned at all."),
    ("al_03_routine.jpg", .5, .4, 1.10,
     "Then your personalized routine, most impactful first. Each step was tested: we simulated it as a photo edit on "
     "three hundred held-out faces and ran them through the full model. Popular tips like cheekbone contour and stubble "
     "didn't help on average, so the app never suggests them. Instead of numbers, each step gets an impact label and "
     "the share of test faces it helped."),
    ("slide:5", .75, .55, 1.06,
     "This is where generative A.I. comes in, twice. First, an optional preview: Gemini's image model applies only "
     "your routine's steps to your photo. Image models like to slim jaws and enlarge eyes, so we re-measure the 478 "
     "landmarks on your phone and throw the preview away if your face moved. In our tests, a five percent jaw slim "
     "was rejected. Second, product picks."),
    ("al_04_shop.jpg", .5, .4, 1.10,
     "Gemini gets only the step names and a few measurements, writes an encouraging note for each step, and picks "
     "product types that become Amazon links with our affiliate tag. A validator drops anything unsafe, like supplements, "
     "drugs or surgery, and if Gemini is unavailable you still get curated picks. That's also our business model: we "
     "earn when someone buys what their routine recommends, not by keeping them anxious behind a weekly paywall."),
    ("slide:6", .5, .35, 1.06,
     "Under the hood, MediaPipe finds 478 landmarks. We remove head turn with Procrustes frontalization, because before "
     "that, our symmetry metric was mostly measuring head yaw. We compute 143 features and score them with a "
     "sign-constrained ridge model, so the explanations can't contradict the data, and fuse it with a MobileNet C.N.N. "
     "running in the browser. That score is never shown. It only decides what to recommend."),
    ("slide:7", .3, .45, 1.06,
     "Is the engine grounded in real judgements? On the SCUT F.B.P. 5500 benchmark, rated by sixty people, our fused model "
     "reaches a correlation of 0.92 on held-out faces. That's above the dataset paper's ResNeXt baseline of 0.88, "
     "while running in a browser tab."),
    ("slide:8", .7, .4, 1.06,
     "We also tested the community's rules. Canthal tilt, the most famous looksmax metric, has no measurable effect "
     "once head pose is removed. More open eyes, not hooded hunter eyes, were rated higher, and narrower V-shaped jaws "
     "beat wide square ones. So our routine follows the data, not forum rules."),
    ("slide:9", .5, .4, 1.05,
     "Error and bias are similar across the four groups in the data. But the dataset only contains Asian and "
     "Caucasian faces, so results for everyone else are unvalidated. Diverse, licensed data is our first priority "
     "before any commercial launch."),
    ("slide:10", .5, .35, 1.05,
     "Where are we today? The product is live, and anyone can try it. The engine is validated against human raters, "
     "and every routine step was tested on three hundred faces. Our user study is in progress. It measures usability, "
     "whether the routine feels made for you and the tone encouraging, whether people would try it and buy a product, "
     "and a wellbeing check. We'll only report numbers we've actually collected."),
    ("slide:11", .5, .4, 1.05,
     "Compared with Omoggle, Umax and the P.S.L. apps, Ascend Labs is the only one with no score and no flaws, "
     "validated against human raters, with tested advice and an honest preview. And why not just ask ChatGPT? It can't "
     "measure anything, its advice changes each try and is untested, and its after pictures change your face."),
    ("slide:12", .5, .4, 1.05,
     "The web app is free, and it's our acquisition channel. Affiliate commerce is live now, and Ascend Labs Pro, at "
     "four ninety-nine a month, will add history, progress tracking and a side-profile scan. Analysis runs on the "
     "user's device, so our costs stay low."),
    ("slide:13", .5, .4, 1.05,
     "Rating faces can hurt people, so the product is built around that: no score and no flaws, an eighteen-plus "
     "question first, analysis on your device, a preview that can't change your face, no surgery, drugs or supplements "
     "in any recommendation, and a wellbeing question in our study."),
    ("slide:14", .75, .45, 1.05,
     "Next: a diverse, licensed rating dataset, a side-profile scan, progress tracking against your routine, and live "
     "prices through Amazon's product A.P.I. Try Ascend Labs yourself at ascend labs dash app dot vercel dot app, "
     "or scan the QR code on screen."),
    ("slide:15", .5, .5, 1.04,
     "Thanks for watching. Ascend Labs: what's working for you, and what to do next."),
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
    final = HERE / "ascendlabs_demo.mp4"
    run("ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", str(lst), "-c", "copy", "-movflags", "+faststart", str(final))
    print(f"wrote {final} ({duration(final) / 60:.2f} min)")


if __name__ == "__main__":
    main()
