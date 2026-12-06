"""Download published Outline and Redback photos that show a face into Desktop folders."""
import csv
import json
import threading
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
MODEL = ROOT / "tmp" / "face-models" / "face_detection_yunet_2023mar.onnx"
STATE_PATH = ROOT / "tmp" / "supplier-face-pack-state.json"
CDN = "https://cdn.shopify.com/s/files/1/0863/4017/4130/files/"
FOLDERS = {
    "outline": Path(r"C:\Users\user\Desktop\outline-faces"),
    "redback": Path(r"C:\Users\user\Desktop\redback-faces"),
}
local = threading.local()


def detector():
    if not hasattr(local, "detector"):
        local.detector = cv2.FaceDetectorYN.create(str(MODEL), "", (320, 320), 0.6, 0.3, 5000)
    return local.detector


def fetch(url, timeout=40):
    last = None
    for _ in range(4):
        try:
            request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(request, timeout=timeout) as response:
                return response.read()
        except Exception as error:
            last = error
    raise last


def decode(value):
    if value.startswith("\u0001"):
        return CDN + value[1:]
    return value


def supplier_of(name):
    lowered = name.lower()
    if "outline.co.il" in lowered or lowered.startswith("outline-"):
        return "outline"
    if lowered.startswith("redback-") or "redback.co.il" in lowered:
        return "redback"
    return ""


def file_name(url):
    raw = urllib.parse.unquote(url.split("?")[0].rsplit("/", 1)[-1])
    cleaned = "".join(char if char not in '<>:"/\\|?*' else "-" for char in raw).strip()
    return cleaned or "image.jpg"


def image_indexes(product):
    found = []
    for index in product.get("imgs") or []:
        if isinstance(index, int):
            found.append(index)
    for choice in product.get("choices") or []:
        if isinstance(choice, list) and len(choice) > 5 and isinstance(choice[5], int):
            found.append(choice[5])
    galleries = product.get("colorGalleries") or {}
    if isinstance(galleries, dict):
        for urls in galleries.values():
            if isinstance(urls, list):
                found.extend(index for index in urls if isinstance(index, int))
    return found


def catalog_images():
    catalog = json.loads(fetch("https://www.ahim-cohen.co.il/api/storefront-catalog").decode())
    strings = [decode(value) for value in catalog["strings"]]
    info = {}
    for product in catalog["products"]:
        sku = product.get("sku") or ""
        if not sku:
            for choice in product.get("choices") or []:
                if isinstance(choice, list) and len(choice) > 6 and choice[6]:
                    sku = choice[6]
                    break
        details = {
            "id": product.get("id") or "",
            "title": product.get("name") or "",
            "sku": sku or "",
            "brand": product.get("shopifyVendor") or product.get("brand") or "",
        }
        for index in image_indexes(product):
            if 0 <= index < len(strings):
                info.setdefault(strings[index], details)
    images = []
    seen = set()
    for url in strings:
        name = file_name(url)
        supplier = supplier_of(name)
        if not supplier or url in seen or not name.lower().endswith((".jpg", ".jpeg", ".png", ".webp")):
            continue
        seen.add(url)
        images.append({"supplier": supplier, "src": url, "file": name, **info.get(url, {"id": "", "title": "", "sku": "", "brand": ""})})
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


def preview_url(src):
    return src + ("&" if "?" in src else "?") + "width=640"


def load_state():
    if STATE_PATH.exists():
        return json.loads(STATE_PATH.read_text(encoding="utf-8"))
    return {"done": {}, "faces": []}


def save_state(state):
    temporary = STATE_PATH.with_suffix(".json.tmp")
    temporary.write_text(json.dumps(state, ensure_ascii=False), encoding="utf-8")
    temporary.replace(STATE_PATH)


def write_lists(faces):
    for supplier, folder in FOLDERS.items():
        folder.mkdir(parents=True, exist_ok=True)
        rows = [face for face in faces if face["supplier"] == supplier]
        with (folder / "רשימה.csv").open("w", encoding="utf-8-sig", newline="") as handle:
            writer = csv.writer(handle)
            writer.writerow(["file", "product_id", "sku", "brand", "title", "source_url"])
            for face in rows:
                writer.writerow([face["file"], face["id"], face["sku"], face["brand"], face["title"], face["src"]])


def main():
    images = catalog_images()
    state = load_state()
    pending = [image for image in images if image["src"] not in state["done"]]
    print("IMAGES " + " ".join(f"{name}={sum(image['supplier']==name for image in images)}" for name in FOLDERS) + f" PENDING {len(pending)}", flush=True)
    lock = threading.Lock()
    checked = len(images) - len(pending)

    def work(image):
        try:
            return image, has_face(fetch(preview_url(image["src"]))), ""
        except Exception as error:
            return image, False, str(error)

    with ThreadPoolExecutor(max_workers=6) as pool:
        futures = [pool.submit(work, image) for image in pending]
        for future in as_completed(futures):
            image, face, error = future.result()
            with lock:
                if face:
                    state["faces"].append(image)
                state["done"][image["src"]] = "error" if error else face
                checked += 1
                if checked % 100 == 0 or checked == len(images):
                    save_state(state)
                    counts = {name: sum(item["supplier"] == name for item in state["faces"]) for name in FOLDERS}
                    print(f"PROGRESS {checked}/{len(images)} outline={counts['outline']} redback={counts['redback']}", flush=True)
    save_state(state)
    faces = state["faces"]
    write_lists(faces)

    def download(face):
        target = FOLDERS[face["supplier"]] / face["file"]
        if not target.exists() or target.stat().st_size == 0:
            target.write_bytes(fetch(face["src"]))
        return face["supplier"]

    done = 0
    with ThreadPoolExecutor(max_workers=6) as pool:
        downloads = [pool.submit(download, face) for face in faces]
        for future in as_completed(downloads):
            future.result()
            done += 1
            if done % 50 == 0 or done == len(faces):
                print(f"DOWNLOAD {done}/{len(faces)}", flush=True)
    write_lists(faces)
    counts = {name: sum(item["supplier"] == name for item in faces) for name in FOLDERS}
    print(f"DONE outline={counts['outline']} redback={counts['redback']}", flush=True)


if __name__ == "__main__":
    main()
