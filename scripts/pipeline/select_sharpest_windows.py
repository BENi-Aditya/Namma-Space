#!/usr/bin/env python3
"""Frame selection for shaky or fast handheld video.

select_frames_opencv.py keeps a frame only if it matches the previous kept one. On a shaky video it
loses track, skips long stretches and keeps very few frames. This script has no such dependency:
it splits the video into fixed windows and keeps the sharpest frame of each, so coverage is even
and motion-blurred frames are the ones that get dropped.

    python scripts/pipeline/select_sharpest_windows.py <video> <images_dir> [--window 0.7] [--width 2560]

Writes frame_00001.jpg... in time order (what sequential COLMAP matching expects) and manifest.json.
"""
import argparse
import json
import os

import cv2


def run(video, out_dir, window=0.7, width=2560, quality=95, every=50):
    cap = cv2.VideoCapture(str(video))
    if not cap.isOpened():
        raise RuntimeError(f'Cannot open video: {video}')
    fps = cap.get(cv2.CAP_PROP_FPS)
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    if fps <= 0 or total <= 0:
        raise RuntimeError(f'Invalid FPS ({fps}) or frame count ({total})')
    per_window = max(1, round(window * fps))
    windows = (total + per_window - 1) // per_window
    os.makedirs(out_dir, exist_ok=True)
    print(f'{video}: {total} frames at {fps:.2f} fps -> {windows} windows of {per_window} frames', flush=True)

    manifest, best, best_score, best_no, done = [], None, -1.0, -1, 0

    def keep():
        nonlocal best, best_score, best_no, done
        if best is None:
            return
        height, wide = best.shape[:2]
        if wide > width:
            best = cv2.resize(best, (width, round(height * width / wide)), interpolation=cv2.INTER_AREA)
        name = f'frame_{done + 1:05d}.jpg'
        cv2.imwrite(os.path.join(out_dir, name), best, [cv2.IMWRITE_JPEG_QUALITY, quality])
        manifest.append({'file': name, 'source_frame': best_no, 'time': round(best_no / fps, 3), 'sharpness': round(best_score, 1)})
        done += 1
        best, best_score, best_no = None, -1.0, -1
        if done % every == 0:
            print(f'Selected: {done}/{windows}', flush=True)

    number = 0
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        small = cv2.resize(frame, (960, 540), interpolation=cv2.INTER_AREA)
        score = float(cv2.Laplacian(cv2.cvtColor(small, cv2.COLOR_BGR2GRAY), cv2.CV_64F).var())
        if score > best_score:
            best, best_score, best_no = frame, score, number
        number += 1
        if number % per_window == 0:
            keep()
    keep()
    cap.release()
    with open(os.path.join(out_dir, 'manifest.json'), 'w', encoding='utf-8') as handle:
        json.dump({'video': str(video), 'window_seconds': window, 'frames': manifest}, handle, indent=2)
    print(f'\nSELECTION COMPLETE\nFrames written: {done}\nOutput dir: {out_dir}', flush=True)
    return done


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('video')
    parser.add_argument('images_dir')
    parser.add_argument('--window', type=float, default=0.7, help='seconds per window; one frame is kept from each')
    parser.add_argument('--width', type=int, default=2560, help='longest side to save (larger frames are shrunk)')
    parser.add_argument('--quality', type=int, default=95)
    args = parser.parse_args()
    run(args.video, args.images_dir, args.window, args.width, args.quality)
