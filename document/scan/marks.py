"""What can be measured on the picture of a page: how its words are set, what is printed in one piece, and which of the regions
the layout model proposes hold what is printed."""
import cv2, numpy as np


def look(picture, gray, box, runs_down=False):
    """How a word is set: how far its outlines lean, how thick its strokes are and how tall it stands (in pixels), and its colour."""
    x0, y0, x1, y1 = box
    part = gray[max(0, y0 - 1):y1 + 1, max(0, x0):x1]
    if part.size < 60 or int(part.max()) - int(part.min()) < 40:
        return {}
    if np.median(np.concatenate([part[0], part[-1], part[:, 0], part[:, -1]])) < (int(part.max()) + int(part.min())) / 2:   # what is around a word is its ground: here the letters are the light ones
        part = 255 - part
    light = part.astype(np.float32)
    across, down = cv2.Sobel(light, cv2.CV_32F, 1, 0, ksize=3), cv2.Sobel(light, cv2.CV_32F, 0, 1, ksize=3)
    strength = np.hypot(across, down)
    upright = (np.abs(down) < 0.45 * np.abs(across)) & (strength > 60)   # edges of the strokes that stand
    ink = (part.max() - light) / (int(part.max()) - int(part.min()))
    edge = np.hypot(np.diff(ink, axis=0)[:, :-1], np.diff(ink, axis=1)[:-1])   # (neighbours, not every other one: a hair line has two edges)
    rows = np.flatnonzero((ink > 0.5).any(0 if runs_down else 1))   # how large it is, across its line
    bands = np.split(rows, np.flatnonzero(np.diff(rows) > 1) + 1)
    if len(bands) > 1:   # what reaches in from the line above or below, apart from the word itself, is not its own
        word, last = max(bands, key=len), ink.shape[1 if runs_down else 0] - 1
        rows = np.concatenate([band for band in bands if band is word or band[0] > 0 and band[-1] < last])
    colour = np.median(picture[max(0, y0 - 1):y1 + 1, max(0, x0):x1][ink > 0.8], axis=0)[::-1]
    return {
        "colour": [int(value) for value in colour], "lean": round(float((strength[upright] * down[upright] / across[upright]).sum() / strength[upright].sum()), 3) if upright.any() else 0,
        "stroke": round(float(2 * ink.sum() / max(1e-6, edge.sum())), 2), "height": int(rows[-1] - rows[0] + 1) if len(rows) else 0}


def holds(box, other):
    """Whether the middle of `other` lies in `box`."""
    x, y = (other[0] + other[2]) / 2, (other[1] + other[3]) / 2
    return box[0] <= x <= box[2] and box[1] <= y <= box[3]


def printed(gray):
    """Where something is printed, and where the paper shows."""
    return gray < (int(gray.max()) + int(gray.min())) / 2


def pieces_of(gray):
    """What is printed in one piece (a letter, a drawn line, a frame): the left, top, width, height and ink of each."""
    return cv2.connectedComponentsWithStats(printed(gray).astype(np.uint8))[2][1:]


PICTURES = {"image", "chart"}


def frames_round(boxes, dark, pieces):
    """The ink of the plain frames drawn round these boxes: pieces about them with nothing in their own middle."""
    marks, ink = cv2.connectedComponents(dark.astype(np.uint8))[1], 0
    for at, (left, top, wide, high, own) in enumerate(pieces.tolist(), 1):
        if any(wide >= box[2] - box[0] and high >= box[3] - box[1] and holds([left, top, left + wide, top + high], box) for box in boxes):
            middle = marks[top + high // 4:top + high - high // 4, left + wide // 4:left + wide - wide // 4]
            ink += own if not (middle == at).any() else 0
    return ink


def placed(found, picture, pieces):
    """The regions that stand, of all the model proposes.
    Nothing it says is dropped for being unsure: the surest region takes its place first, and one it is less sure of stands where most of what is printed is still free.
    Formulas within a line lie in the regions of the text, so they only make way for each other.
    A picture is no second name for the words on it, or for a part of it: it takes their place if, as sure as the model is of each, it tells more of what is printed there.
    A plain frame round words is no picture."""
    # What is printed in one piece belongs to the region its middle lies in.
    kept = []
    x, y, ink, free = pieces[:, 0] + pieces[:, 2] / 2, pieces[:, 1] + pieces[:, 3] / 2, pieces[:, 4], np.ones(len(pieces), bool)
    within = lambda box: (x >= box[0]) & (x <= box[2]) & (y >= box[1]) & (y <= box[3])
    dark = printed(cv2.cvtColor(picture, cv2.COLOR_BGR2GRAY))
    said = lambda region: region["score"] * dark[region["box"][1]:region["box"][3], region["box"][0]:region["box"][2]].sum()
    for one in sorted(found, key=lambda region: -region["score"]):
        rivals = [other for other in kept if one.get("inline") == other.get("inline") and (holds(one["box"], other["box"]) or holds(other["box"], one["box"]))]
        if rivals:
            if one["label"] not in PICTURES or not all(holds(one["box"], other["box"]) for other in rivals) or said(one) - one["score"] * frames_round([other["box"] for other in rivals], dark, pieces) <= sum(map(said, rivals)):
                continue
            kept = [other for other in kept if not any(other is rival for rival in rivals)]
            free &= ~within(one["box"])
        elif not one.get("inline"):
            own = within(one["box"])
            if ink[own & free].sum() <= ink[own].sum() / 2:
                continue
            free &= ~own
        kept.append(one)
    return [one for one in found if any(one is other for other in kept)]
