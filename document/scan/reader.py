"""Reads whole page pictures: PP-OCR says what is written, where, and how sure it is; PP-DocLayout says what each region is;
Pix2Text reads the formulas as LaTeX.
What neither says, how a word is set, is measured in the picture at the place of the word.
Lines of JSON: {"image": path} in, {"lines": [...], "regions": [...]} out."""
import json, os, re, sys
from functools import cache
import cv2, numpy as np, onnxruntime, rapidocr, torch
from huggingface_hub import hf_hub_download
from PIL import Image
from rapidocr import ModelType, OCRVersion, RapidOCR
from tokenizers import Tokenizer
from transformers import AutoImageProcessor, AutoModelForObjectDetection

LAYOUT, REVISION = "PaddlePaddle/PP-DocLayoutV3_safetensors", "e4f489dc536556fc1be02b973ba06756e0d4a2ac"
IN_LINE, DOWN = 15, 23   # "inline_formula" and "vertical_text": the names of the model call them formula and text too
V6, MEDIUM = OCRVersion("PP-OCRv6"), ModelType("medium")
reader = RapidOCR(params={"Global.log_level": "error", "Det.ocr_version": V6, "Det.model_type": MEDIUM, "Rec.ocr_version": V6, "Rec.model_type": MEDIUM})
# That model reads Latin, Chinese and Japanese. What it is not sure of is tried with the readers of other scripts.
MODELS = os.path.join(os.path.dirname(rapidocr.__file__), "models")
SCRIPTS = [f"{name}_PP-OCRv5_rec_mobile.onnx" for name in ("arabic", "eslav", "cyrillic", "el", "korean", "th", "devanagari", "ta", "te")]
HEBREW = "Rivok/paddleocr-hebrew", "5086059bc0475771e86d2020d82710e634e44caa"
FORMULAS = "breezedeus/pix2text-mfr-1.5", "1cef9f0bdcd6a4c63df7de1311fb0894593340cc"
CONFIDENT, HIGH, WIDE = 0.85, 48, 320   # below that a line is unsure; the height and width of the picture those readers were taught with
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
    edge = np.hypot(np.diff(ink, axis=0)[:, :-1], np.diff(ink, axis=1)[:-1])   # (neighbours, not every other one: a hair line has two edges)
    rows = np.flatnonzero((ink > 0.5).any(0 if runs_down else 1))   # how large it is, across its line
    colour = np.median(picture[max(0, y0 - 1):y1 + 1, max(0, x0):x1][ink > 0.8], axis=0)[::-1]
    return {
        "colour": [int(value) for value in colour], "lean": round(float((strength[upright] * down[upright] / across[upright]).sum() / strength[upright].sum()), 3) if upright.any() else 0,
        "stroke": round(float(2 * ink.sum() / max(1e-6, edge.sum())), 2), "height": int(rows[-1] - rows[0] + 1) if len(rows) else 0}


def upright(picture, quad):
    """A line that runs at an angle, set straight: its picture, and where a point of the page is in it."""
    corners = np.array(quad, np.float32)
    width, height = int(np.linalg.norm(corners[1] - corners[0])), int(np.linalg.norm(corners[3] - corners[0]))
    turn = cv2.getPerspectiveTransform(corners, np.array([[0, 0], [width, 0], [width, height], [0, height]], np.float32))
    return cv2.warpPerspective(picture, turn, (width, height), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE), lambda points: cv2.perspectiveTransform(np.array([points], np.float32), turn)[0]


@cache
def script(name):
    """The reader of another script: its session and its letters. None when its model is not on this computer."""
    if name == "hebrew":
        letters = [line.rstrip("\n") for line in open(hf_hub_download(HEBREW[0], "charset_v2f.txt", revision=HEBREW[1]), encoding="utf-8")]
        return onnxruntime.InferenceSession(hf_hub_download(HEBREW[0], "server-v6/rec.onnx", revision=HEBREW[1]), providers=["CPUExecutionProvider"]), ["", *letters, " "]
    if not os.path.exists(os.path.join(MODELS, name)):
        return None
    session = onnxruntime.InferenceSession(os.path.join(MODELS, name), providers=["CPUExecutionProvider"])
    return session, ["", *session.get_modelmeta().custom_metadata_map["character"].splitlines(), " "]


