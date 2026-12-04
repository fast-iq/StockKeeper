// RFC 6238 TOTP на node crypto (без внешних зависимостей — supply-chain
// гигиена, см. AGENTS «пакетные обновления»). SHA1/30 с/6 цифр — константа,
// совместимая с Google Authenticator и аналогами.
import { createHmac, randomBytes, timingSafeEqual } from "crypto";

const B32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(input: string): Buffer | null {
  const clean = input.replace(/[\s-]/g, "").toUpperCase();
  if (!clean || !new RegExp(`^[${B32_ALPHABET}]+=*$`).test(clean)) return null;
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of clean.replace(/=+$/, "")) {
    const idx = B32_ALPHABET.indexOf(ch);
    if (idx < 0) return null;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return bytes.length ? Buffer.from(bytes) : null;
}

/** 160-битный секрет в base32 (20 байт — стандарт RFC 4226). */
export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

export function totpAt(
  secretBase32: string,
  counter: number,
  digits = 6,
): string | null {
  const key = base32Decode(secretBase32);
  if (!key) return null;
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac("sha1", key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 10 ** digits).padStart(digits, "0");
}

/**
 * Проверка кода с окном ±step window шагов (часовые дрейфы телефонов).
 * Сравнение timing-safe по всем кандидатам.
 */
export function verifyTotp(
  secretBase32: string,
  code: string,
  options: { windowSteps?: number; now?: number; periodSec?: number } = {},
): boolean {
  const period = options.periodSec ?? 30;
  const window = options.windowSteps ?? 1;
  const counter = Math.floor((options.now ?? Date.now()) / 1000 / period);
  const clean = code.trim();
  if (!/^\d{6}$/.test(clean)) return false;
  const target = Buffer.from(clean, "utf8");
  let ok = false;
  for (let step = -window; step <= window; step++) {
    const candidate = totpAt(secretBase32, counter + step);
    if (!candidate) return false;
    const buf = Buffer.from(candidate, "utf8");
    // Равной длины (6) — timingSafeEqual безопасен.
    if (timingSafeEqual(buf, target)) ok = true;
  }
  return ok;
}

export function otpauthUri(email: string, secretBase32: string): string {
  // Формат метки по RFC: Issuer:AccountName — «:» и «@» не экранируем целиком.
  const label = `StockKeeper:${encodeURIComponent(email)}`;
  const params = new URLSearchParams({
    secret: secretBase32,
    issuer: "StockKeeper",
    algorithm: "SHA1",
    digits: "6",
    period: "30",
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}
