import { QueryFailedError } from 'typeorm';
import { isPgUniqueViolationOnColumn } from './pg-errors.util';

const queryError = (code: string, detail?: string) =>
  Object.assign(new QueryFailedError('INSERT', [], new Error()), {
    code,
    detail,
  });

describe('isPgUniqueViolationOnColumn', () => {
  const detail = 'Key (public_id)=(abc) already exists.';

  it('should be true for a unique violation on the column', () => {
    expect(
      isPgUniqueViolationOnColumn(queryError('23505', detail), 'public_id'),
    ).toBe(true);
  });

  it.each([
    [
      'a unique violation on another column',
      queryError('23505', detail),
      'id_x',
    ],
    ['another postgres error', queryError('23503', detail), 'public_id'],
    ['a unique violation without detail', queryError('23505'), 'public_id'],
    ['an error that is not from a query', new Error(detail), 'public_id'],
  ])('should be false for %s', (_case, error, column) => {
    expect(isPgUniqueViolationOnColumn(error, column)).toBe(false);
  });
});
