// Minimal BIP-340 Schnorr over secp256k1 for the token-free login.
// Used only to sign one login challenge with a throwaway in-memory key.
// Not constant-time; acceptable because the key lives for minutes and only
// ever signs a server challenge. No dependencies (the plugin must be one file).

const P = 2n ** 256n - 2n ** 32n - 977n;
const N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141n;
const G: Point = [0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798n, 0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8n];
type Point = [bigint, bigint] | null;

const mod = (a: bigint, m = P) => ((a % m) + m) % m;
function pow(b: bigint, e: bigint, m = P) { let r = 1n; b = mod(b, m); while (e > 0n) { if (e & 1n) r = r * b % m; b = b * b % m; e >>= 1n; } return r; }
const inv = (a: bigint) => pow(a, P - 2n);
type J = [bigint, bigint, bigint] | null;
// Jacobian coordinates: one inversion per scalar multiplication.
function jdbl(p: J): J { if (!p) return null; const [X, Y, Z] = p; if (Y === 0n) return null;
  const YY = Y * Y % P, S = 4n * X * YY % P, M = 3n * X * X % P;
  const X3 = mod(M * M - 2n * S); return [X3, mod(M * (S - X3) - 8n * YY * YY), 2n * Y * Z % P]; }
function jadd(p: J, q: J): J { if (!p) return q; if (!q) return p;
  const [X1, Y1, Z1] = p, [X2, Y2, Z2] = q;
  const Z1Z1 = Z1 * Z1 % P, Z2Z2 = Z2 * Z2 % P;
  const U1 = X1 * Z2Z2 % P, U2 = X2 * Z1Z1 % P, S1 = Y1 * Z2 % P * Z2Z2 % P, S2 = Y2 * Z1 % P * Z1Z1 % P;
  if (U1 === U2) return S1 === S2 ? jdbl(p) : null;
  const H = mod(U2 - U1), R = mod(S2 - S1), HH = H * H % P, HHH = H * HH % P, V = U1 * HH % P;
  const X3 = mod(R * R - HHH - 2n * V); return [X3, mod(R * (V - X3) - S1 * HHH), Z1 * Z2 % P * H % P]; }
function toAffine(p: J): Point { if (!p) return null; const zi = inv(p[2]), zi2 = zi * zi % P; return [p[0] * zi2 % P, p[1] * zi2 % P * zi % P]; }
function add(p: Point, q: Point): Point { return toAffine(jadd(p && [p[0], p[1], 1n], q && [q[0], q[1], 1n])); }
function mul(k: bigint, p: Point): Point { let r: J = null, a: J = p && [p[0], p[1], 1n]; while (k > 0n) { if (k & 1n) r = jadd(r, a); a = jdbl(a); k >>= 1n; } return toAffine(r); }

export function toHex(b: Uint8Array) { return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(""); }
function fromHex(h: string) { const out = new Uint8Array(h.length / 2); for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16); return out; }
const int = (b: Uint8Array) => BigInt("0x" + toHex(b));
const bytes32 = (n: bigint) => fromHex(n.toString(16).padStart(64, "0"));
function concat(...parts: Uint8Array[]) { const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; }

export async function sha256(data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", data as unknown as ArrayBuffer));
}
async function tagged(tag: string, ...parts: Uint8Array[]) {
  const th = await sha256(new TextEncoder().encode(tag));
  return sha256(concat(th, th, ...parts));
}

export type KeyPair = { secret: bigint; pubkey: string };

export function generateKey(): KeyPair {
  for (;;) {
    const d = int(crypto.getRandomValues(new Uint8Array(32)));
    if (d === 0n || d >= N) continue;
    const pt = mul(d, G)!;
    return { secret: d, pubkey: toHex(bytes32(pt[0])) };
  }
}

export async function sign(key: KeyPair, msg: Uint8Array): Promise<string> {
  const Pt = mul(key.secret, G)!;
  const d = Pt[1] % 2n === 0n ? key.secret : N - key.secret;
  const px = bytes32(Pt[0]);
  const aux = crypto.getRandomValues(new Uint8Array(32));
  const t = bytes32(d ^ int(await tagged("BIP0340/aux", aux)));
  const k0 = mod(int(await tagged("BIP0340/nonce", t, px, msg)), N);
  if (k0 === 0n) throw new Error("bad nonce");
  const R = mul(k0, G)!;
  const k = R[1] % 2n === 0n ? k0 : N - k0;
  const rx = bytes32(R[0]);
  const e = mod(int(await tagged("BIP0340/challenge", rx, px, msg)), N);
  return toHex(concat(rx, bytes32(mod(k + e * d, N))));
}
