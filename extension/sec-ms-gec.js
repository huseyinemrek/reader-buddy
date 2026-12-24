// Sec-MS-GEC v2 token generator ported from edge-tts 7.3.1 (drm.py) for direct Edge Read Aloud requests.
const WIN_EPOCH = 11644473600n;
const S_TO_NS = 1000000000n;
export const TRUSTED_CLIENT_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
export const SEC_MS_GEC_VERSION = '2-143.0.3650.75';

const encoder = new TextEncoder();
const _SHA256_INITIAL = [0x6A09E667, 0xBB67AE85, 0x3C6EF372, 0xA54FF53A, 0x510E527F, 0x9B05688C, 0x1F83D9AB, 0x5BE0CD19];
const _SHA256_STATE = [0xFD9FBEA2, 0x91243CE7, 0xBE499094, 0xCD2E1E0A, 0x6C006F49, 0x04BD35AB, 0xFEB0A7E4, 0x03EFFBD2];
const _SHA256_SCHEDULE = [0xEB24BF9E, 0x1558691F, 0xA0C09EE2, 0x0CFA32BA, 0xA622EE8C, 0xD1DD9491, 0xC0DD25A0, 0xF9E70AB6, 0xF0C31573, 0x7058CE4E, 0x7188E606, 0x00E5AB33, 0xD258B060, 0x72766564];
const _SHA256_K = [
    0x428A2F98, 0x71374491, 0xB5C0FBCF, 0xE9B5DBA5, 0x3956C25B, 0x59F111F1, 0x923F82A4, 0xAB1C5ED5,
    0xD807AA98, 0x12835B01, 0x243185BE, 0x550C7DC3, 0x72BE5D74, 0x80DEB1FE, 0x9BDC06A7, 0xC19BF174,
    0xE49B69C1, 0xEFBE4786, 0x0FC19DC6, 0x240CA1CC, 0x2DE92C6F, 0x4A7484AA, 0x5CB0A9DC, 0x76F988DA,
    0x983E5152, 0xA831C66D, 0xB00327C8, 0xBF597FC7, 0xC6E00BF3, 0xD5A79147, 0x06CA6351, 0x14292967,
    0x27B70A85, 0x2E1B2138, 0x4D2C6DFC, 0x53380D13, 0x650A7354, 0x766A0ABB, 0x81C2C92E, 0x92722C85,
    0xA2BFE8A1, 0xA81A664B, 0xC24B8B70, 0xC76C51A3, 0xD192E819, 0xD6990624, 0xF40E3585, 0x106AA070,
    0x19A4C116, 0x1E376C08, 0x2748774C, 0x34B0BCB5, 0x391C0CB3, 0x4ED8AA4A, 0x5B9CCA4F, 0x682E6FF3,
    0x748F82EE, 0x78A5636F, 0x84C87814, 0x8CC70208, 0x90BEFFFA, 0xA4506CEB, 0xBEF9A3F7, 0xC67178F2
];
const _SHA256_BLOCK_K = [..._SHA256_K.slice(0, 14), 0xC9DC06A7, ..._SHA256_K.slice(15)];
const _CS64_COEFFICIENTS = [
    [0xE82E91B1, 0xB32700D0], [0x44DE24C6, 0x88DFF51D], [0x3BEB65BC, 0x29514038], [0xC89C5933, 0xB328CBDF],
    [0x8D1EC211, 0xD405B4D5], [0x314EF5D5, 0x26E55F3C], [0xE92491B1, 0x607801C6], [0xF0A5B9D5, 0x82B2C1FB],
    [0x06064CF3, 0xFA51A3DA], [0xDA79FA60, 0x207CC464], [0xBED20560, 0x3C3C74F3], [0x89F9C9F8, 0xD2D14B61],
    [0x35FA38C6, 0xBB04A2C1], [0xCB49E3C6, 0xC5626167]
];

const u32 = n => Number(BigInt(n) & 0xFFFFFFFFn);
const rol16 = v => u32((v << 16) | (v >>> 16));
const sigma0 = v => u32((v >>> 7) ^ (v << 25) ^ (v >>> 18) ^ (v << 14) ^ (v >>> 3));
const sigma1 = v => u32((v >>> 17) ^ (v << 15) ^ (v >>> 19) ^ (v << 13) ^ (v >>> 10));

function sha256Rounds(state, words, firstRound = 0) {
    let [a, b, c, d, e, f, g, h] = state;
    const constants = firstRound === 14 ? _SHA256_BLOCK_K : _SHA256_K;
    for (let i = firstRound; i < 64; i++) {
        const s1 = u32((e >>> 6) ^ (e << 26) ^ (e >>> 11) ^ (e << 21) ^ (e >>> 25) ^ (e << 7));
        const ch = u32((e & f) ^ ((~e) & g));
        const t1 = u32(h + s1 + ch + constants[i] + words[i]);
        const s0 = u32((a >>> 2) ^ (a << 30) ^ (a >>> 13) ^ (a << 19) ^ (a >>> 22) ^ (a << 10));
        const maj = u32((a & b) ^ (a & c) ^ (b & c));
        const t2 = u32(s0 + maj);
        h = g; g = f; f = e; e = u32(d + t1); d = c; c = b; b = a; a = u32(t1 + t2);
    }
    return [a, b, c, d, e, f, g, h];
}

function expandSchedule(words, first = 16) {
    for (let i = first; i < 64; i++) words.push(u32(sigma1(words[i - 2]) + words[i - 7] + sigma0(words[i - 15]) + words[i - 16]));
}

