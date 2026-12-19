export function emaS(a: number[], p: number): number[] {
  const k = 2 / (p + 1);
  let e = a[0];
  const o = [e];
  for (let i = 1; i < a.length; i++) {
    e = a[i] * k + e * (1 - k);
    o.push(e);
  }
  return o;
}

export function rsiS(c: number[], p: number): number[] {
  const o = new Array(c.length).fill(50);
  let g = 0,
    l = 0,
    i,
    d;
  for (i = 1; i <= p; i++) {
    d = c[i] - c[i - 1];
    if (d > 0) g += d;
    else l -= d;
  }
  g /= p;
  l /= p;
  o[p] = l ? 100 - 100 / (1 + g / l) : 100;
  for (i = p + 1; i < c.length; i++) {
    d = c[i] - c[i - 1];
    g = (g * (p - 1) + (d > 0 ? d : 0)) / p;
    l = (l * (p - 1) + (d < 0 ? -d : 0)) / p;
    o[i] = l ? 100 - 100 / (1 + g / l) : 100;
  }
  return o;
}

export function atrS(
  C: { h: number; l: number; c: number }[],
  p: number,
): number[] {
  const o = new Array(C.length).fill(0);
  let a = 0,
    i,
    t;
  for (i = 1; i < C.length; i++) {
    t = Math.max(
      C[i].h - C[i].l,
      Math.abs(C[i].h - C[i - 1].c),
      Math.abs(C[i].l - C[i - 1].c),
    );
    if (i <= p) {
      a += t;
      if (i === p) {
        a /= p;
        o[i] = a;
      }
    } else {
      a = (a * (p - 1) + t) / p;
      o[i] = a;
    }
  }
  return o;
}
