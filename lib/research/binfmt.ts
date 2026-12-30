import type { Candle } from "@/lib/smc/types";

/* Compact candle cache: 8-byte header + 6 little-endian float64 per candle (t,o,h,l,c,v) = 48 bytes. */
const MAGIC = 0x31434d53; // "SMC1"

export function encodeCandles(C: Candle[]): Uint8Array {
  const buf = new ArrayBuffer(8 + C.length * 48);
  const dv = new DataView(buf);
  dv.setUint32(0, MAGIC, true);
  dv.setUint32(4, C.length, true);
  let o = 8;
  for (const c of C) {
    dv.setFloat64(o, c.t, true);
    dv.setFloat64(o + 8, c.o, true);
    dv.setFloat64(o + 16, c.h, true);
    dv.setFloat64(o + 24, c.l, true);
    dv.setFloat64(o + 32, c.c, true);
    dv.setFloat64(o + 40, c.v, true);
    o += 48;
  }
  return new Uint8Array(buf);
}

export function decodeCandles(bytes: Uint8Array): Candle[] {
  if (bytes.byteLength < 8) throw new Error("candle file too short");
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== MAGIC) throw new Error("not a candle cache file (bad magic)");
  const n = dv.getUint32(4, true);
  if (bytes.byteLength !== 8 + n * 48) throw new Error("candle file is truncated or corrupt");
  const out: Candle[] = new Array(n);
  let o = 8;
  for (let i = 0; i < n; i++) {
    out[i] = {
      t: dv.getFloat64(o, true), o: dv.getFloat64(o + 8, true), h: dv.getFloat64(o + 16, true),
      l: dv.getFloat64(o + 24, true), c: dv.getFloat64(o + 32, true), v: dv.getFloat64(o + 40, true),
    };
    o += 48;
  }
  return out;
}
