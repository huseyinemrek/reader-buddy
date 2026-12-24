"""Reads whole page pictures: PP-OCR says what is written, where, and how sure it is; PP-DocLayout says what each region is.
What neither says, how a word is set, is measured in the picture at the place of the word.
Lines of JSON: {"image": path} in, {"lines": [...], "regions": [...]} out."""
import json, sys
import cv2, numpy as np, torch
from PIL import Image
from rapidocr import ModelType, OCRVersion, RapidOCR
from transformers import AutoImageProcessor, AutoModelForObjectDetection

LAYOUT, REVISION = "PaddlePaddle/PP-DocLayoutV3_safetensors", "e4f489dc536556fc1be02b973ba06756e0d4a2ac"
DOWN = 23   # "vertical_text": the names of the model call it text too
SMALL = OCRVersion("PP-OCRv6"), ModelType("small")
reader = RapidOCR(params={"Global.log_level": "error", "Det.ocr_version": SMALL[0], "Det.model_type": SMALL[1], "Rec.ocr_version": SMALL[0], "Rec.model_type": SMALL[1]})
device = "cuda" if torch.cuda.is_available() else "cpu"
processor = AutoImageProcessor.from_pretrained(LAYOUT, revision=REVISION)
layout = AutoModelForObjectDetection.from_pretrained(LAYOUT, revision=REVISION).to(device).eval()


def look(picture, gray, box, runs_down=False):
    """How a word is set: how far its outlines lean, how thick its strokes are and how tall it stands (in pixels), and its colour."""
    x0, y0, x1, y1 = box
    part = gray[max(0, y0 - 1):y1 + 1, max(0, x0):x1]
    if part.size < 60 or int(part.max()) - int(part.min()) < 40:
        return {}
    light = part.astype(np.float32)
    across, down = cv2.Sobel(light, cv2.CV_32F, 1, 0, ksize=3), cv2.Sobel(light, cv2.CV_32F, 0, 1, ksize=3)
    strength = np.hypot(across, down)
    upright = (np.abs(down) < 0.45 * np.abs(across)) & (strength > 60)   # edges of the strokes that stand
    ink = (part.max() - light) / (int(part.max()) - int(part.min()))
    rise, run = np.gradient(ink)
    rows = np.flatnonzero((ink > 0.5).any(0 if runs_down else 1))   # how large it is, across its line
    colour = np.median(picture[max(0, y0 - 1):y1 + 1, max(0, x0):x1][ink > 0.8], axis=0)[::-1]
    return {
        "colour": [int(value) for value in colour], "lean": round(float((strength[upright] * down[upright] / across[upright]).sum() / strength[upright].sum()), 3) if upright.any() else 0,
        "stroke": round(float(2 * ink.sum() / max(1e-6, np.hypot(run, rise).sum())), 2), "height": int(rows[-1] - rows[0] + 1) if len(rows) else 0}


def recognise(picture, gray):
    found, lines = reader(picture, use_det=True, use_cls=False, use_rec=True, return_word_box=True, text_score=0.0), []
    for quad, text, score, words in zip(found.boxes if found.boxes is not None else [], found.txts or (), found.scores or (), found.word_results or ()):
        box = lambda q: [int(np.min(np.array(q)[:, 0])), int(np.min(np.array(q)[:, 1])), int(np.max(np.array(q)[:, 0])), int(np.max(np.array(q)[:, 1]))]
        x0, y0, x1, y1 = box(quad)
        down = len(text) > 1 and y1 - y0 > x1 - x0
        lines.append({**({"turned": True} if down else {}), "text": text, "score": round(float(score), 3), "box": box(quad), "words": [{"text": word, "score": round(float(sure), 3), "box": box(place), **look(picture, gray, box(place), down)} for word, sure, place in words or () if word.strip()]})
    return lines


def regions_of(picture):
    """What each part of a whole page is. The model tells words that stand down the page apart by a number, not by the name."""
    with torch.inference_mode():
        image = Image.fromarray(cv2.cvtColor(picture, cv2.COLOR_BGR2RGB))
        result = processor.post_process_object_detection(layout(**processor(images=image, return_tensors="pt").to(device)), target_sizes=[image.size[::-1]], threshold=0.5)[0]
    return [{"label": layout.config.id2label[label.item()], "score": round(score.item(), 3), "box": [int(value) for value in place.tolist()], **({"down": True} if label.item() == DOWN else {})}
            for label, score, place in zip(result["labels"], result["scores"], result["boxes"])]


def seen(picture):
    """All that is said of a whole page, and how well it is read the way it is held: a line that runs down it, where the layout model sees no such writing, lies on its side."""
    lines, regions = recognise(picture, cv2.cvtColor(picture, cv2.COLOR_BGR2GRAY)), regions_of(picture)
    down = any(region.get("down") for region in regions)
    held = sum(len(line["text"]) * line["score"] for line in lines if down or not line.get("turned"))
    return {"lines": lines, "regions": regions}, held / max(1, sum(len(line["text"]) for line in lines))


def read(path):
    picture = cv2.imread(path)
    page, best = seen(picture)
    if page["lines"] and best < 0.8:   # it may lie on its side or stand on its head
        for left in (1, 2, 3):
            other, quality = seen(np.ascontiguousarray(np.rot90(picture, left)))
            if quality > best:
                page, best = {**other, "turn": 4 - left}, quality   # quarter turns to the right that set it upright
    return page


print(json.dumps({"ready": True}), flush=True)
for request in sys.stdin:
    print(json.dumps(read(json.loads(request)["image"]), ensure_ascii=False), flush=True)