def words_in(part):
    """Where the ink of a line stands together: [[from, to]], a gap as wide as a space between them."""
    gray = cv2.cvtColor(part, cv2.COLOR_BGR2GRAY)
    ink, groups = np.flatnonzero((gray < (int(gray.max()) + int(gray.min())) / 2).any(0)), []
    for x in ink.tolist():
        if groups and x - groups[-1][1] <= 0.16 * part.shape[0]:
            groups[-1][1] = x
        else:
            groups.append([x, x])
    return groups


def read_as(name, picture, box):
    """A line read by the reader of a script, in pieces no longer than it was taught with: its words as they are read, each with how sure it is and its box."""
    session, letters = script(name)
    x0, y0, x1, y1 = max(0, box[0]), max(0, box[1]), box[2], box[3]
    part, pieces = picture[y0:y1, x0:x1], []
    if part.size == 0:
        return []
    for word in words_in(part):
        if pieces and (word[1] - pieces[-1][0][0]) * HIGH <= WIDE * part.shape[0]:
            pieces[-1].append(word)
        else:
            pieces.append([word])
    right_to_left, read = name == "hebrew" or name.startswith("arabic"), []
    for piece in reversed(pieces) if right_to_left else pieces:
        cut = part[:, max(0, piece[0][0] - 3):piece[-1][1] + 4]
        width = max(16, round(HIGH * cut.shape[1] / cut.shape[0]))
        image = np.zeros((1, 3, HIGH, width if name == "hebrew" else max(WIDE, width)), np.float32)
        image[0, :, :, :width] = (cv2.resize(cut, (width, HIGH)).astype(np.float32) / 127.5 - 1).transpose(2, 0, 1)
        steps = session.run(None, {session.get_inputs()[0].name: image})[0][0]
        best, sure = steps.argmax(1), steps.max(1)
        kept = [i for i in range(len(best)) if best[i] and (i == 0 or best[i] != best[i - 1])]
        text = "".join(letters[best[i]] for i in kept)
        if name.startswith("arabic"):   # it writes what it sees from the left; numbers and Latin words run that way anyway
            text = re.sub(r"[0-9\u0660-\u0669A-Za-z][0-9\u0660-\u0669A-Za-z.,:/-]*(?<=[0-9\u0660-\u0669A-Za-z])|[0-9\u0660-\u0669A-Za-z]", lambda run: run[0][::-1], text[::-1].translate(str.maketrans("()[]", ")(][")))
        said, places = text.split(), list(reversed(piece)) if right_to_left else piece
        if not said:
            continue
        if len(said) != len(places):   # the spaces it wrote are not the gaps that are seen: each word takes its share of the piece
            total, at, places = sum(len(word) + 1 for word in said) - 1, 0, []
            for word in said:
                from_, to = at / total, (at + len(word)) / total
                at += len(word) + 1
                long = piece[-1][1] - piece[0][0]
                places.append([round(piece[-1][1] - to * long), round(piece[-1][1] - from_ * long)] if right_to_left else [round(piece[0][0] + from_ * long), round(piece[0][0] + to * long)])
        certain = float(np.mean([sure[i] for i in kept]))
        read += [(word, certain, [x0 + place[0], y0, x0 + place[1] + 1, y1]) for word, place in zip(said, places)]
    return read


