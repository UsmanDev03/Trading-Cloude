/** Wilder ADX. Returns NaN until enough bars exist (first value at index 2n-1). Causal: value[i] uses bars <= i only. */
export function adxS(h: number[], l: number[], c: number[], n = 14): number[] {
  const len = h.length;
  const out = new Array<number>(len).fill(NaN);
  if (len < 2 * n) return out;
  let trS = 0, pS = 0, mS = 0;
  const dx: number[] = new Array(len).fill(NaN);
  const calc = (i: number) => {
    const up = h[i] - h[i - 1], dn = l[i - 1] - l[i];
    return {
      tr: Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1])),
      p: up > dn && up > 0 ? up : 0,
      m: dn > up && dn > 0 ? dn : 0,
    };
  };
  for (let i = 1; i <= n; i++) {
    const x = calc(i);
    trS += x.tr; pS += x.p; mS += x.m;
  }
  const dxOf = () => {
    const pdi = trS ? (100 * pS) / trS : 0, mdi = trS ? (100 * mS) / trS : 0;
    return pdi + mdi ? (100 * Math.abs(pdi - mdi)) / (pdi + mdi) : 0;
  };
  dx[n] = dxOf();
  for (let i = n + 1; i < len; i++) {
    const x = calc(i);
    trS = trS - trS / n + x.tr;
    pS = pS - pS / n + x.p;
    mS = mS - mS / n + x.m;
    dx[i] = dxOf();
  }
  let a = 0;
  for (let i = n; i <= 2 * n - 1; i++) a += dx[i];
  a /= n;
  out[2 * n - 1] = a;
  for (let i = 2 * n; i < len; i++) {
    a = (a * (n - 1) + dx[i]) / n;
    out[i] = a;
  }
  return out;
}
