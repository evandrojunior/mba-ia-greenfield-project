import { randomBytes } from 'node:crypto';

/** 8 bytes aleatórios em base64url: 11 caracteres seguros em URL. */
export function generatePublicId(): string {
  return randomBytes(8).toString('base64url');
}