def in_other_scripts(picture, unsure):
    """The lines the main reader is not sure of, read by the one other reader that is surest of them all: {index: (words, score)}."""
    score = lambda words: sum(len(word) * sure for word, sure, _ in words) / max(1, sum(len(word) for word, _, _ in words))
    names = [name for name in ("hebrew", *SCRIPTS) if script(name)]
    longest = sorted(unsure, key=lambda at: unsure[at][0][0] - unsure[at][0][2])[:4]
    tried = {name: sum(score(read_as(name, picture, unsure[at][0])) for at in longest) / len(longest) for name in names}
    best = max(tried, key=tried.get)
    if tried[best] < CONFIDENT:
        return best, {}
    read = {at: read_as(best, picture, box) for at, (box, _) in unsure.items()}
    return best, {at: (words, score(words)) for at, words in read.items() if words and score(words) > unsure[at][1]}


def recognise(picture, gray):
    found, lines = reader(picture, use_det=True, use_cls=False, use_rec=True, return_word_box=True, text_score=0.0), []
    for quad, text, score, words in zip(found.boxes if found.boxes is not None else [], found.txts or (), found.scores or (), found.word_results or ()):
        box = lambda q: [int(np.min(np.array(q)[:, 0])), int(np.min(np.array(q)[:, 1])), int(np.max(np.array(q)[:, 0])), int(np.max(np.array(q)[:, 1]))]
        side = lambda a, b: float(np.hypot(*(np.array(quad[b]) - np.array(quad[a]))))
        down = len(text) > 1 and side(0, 3) > side(0, 1)
        across, along = np.array(quad[1], float) - np.array(quad[0], float)
        turn = 0.0 if down else float(np.arctan2(along, across))
        # Its words are measured along the line, not along the page.
        sheet, grays, place_of = (picture, gray, lambda points: points) if abs(turn) < 0.01 else (lambda own, to: (own, cv2.cvtColor(own, cv2.COLOR_BGR2GRAY), to))(*upright(picture, quad))
        lines.append({**({"turned": True} if down else {}), "text": text, "score": round(float(score), 3), "box": box(quad), "turn": round(turn, 4), "words": [{"text": word, "score": round(float(sure), 3), "box": box(place), **look(sheet, grays, box(place_of(place)), down)} for word, sure, place in words or () if word.strip()]})
    # Lines in which it recognised nothing at all are not among its answers.
    corners = lambda quad: [int(np.min(quad[:, 0])), int(np.min(quad[:, 1])), int(np.max(quad[:, 0])), int(np.max(quad[:, 1]))]
    places = reader(picture, use_det=True, use_cls=False, use_rec=False).boxes if sum(line["score"] < CONFIDENT for line in lines) >= len(lines) / 2 else None
    seen_ = {tuple(line["box"]) for line in lines}
    lines += [{"text": "", "score": 0.0, "box": box, "turn": 0.0, "words": []} for box in map(corners, map(np.array, places if places is not None else [])) if tuple(box) not in seen_]
    unsure = {at: (line["box"], line["score"]) for at, line in enumerate(lines) if line["score"] < CONFIDENT and not line.get("turned") and abs(line["turn"]) < 0.05}
    if unsure:
        name, better = in_other_scripts(picture, unsure)
        for at, (words, sure) in better.items():
            lines[at] = {**lines[at], **({"rtl": True} if name == "hebrew" or name.startswith("arabic") else {}), "text": " ".join(word for word, _, _ in words), "score": round(sure, 3),
                         "words": [{"text": word, "score": round(certain, 3), "box": box, **look(picture, gray, box)} for word, certain, box in words]}
    return [line for line in lines if line["text"]]


@cache
def formula_reader():
    file = lambda name: hf_hub_download(FORMULAS[0], name, revision=FORMULAS[1])
    encoder, decoder = (onnxruntime.InferenceSession(file(name), providers=["CPUExecutionProvider"]) for name in ("encoder_model.onnx", "decoder_model.onnx"))
    return AutoImageProcessor.from_pretrained(FORMULAS[0], revision=FORMULAS[1]), encoder, decoder, Tokenizer.from_file(file("tokenizer.json"))