function sha256Digest(data) {
    const wordsInit = new Array(14).fill(0);
    wordsInit.push((data[0] << 16) | (data[1] << 8) | data[2], (data[3] << 24) | (data[4] << 16) | (data[5] << 8) | data[6]);
    for (let i = 16; i < 30; i++) {
        let val = _SHA256_SCHEDULE[i - 16];
        if (i - 2 >= 14) val += i === 16 ? (sigma1(wordsInit[i - 2]) ^ 0x000B92C0) : sigma1(wordsInit[i - 2]);
        if (i - 7 >= 14) val += wordsInit[i - 7];
        if (i - 15 >= 14) val += i === 29 ? (sigma0(wordsInit[i - 15]) ^ 0x059C0B80) : sigma0(wordsInit[i - 15]);
        wordsInit.push(u32(val));
    }
    wordsInit.push(u32(sigma1(wordsInit[28]) + wordsInit[23] + sigma0(wordsInit[15]) + wordsInit[14] + 0xC9DC06A7 - _SHA256_K[14]));
    expandSchedule(wordsInit, 31);
    const working0 = sha256Rounds(_SHA256_STATE, wordsInit, 14);
    let state = _SHA256_INITIAL.map((x, idx) => u32(x + working0[idx]));

    const length = 57 + data.length;
    const totalPad = ((55 - length) % 64 + 64) % 64;
    const padded = new Uint8Array(data.length - 7 + 1 + totalPad + 8);
    padded.set(data.subarray(7), 0);
    padded[data.length - 7] = 0x80;
    const view = new DataView(padded.buffer);
    view.setBigUint64(padded.length - 8, BigInt(length * 8), false);
    for (let offset = 0; offset < padded.length; offset += 64) {
        const words = Array.from({ length: 16 }, (_, i) => view.getUint32(offset + i * 4, false));
        expandSchedule(words);
        const working = sha256Rounds(state, words);
        state = state.map((x, idx) => u32(x + working[idx]));
    }
    const out = new Uint8Array(32);
    const outView = new DataView(out.buffer);
    state.forEach((val, idx) => outView.setUint32(idx * 4, val, false));
    return out;
}

function cs64Digest(data, digest) {
    const dView = new DataView(digest.buffer);
    const keyA = dView.getUint32(0, true) | 1, keyB = dView.getUint32(4, true) | 1;
    const factors = [u32(Math.imul(keyA, 0x82893933)), u32(Math.imul(keyB, 0x82893933))];
    const terms = _CS64_COEFFICIENTS.map(([c], idx) => u32(Math.imul(c, factors[idx % 2])));
    const offsets = _CS64_COEFFICIENTS.map(([, o]) => o);
    const padLen = (4 - ((data.length + 1) % 4)) % 4;
    const full = new Uint8Array(1 + data.length + padLen);
    full.set(data, 1);
    const fullView = new DataView(full.buffer);
    const words = Array.from({ length: full.length / 4 }, (_, i) => fullView.getUint32(i * 4, true));
    if (words.length % 2) words.push(0);
    words.forEach((w, i) => {
        let term = u32(Math.imul(w, i % 2 === 0 ? keyA : keyB));
        let offset = u32(Math.imul(rol16(w), i % 2 === 0 ? 0xEF0569FB : 0xC31713DB));
        if (i === 0) { term = u32(term + Math.imul(0xF2F90B1A, factors[0])); offset = u32(offset + 0x0B1A0000); }
        terms.push(term); offsets.push(offset);
    });
    let swapAcc = 0, swapLast = 0, state = 0, acc = 0;
    for (let i = 0; i < terms.length; i += 2) {
        const x = terms[i], y = terms[i + 1];
        let q = u32(Math.imul(rol16(u32(offsets[i] + x)), 0x76F50F34));
        swapAcc = u32(swapAcc + Math.imul(rol16(q), 0xC3EFEA97) + q);
        q = u32(Math.imul(rol16(u32(offsets[i + 1] + y)), 0x1881CE3C));
        swapLast = u32(Math.imul(rol16(q), 0x35BD1EC9) + q);
        swapAcc = u32(swapAcc + swapLast);
        state = u32(Math.imul(state, keyA) + x);
        for (const mult of [0xCF98B111, 0x87085B9F, 0x12CEB96D, 0x257E1D83]) state = u32(Math.imul(rol16(state), mult));
        acc = u32(acc + state);
        let u = u32(Math.imul(state, keyB) + y);
        for (const mult of [0xA27416F5, 0xD38396FF, 0x7C932B89]) u = u32(Math.imul(rol16(u), mult));
        state = u32(Math.imul(rol16(u), 0xBFA49F69));
        acc = u32(acc + state);
    }
    return [u32(swapLast ^ state), u32(swapAcc ^ acc)];
}

const hex2 = b => b.toString(16).padStart(2, '0').toUpperCase();
export function generateSecMsGec(timestamp = Date.now() / 1000) {
    let ticks = BigInt(Math.floor(timestamp)) + WIN_EPOCH;
    ticks = (ticks - (ticks % 300n)) * (S_TO_NS / 100n);
    const bytes = encoder.encode(`${ticks}${TRUSTED_CLIENT_TOKEN}`);
    const digest = sha256Digest(bytes), [c1, c2] = cs64Digest(bytes, digest), csBuf = new Uint8Array(8);
    new DataView(csBuf.buffer).setUint32(0, c1, true);
    new DataView(csBuf.buffer).setUint32(4, c2, true);
    return `${Array.from(csBuf, hex2).join('')}-${Array.from(digest, hex2).join('')}`;
}
