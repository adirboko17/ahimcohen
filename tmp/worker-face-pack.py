"""Pack Worker product photos that show a face into one zip on the Desktop."""
import csv
import json
import os
import subprocess
import threading
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
MODEL = ROOT / "tmp" / "face-models" / "face_detection_yunet_2023mar.onnx"
STATE_PATH = ROOT / "tmp" / "worker-face-state.json"
OUT_DIR = Path(os.environ.get("FACE_OUT", r"C:\Users\user\Desktop\worker-faces"))
ZIP_PATH = Path(os.environ.get("FACE_ZIP", r"C:\Users\user\Desktop\worker-faces.zip"))
WORKERS = 6
local = threading.local()


def detector():
    if not hasattr(local, "detector"):
        local.detector = cv2.FaceDetectorYN.create(str(MODEL), "", (320, 320), 0.6, 0.3, 5000)
    return local.detector


def fetch(url, timeout=40, attempts=4):
    last = None
    for attempt in range(attempts):
        try:
            request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(request, timeout=timeout) as response:
                return response.read()
        except Exception as error:
            last = error
            if attempt == attempts - 1:
                raise
    raise last


def preview_url(src):
    if "cdn.shopify.com" not in src:
        return src
    return src + ("&" if "?" in src else "?") + "width=640"


def list_images():
    images = []
    seen = set()
    page = 1
    while True:
        body = json.loads(fetch(f"https://www.worker.co.il/products.json?limit=250&page={page}").decode())
        products = body.get("products") or []
        if not products:
            break
        for product in products:
            sku = next((variant.get("sku") for variant in product.get("variants") or [] if variant.get("sku")), "")
            for index, image in enumerate(product.get("images") or []):
                src = image.get("src")
                if not src or src in seen:
                    continue
                seen.add(src)
                images.append({
                    "id": str(product["id"]),
                    "title": product.get("title") or "",
                    "sku": sku or "",
                    "position": image.get("position") or index + 1,
                    "src": src,
                })
        if len(products) < 250:
            break
        page += 1
    return images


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


def load_state():
    if STATE_PATH.exists():
        return json.loads(STATE_PATH.read_text(encoding="utf-8"))
    return {"done": {}, "faces": []}


def save_state(state):
    temporary = STATE_PATH.with_suffix(".json.tmp")
    temporary.write_text(json.dumps(state, ensure_ascii=False), encoding="utf-8")
    temporary.replace(STATE_PATH)


def main():
    images = list_images()
    state = load_state()
    pending = [image for image in images if image["src"] not in state["done"]]
    print(f"IMAGES {len(images)} PENDING {len(pending)}", flush=True)
    lock = threading.Lock()
    checked = len(images) - len(pending)

    def work(image):
        try:
            face = has_face(fetch(preview_url(image["src"])))
            return image, face, ""
        except Exception as error:
            return image, False, str(error)

    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        futures = [pool.submit(work, image) for image in pending]
        for future in as_completed(futures):
            image, face, error = future.result()
            with lock:
                if face:
                    extension = Path(image["src"].split("?")[0]).suffix.lower() or ".jpg"
                    state["faces"].append({**image, "file": f"{image['id']}-{image['position']}{extension}"})
                state["done"][image["src"]] = "error" if error else face
                if error:
                    state.setdefault("errors", {})[image["src"]] = error
                checked += 1
                if checked % 50 == 0 or checked == len(images):
                    save_state(state)
                    errors = sum(value == "error" for value in state["done"].values())
                    print(f"PROGRESS checked={checked} faces={len(state['faces'])} errors={errors}", flush=True)
    save_state(state)

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    faces = state["faces"]

    def download(face):
        target = OUT_DIR / face["file"]
        if not target.exists() or target.stat().st_size == 0:
            target.write_bytes(fetch(face["src"]))
        return face["file"]

    done = 0
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        for future in as_completed(pool.submit(download, face) for face in faces):
            future.result()
            done += 1
            if done % 50 == 0 or done == len(faces):
                print(f"DOWNLOAD {done}/{len(faces)}", flush=True)

    with (OUT_DIR / "רשימה.csv").open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(["file", "product_id", "position", "sku", "title", "source_url"])
        for face in faces:
            writer.writerow([face["file"], face["id"], face["position"], face["sku"], face["title"], face["src"]])

    if ZIP_PATH.exists():
        ZIP_PATH.unlink()
    subprocess.check_call(["tar", "-a", "-c", "-f", str(ZIP_PATH), "-C", str(OUT_DIR), "."])
    print(f"DONE faces={len(faces)} zip={ZIP_PATH}", flush=True)


if __name__ == "__main__":
    main()
