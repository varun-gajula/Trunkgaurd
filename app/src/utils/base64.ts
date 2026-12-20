const BASE64_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Encodes a plain ASCII/UTF-8 string to base64 without relying on Node Buffer. */
export function encodeBase64(input: string): string {
  const bytes = encodeUtf8Bytes(input);
  let output = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = bytes[i + 1] ?? 0;
    const b2 = bytes[i + 2] ?? 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    output += BASE64_ALPHABET[(triplet >> 18) & 0x3f];
    output += BASE64_ALPHABET[(triplet >> 12) & 0x3f];
    output += i + 1 < bytes.length ? BASE64_ALPHABET[(triplet >> 6) & 0x3f] : '=';
    output += i + 2 < bytes.length ? BASE64_ALPHABET[triplet & 0x3f] : '=';
  }
  return output;
}

/** Decodes a base64 BLE notification payload into a UTF-8 string. */
export function decodeBase64(base64: string): string {
  const clean = base64.replace(/[^A-Za-z0-9+/=]/g, '');
  const bytes: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = BASE64_ALPHABET.indexOf(clean[i] ?? 'A');
    const c1 = BASE64_ALPHABET.indexOf(clean[i + 1] ?? 'A');
    const p2 = clean[i + 2];
    const p3 = clean[i + 3];
    const c2 = p2 === '=' ? 0 : BASE64_ALPHABET.indexOf(p2 ?? 'A');
    const c3 = p3 === '=' ? 0 : BASE64_ALPHABET.indexOf(p3 ?? 'A');
    if (c0 < 0 || c1 < 0 || c2 < 0 || c3 < 0) continue;

    const triplet = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    bytes.push((triplet >> 16) & 0xff);
    if (p2 !== '=' && p2 !== undefined) {
      bytes.push((triplet >> 8) & 0xff);
    }
    if (p3 !== '=' && p3 !== undefined) {
      bytes.push(triplet & 0xff);
    }
  }
  return decodeUtf8Bytes(bytes);
}

function encodeUtf8Bytes(str: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else {
      bytes.push(
        0xe0 | (code >> 12),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      );
    }
  }
  return bytes;
}

function decodeUtf8Bytes(bytes: number[]): string {
  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i++] ?? 0;
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
    } else if ((b0 & 0xe0) === 0xc0 && i < bytes.length) {
      const b1 = bytes[i++] ?? 0;
      out += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
    } else if ((b0 & 0xf0) === 0xe0 && i + 1 < bytes.length) {
      const b1 = bytes[i++] ?? 0;
      const b2 = bytes[i++] ?? 0;
      out += String.fromCharCode(
        ((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f)
      );
    }
  }
  return out;
}
