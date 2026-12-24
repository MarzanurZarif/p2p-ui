'use client';

const KEY_ALGO: EcKeyGenParams = { name: 'ECDSA', namedCurve: 'P-256' };
const SIGN_ALGO: EcdsaParams = { name: 'ECDSA', hash: { name: 'SHA-256' } };

export function randomBytes(length: number): Uint8Array {
  const arr = new Uint8Array(length);
  crypto.getRandomValues(arr);
  return arr;
}

export function toHex(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return Array.from(view)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function toBase64Url(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  for (let i = 0; i < view.length; i++) binary += String.fromCharCode(view[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function fromBase64Url(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return toHex(digest);
}

export function generateSecureId(prefix = '', byteLength = 12): string {
  const token = toBase64Url(randomBytes(byteLength));
  return prefix ? `${prefix}_${token}` : token;
}

export function generateRoomId(): string {
  const raw = toBase64Url(randomBytes(6)).replace(/[_-]/g, '').toUpperCase().slice(0, 8);
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

export function generatePairingSecret(): string {
  return toBase64Url(randomBytes(24));
}

export async function deriveDeviceIdFromPublicKey(publicKeyJwk: JsonWebKey): Promise<string> {
  const canonical = JSON.stringify({
    kty: publicKeyJwk.kty,
    crv: publicKeyJwk.crv,
    x: publicKeyJwk.x,
    y: publicKeyJwk.y,
  });
  const hash = await sha256Hex(canonical);
  return `dev_${hash.slice(0, 24)}`;
}

export async function generateIdentityKeyPair(): Promise<{
  publicKey: CryptoKey;
  privateKey: CryptoKey;
  publicKeyJwk: JsonWebKey;
  deviceId: string;
  nonExtractable: boolean;
}> {
  // Non-extractable private key prevents JS code from ever exporting key material
  const keyPair = await crypto.subtle.generateKey(KEY_ALGO, false, ['sign', 'verify']);
  const publicKeyJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const deviceId = await deriveDeviceIdFromPublicKey(publicKeyJwk);
  return {
    publicKey: keyPair.publicKey,
    privateKey: keyPair.privateKey,
    publicKeyJwk,
    deviceId,
    nonExtractable: true,
  };
}

export async function importPublicKey(jwk: JsonWebKey): Promise<CryptoKey> {
  return crypto.subtle.importKey('jwk', jwk, KEY_ALGO, true, ['verify']);
}

export async function signPayload(privateKey: CryptoKey, message: string): Promise<string> {
  const data = new TextEncoder().encode(message);
  const signature = await crypto.subtle.sign(SIGN_ALGO, privateKey, data);
  return toBase64Url(signature);
}

export async function verifySignature(
  publicKeyJwk: JsonWebKey,
  message: string,
  signatureBase64Url: string
): Promise<boolean> {
  try {
    const publicKey = await importPublicKey(publicKeyJwk);
    const data = new TextEncoder().encode(message);
    const sig = fromBase64Url(signatureBase64Url);
    return await crypto.subtle.verify(SIGN_ALGO, publicKey, sig.buffer as ArrayBuffer, data);
  } catch {
    return false;
  }
}

async function deriveAesKeyFromSecret(secret: string, salt: Uint8Array): Promise<CryptoKey> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt.buffer as ArrayBuffer,
      iterations: 60_000,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptWithSecret(
  plaintext: string,
  secret: string
): Promise<{ ciphertext: string; iv: string }> {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = await deriveAesKeyFromSecret(secret, salt);
  const encoded = new TextEncoder().encode(plaintext);
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    key,
    encoded
  );
  const combined = new Uint8Array(salt.length + encrypted.byteLength);
  combined.set(salt, 0);
  combined.set(new Uint8Array(encrypted), salt.length);
  return {
    ciphertext: toBase64Url(combined),
    iv: toBase64Url(iv),
  };
}

export async function decryptWithSecret(
  ciphertextBase64Url: string,
  ivBase64Url: string,
  secret: string
): Promise<string> {
  const combined = fromBase64Url(ciphertextBase64Url);
  const salt = combined.slice(0, 16);
  const data = combined.slice(16);
  const iv = fromBase64Url(ivBase64Url);
  const key = await deriveAesKeyFromSecret(secret, salt);
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    key,
    data.buffer as ArrayBuffer
  );
  return new TextDecoder().decode(decrypted);
}
