const enc = new TextEncoder();

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function base64ToBytes(b64: string): Uint8Array {
  const clean = b64
    .replace(/-----BEGIN [A-Z0-9 ]+-----/g, '')
    .replace(/-----END [A-Z0-9 ]+-----/g, '')
    .replace(/\s+/g, '');
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(input));
  return toHex(digest);
}

export async function hmacSha256Hex(secret: string, input: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(input));
  return toHex(sig);
}

export function constantTimeEqual(a: string, b: string): boolean {
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) {
    diff |= ab[i] ^ bb[i];
  }
  return diff === 0;
}

export function normalizeHardwareUuid(raw?: string | null): string {
  const cleaned = String(raw ?? '')
    .replace(/\u0000/g, '')
    .replace(/[\r\n\t]/g, '')
    .trim()
    .replace(/^UUID\s*[:=]?\s*/i, '')
    .toUpperCase();
  if (!cleaned || /^F{8}-F{4}-F{4}-F{4}-F{12}$/i.test(cleaned)) {
    return '';
  }
  return cleaned;
}

export async function computeDeviceHashes(
  hmacSecret: string,
  params: { hardwareUuid?: string | null; installationId?: string | null; platform?: string | null },
): Promise<{ hwidHash: string; legacyHwidHash: string | null }> {
  const hwUuid = normalizeHardwareUuid(params.hardwareUuid);
  const instId = String(params.installationId ?? '').trim().toLowerCase();
  const platform = String(params.platform ?? 'win32').trim().toLowerCase();

  const primaryMaterial = hwUuid
    ? `HWID_V2|${platform}|${hwUuid}`
    : instId
      ? `INST_V2|${platform}|${instId}`
      : '';

  if (!primaryMaterial) {
    throw new Error('Missing device hardware identity');
  }

  const hwidHash = await hmacSha256Hex(hmacSecret, primaryMaterial);
  const legacyHwidHash = instId
    ? await hmacSha256Hex(hmacSecret, `LEGACY_INST|${instId}`)
    : null;

  return { hwidHash, legacyHwidHash };
}

export async function signResponseEd25519(
  pkcs8Secret: string,
  canonicalPayload: Record<string, unknown>,
): Promise<string> {
  const keyBytes = base64ToBytes(pkcs8Secret);
  const privateKey = await crypto.subtle.importKey(
    'pkcs8',
    keyBytes.buffer as ArrayBuffer,
    { name: 'Ed25519' },
    false,
    ['sign'],
  );
  const data = enc.encode(JSON.stringify(canonicalPayload));
  const sig = await crypto.subtle.sign('Ed25519', privateKey, data);
  return bytesToBase64(new Uint8Array(sig));
}
