/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Native Node.js `crypto.scryptSync` Password Hashing & Timing-Safe Verification
 * Zero native C++ dependencies (`bcrypt`/`argon2`) for clean Render builds.
 */

import crypto from 'node:crypto';

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 64;
const SALT_BYTES = 16;

// Precomputed dummy hash for constant-time rejection when account does not exist
const DUMMY_SALT = '00112233445566778899aabbccddeeff';
const DUMMY_DERIVED = crypto.scryptSync('vigorcore-timing-equalizer', DUMMY_SALT, KEY_LEN, {
  N: SCRYPT_N,
  r: SCRYPT_R,
  p: SCRYPT_P,
});

export function hashPasswordScrypt(plainPassword: string): string {
  if (typeof plainPassword !== 'string' || plainPassword.length < 8 || plainPassword.length > 256) {
    throw new Error('INVALID_PASSWORD_POLICY: La contraseña debe tener entre 8 y 256 caracteres.');
  }
  const saltHex = crypto.randomBytes(SALT_BYTES).toString('hex');
  const derived = crypto.scryptSync(plainPassword, saltHex, KEY_LEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${saltHex}$${derived.toString('hex')}`;
}

export function verifyPasswordScrypt(
  plainPassword: string,
  storedHash: string | null | undefined
): boolean {
  if (typeof plainPassword !== 'string' || plainPassword.length === 0 || plainPassword.length > 256) {
    crypto.scryptSync('dummy-password-check', DUMMY_SALT, KEY_LEN, {
      N: SCRYPT_N,
      r: SCRYPT_R,
      p: SCRYPT_P,
    });
    return false;
  }

  if (typeof storedHash !== 'string' || !storedHash.startsWith('scrypt$')) {
    const dummyCheck = crypto.scryptSync(plainPassword, DUMMY_SALT, KEY_LEN, {
      N: SCRYPT_N,
      r: SCRYPT_R,
      p: SCRYPT_P,
    });
    crypto.timingSafeEqual(dummyCheck, DUMMY_DERIVED);
    return false;
  }

  const parts = storedHash.split('$');
  let n = SCRYPT_N;
  let r = SCRYPT_R;
  let p = SCRYPT_P;
  let saltHex = '';
  let expectedHex = '';

  if (parts.length === 6) {
    n = Number(parts[1]);
    r = Number(parts[2]);
    p = Number(parts[3]);
    saltHex = parts[4];
    expectedHex = parts[5];
  } else if (parts.length === 3) {
    saltHex = parts[1];
    expectedHex = parts[2];
  } else {
    return false;
  }

  if (
    !Number.isInteger(n) ||
    n < 1024 ||
    !Number.isInteger(r) ||
    r < 1 ||
    !Number.isInteger(p) ||
    p < 1 ||
    !/^[0-9a-f]{16,128}$/i.test(saltHex) ||
    !/^[0-9a-f]{64,256}$/i.test(expectedHex)
  ) {
    return false;
  }

  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const computedBuf = crypto.scryptSync(plainPassword, saltHex, expectedBuf.length, {
    N: n,
    r,
    p,
  });

  if (computedBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(computedBuf, expectedBuf);
}