def latex_of(cuts):
    """Pictures of formulas as LaTeX, each with how sure the reader is; nothing for one it does not come to the end of."""
    look_, encoder, decoder, tokenizer = formula_reader()
    hidden = encoder.run(None, {"pixel_values": look_(images=[Image.fromarray(cv2.cvtColor(cut, cv2.COLOR_BGR2RGB)) for cut in cuts], return_tensors="np").pixel_values.astype(np.float32)})[0]
    ids, sure, ended = np.ones((len(cuts), 1), np.int64), [[] for _ in cuts], np.zeros(len(cuts), bool)
    for _ in range(256):
        steps = decoder.run(["logits"], {"input_ids": ids, "encoder_hidden_states": hidden})[0][:, -1]
        steps = np.exp(steps - steps.max(1, keepdims=True))
        chosen = np.where(ended, 2, steps.argmax(1))
        for i in np.flatnonzero(~ended):
            sure[i].append(float(steps[i].max() / steps[i].sum()))
        ended |= chosen == 2
        ids = np.concatenate([ids, chosen[:, None]], 1)
        if ended.all():
            break
    return [(tokenizer.decode([int(token) for token in row if token > 2]).strip(), round(float(np.mean(sure[i])), 3)) if ended[i] else (None, 0) for i, row in enumerate(ids)]


def regions_of(picture):
    """What each part of a whole page is. The model tells words that stand down the page apart by a number, not by the name."""
    with torch.inference_mode():
        image = Image.fromarray(cv2.cvtColor(picture, cv2.COLOR_BGR2RGB))
        result = processor.post_process_object_detection(layout(**processor(images=image, return_tensors="pt").to(device)), target_sizes=[image.size[::-1]], threshold=0.5)[0]
    return [{"label": layout.config.id2label[label.item()], "score": round(score.item(), 3), "box": [int(value) for value in place.tolist()], **({"down": True} if label.item() == DOWN else {}), **({"inline": True} if label.item() == IN_LINE else {})}
            for label, score, place in zip(result["labels"], result["scores"], result["boxes"])]


def seen(picture):
    """All that is said of a whole page, and how well it is read the way it is held: a line that runs down it, where the layout model sees no such writing, lies on its side."""
    lines, regions = recognise(picture, cv2.cvtColor(picture, cv2.COLOR_BGR2GRAY)), regions_of(picture)
    down = any(region.get("down") for region in regions)
    held = sum(len(line["text"]) * line["score"] for line in lines if down or not line.get("turned"))
    return {"lines": lines, "regions": regions}, held / max(1, sum(len(line["text"]) for line in lines))


def read(path):
    picture = cv2.imread(path)
    (page, best), upright_ = seen(picture), picture
    if page["lines"] and best < 0.8:   # it may lie on its side or stand on its head
        for left in (1, 2, 3):
            other, quality = seen(np.ascontiguousarray(np.rot90(picture, left)))
            if quality > best:
                page, best, upright_ = {**other, "turn": 4 - left}, quality, np.ascontiguousarray(np.rot90(picture, left))   # quarter turns to the right that set it upright
    formulas = [region for region in page["regions"] if region["label"] == "formula" and region["box"][2] - region["box"][0] > 4 and region["box"][3] - region["box"][1] > 4]
    for at in range(0, len(formulas), 8):
        some = formulas[at:at + 8]
        for region, (latex, sure) in zip(some, latex_of([upright_[max(0, y0 - 4):y1 + 4, max(0, x0 - 4):x1 + 4] for x0, y0, x1, y1 in (one["box"] for one in some)])):
            if latex:
                region.update(latex=latex, sure=sure)
    return page


print(json.dumps({"ready": True}), flush=True)
for request in sys.stdin:
    print(json.dumps(read(json.loads(request)["image"]), ensure_ascii=False), flush=True)
