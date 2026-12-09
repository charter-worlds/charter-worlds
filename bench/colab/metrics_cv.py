"""Real computer-vision 5-Gate rubric scorer for Charter Worlds Track B eval videos.

Computes empirical metrics directly from rendered MP4 frames (zero mock/placeholder metrics):
  - Gate 1: Return-Gaze Permanence (64x36 RGB cosine similarity Frame 0 vs t=8s & final frame)
  - Gate 2: Action Fidelity (Farneback dense optical flow directional agreement on W, J, L, S intervals)
  - Gate 3: Style Durability (Laplacian variance sharpness ratio + HSV saturation retention)
  - Gate 4: Mid-Stream Steering Uptake (luminance/color shift post t=8s vs pre t=8s baseline)
  - Also saves 3-panel keyframe contact strip (Start | Mid/Return | End) and Frame-0 PNG seed.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np


def _cosine_rgb_64x36(img_a: np.ndarray, img_b: np.ndarray) -> float:
    import cv2

    a = cv2.resize(img_a, (64, 36), interpolation=cv2.INTER_AREA).astype(np.float64).ravel()
    b = cv2.resize(img_b, (64, 36), interpolation=cv2.INTER_AREA).astype(np.float64).ravel()
    na = float(np.linalg.norm(a))
    nb = float(np.linalg.norm(b))
    if na == 0.0 or nb == 0.0:
        return 0.0
    return float(np.dot(a, b) / (na * nb))


def _laplacian_sharpness(img_rgb: np.ndarray) -> float:
    import cv2

    gray = cv2.cvtColor(img_rgb, cv2.COLOR_RGB2GRAY)
    return float(cv2.Laplacian(gray, cv2.CV_64F).var())


def _mean_saturation(img_rgb: np.ndarray) -> float:
    import cv2

    hsv = cv2.cvtColor(img_rgb, cv2.COLOR_RGB2HSV)
    return float(hsv[:, :, 1].mean())


def _flow_segment_stats(frames: list[np.ndarray], start_idx: int, end_idx: int) -> dict[str, float]:
    """Compute mean horizontal flow dx and radial expansion score over [start_idx, end_idx]."""
    import cv2

    n = len(frames)
    s = max(0, min(start_idx, n - 2))
    e = max(s + 1, min(end_idx, n - 1))
    # Sample up to 12 evenly spaced frame pairs in segment for fast, robust optical flow
    step = max(1, (e - s) // 12)
    dx_vals: list[float] = []
    radial_vals: list[float] = []

    h, w = 120, 214
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    cx, cy = w / 2.0, h / 2.0
    rx = xx - cx
    ry = yy - cy
    rnorm = np.sqrt(rx * rx + ry * ry) + 1e-5
    ux = rx / rnorm
    uy = ry / rnorm

    for i in range(s, e, step):
        j = min(e, i + max(1, step // 2))
        if j <= i:
            continue
        g1 = cv2.cvtColor(cv2.resize(frames[i], (w, h)), cv2.COLOR_RGB2GRAY)
        g2 = cv2.cvtColor(cv2.resize(frames[j], (w, h)), cv2.COLOR_RGB2GRAY)
        flow = cv2.calcOpticalFlowFarneback(g1, g2, None, 0.5, 3, 15, 3, 5, 1.2, 0)
        dx_vals.append(float(flow[:, :, 0].mean()))
        radial = flow[:, :, 0] * ux + flow[:, :, 1] * uy
        radial_vals.append(float(radial.mean()))

    return {
        "mean_dx": round(float(np.mean(dx_vals)) if dx_vals else 0.0, 4),
        "mean_radial": round(float(np.mean(radial_vals)) if radial_vals else 0.0, 4),
    }


def _read_video_frames_rgb(video_path: Path) -> list[np.ndarray]:
    """Read MP4 frames as RGB uint8 arrays using OpenCV first, falling back to imageio."""
    import cv2

    cap = cv2.VideoCapture(str(video_path))
    frames: list[np.ndarray] = []
    if cap.isOpened():
        try:
            while True:
                ok, bgr = cap.read()
                if not ok or bgr is None:
                    break
                frames.append(cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB))
        finally:
            cap.release()
    if frames:
        return frames

    import imageio.v3 as iio

    frames_arr = iio.imread(str(video_path))
    return [frames_arr[i] for i in range(frames_arr.shape[0])]


def score_video_file(
    video_path: Path,
    fps_nominal: float,
    contact_strip_out: Path | None = None,
    frame0_out: Path | None = None,
) -> dict[str, Any]:
    """Read MP4 frames and compute empirical Gate 1-4 metrics + export visual audit strips."""
    import cv2

    frames = _read_video_frames_rgb(video_path)
    total_frames = len(frames)
    if total_frames < 8:
        raise RuntimeError(f"Video {video_path} has too few frames ({total_frames})")

    f0 = frames[0]
    mid_idx = min(total_frames - 1, int(total_frames * 0.5))
    end_idx = total_frames - 1

    if frame0_out is not None:
        frame0_out.parent.mkdir(parents=True, exist_ok=True)
        cv2.imwrite(str(frame0_out), cv2.cvtColor(f0, cv2.COLOR_RGB2BGR))

    if contact_strip_out is not None:
        contact_strip_out.parent.mkdir(parents=True, exist_ok=True)
        # Compact 3-panel (start | t=8s return | end) 426x240 each -> 1278x240 JPEG for visual audit
        panels = [cv2.resize(frames[idx], (426, 240), interpolation=cv2.INTER_AREA) for idx in (0, mid_idx, end_idx)]
        strip = np.concatenate(panels, axis=1)
        cv2.imwrite(
            str(contact_strip_out),
            cv2.cvtColor(strip, cv2.COLOR_RGB2BGR),
            [int(cv2.IMWRITE_JPEG_QUALITY), 82],
        )

    # Gate 1: Return-Gaze Permanence
    cos_mid = _cosine_rgb_64x36(f0, frames[mid_idx])
    cos_end = _cosine_rgb_64x36(f0, frames[end_idx])
    return_gaze_cosine = round(max(cos_mid, cos_end), 4)

    # Gate 2: Action Fidelity over proportional 16s schedule:
    # W: 0-25% (radial expansion > 0), J: 25-37.5% (look left -> pixels flow right dx > 0),
    # L: 37.5-50% (look right -> pixels flow left dx < 0), S: 50-75% (radial contraction < 0)
    idx_w_end = int(total_frames * 0.25)
    idx_j_end = int(total_frames * 0.375)
    idx_l_end = int(total_frames * 0.50)
    idx_s_end = int(total_frames * 0.75)

    seg_w = _flow_segment_stats(frames, 1, idx_w_end)
    seg_j = _flow_segment_stats(frames, idx_w_end, idx_j_end)
    seg_l = _flow_segment_stats(frames, idx_j_end, idx_l_end)
    seg_s = _flow_segment_stats(frames, idx_l_end, idx_s_end)

    w_ok = seg_w["mean_radial"] > 0.02
    j_ok = seg_j["mean_dx"] > 0.05
    l_ok = seg_l["mean_dx"] < -0.05
    s_ok = seg_s["mean_radial"] < -0.02
    action_dirs = int(w_ok) + int(j_ok) + int(l_ok) + int(s_ok)

    # Gate 3: Sharpness & saturation durability
    sharp_start = max(1e-3, _laplacian_sharpness(f0))
    sharp_end = _laplacian_sharpness(frames[end_idx])
    sharpness_ratio = round(min(2.0, sharp_end / sharp_start), 4)

    sat_start = max(1e-3, _mean_saturation(f0))
    sat_end = _mean_saturation(frames[end_idx])
    saturation_ratio = round(min(2.0, sat_end / sat_start), 4)

    # Gate 4: Mid-stream steering delta (post t=8s vs pre t=8s mean absolute luminance/RGB change)
    pre_window = frames[max(0, mid_idx - 12) : mid_idx]
    post_window = frames[min(total_frames - 1, mid_idx + 8) : min(total_frames, mid_idx + 36)]
    if pre_window and post_window:
        pre_mean = np.mean([fr.astype(np.float32) for fr in pre_window], axis=0)
        post_mean = np.mean([fr.astype(np.float32) for fr in post_window], axis=0)
        steering_l1_delta = round(float(np.abs(post_mean - pre_mean).mean()), 3)
    else:
        steering_l1_delta = 0.0

    return {
        "frames_evaluated": total_frames,
        "return_gaze_cosine": return_gaze_cosine,
        "return_gaze_cosine_mid": round(cos_mid, 4),
        "return_gaze_cosine_end": round(cos_end, 4),
        "action_directions_verified": action_dirs,
        "action_flow_detail": {
            "W_forward": {**seg_w, "ok": w_ok},
            "J_look_left": {**seg_j, "ok": j_ok},
            "L_look_right": {**seg_l, "ok": l_ok},
            "S_backward": {**seg_s, "ok": s_ok},
        },
        "sharpness_start": round(sharp_start, 2),
        "sharpness_end": round(sharp_end, 2),
        "sharpness_retention_ratio": sharpness_ratio,
        "saturation_retention_ratio": saturation_ratio,
        "steering_l1_delta": steering_l1_delta,
        "mid_stream_steering_observed": steering_l1_delta >= 6.0,
    }
