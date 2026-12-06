"""Count published product photos with a visible face, by supplier."""
import json
import threading
import urllib.request
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
MODEL = ROOT / "tmp" / "face-models" / "face_detection_yunet_2023mar.onnx"
CDN = "https://cdn.shopify.com/s/files/1/0863/4017/4130/files/"
local = threading.local()


def detector():
    if not hasattr(local, "detector"):
        local.detector = cv2.FaceDetectorYN.create(str(MODEL), "", (320, 320), 0.6, 0.3, 5000)
    return local.detector


def supplier_of(name):
    lowered = name.lower()
    if "worker.co.il" in lowered:
        return "worker"
    if "outline.co.il" in lowered or lowered.startswith("outline-"):
        return "outline"
    if lowered.startswith("redback-") or "redback.co.il" in lowered:
        return "redback"
    return "other"


def fetch(url):
    request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(request, timeout=30) as response:
        return response.read()


def has_face(data):
    frame = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if frame is None:
        return False
    height, width = frame.shape[:2]
    if width < 40 or height < 40:
        return False
    finder = detector()
    finder.setInputSize((width, height))
    _, found = finder.detect(frame)
    return found is not None and len(found) > 0


def main():
    catalog = json.loads(fetch("https://www.ahim-cohen.co.il/api/storefront-catalog").decode())
    images = []
    seen = set()
    for value in catalog["strings"]:
        if value.startswith("\u0001"):
            url = CDN + value[1:]
        elif value.startswith("http"):
            url = value
        else:
            continue
        name = url.split("?")[0].rsplit("/", 1)[-1]
        if not name.lower().endswith((".jpg", ".jpeg", ".png", ".webp")):
            continue
        if url in seen:
            continue
        seen.add(url)
        supplier = supplier_of(name)
        if supplier == "worker":
            continue
        images.append((supplier, url))
    print(f"TO_SCAN {len(images)}", flush=True)
    faces = Counter()
    checked = Counter()
    errors = Counter()

    def work(item):
        supplier, url = item
        preview = url + ("&" if "?" in url else "?") + "width=640"
        try:
            return supplier, has_face(fetch(preview)), False
        except Exception:
            return supplier, False, True

    done = 0
    with ThreadPoolExecutor(max_workers=6) as pool:
        futures = [pool.submit(work, item) for item in images]
        for future in as_completed(futures):
            supplier, face, error = future.result()
            checked[supplier] += 1
            if face:
                faces[supplier] += 1
            if error:
                errors[supplier] += 1
            done += 1
            if done % 100 == 0 or done == len(images):
                print(
                    f"PROGRESS {done}/{len(images)} "
                    + " ".join(f"{name}={faces[name]}/{checked[name]}" for name in sorted(checked)),
                    flush=True,
                )
    print("FACES", json.dumps({"faces": faces, "checked": checked, "errors": errors}, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
