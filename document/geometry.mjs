// Boxes are { x0, y0, x1, y1 } in page units with the origin at the top left.

export function apply(m, box) {
    const xs = [], ys = [];
    for (const [x, y] of [[box.x0, box.y0], [box.x1, box.y0], [box.x0, box.y1], [box.x1, box.y1]]) {
        xs.push(m[0] * x + m[2] * y + m[4]);
        ys.push(m[1] * x + m[3] * y + m[5]);
    }
    return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}
export const multiply = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];

export function median(values) {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted.length ? sorted[sorted.length >> 1] : 0;
}

/** The size of a word's type, from how tall it is printed and which letters it has: "axe" stands lower than "Edge" in the same type. */
export function typeSize({ text, height = 0, size: said }) {
    if (said) return said;   // the file says it
    if (!height || !/[\p{L}\p{N}]/u.test(text)) return 0;
    if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(text)) return height / 0.88;
    return height / ((/[\p{Lu}\p{N}bdfhiklt\u05dc]/u.test(text) ? 0.7 : 0.47) + (/[gjpqyçşğ\u05da\u05df\u05e3\u05e5\u05e7,;()[\]{}]/u.test(text) ? 0.21 : 0));
}
