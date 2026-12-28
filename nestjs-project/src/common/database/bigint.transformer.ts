import type { ValueTransformer } from 'typeorm';

/**
 * O driver `pg` devolve `bigint` como string. Os valores deste projeto (bytes e bits por
 * segundo) ficam muito abaixo de `Number.MAX_SAFE_INTEGER`, então `number` não perde precisão.
 */
export const bigintTransformer: ValueTransformer = {
  to: (value: number | null | undefined) => value,
  from: (value: string | null) => (value === null ? null : Number(value)),
};
