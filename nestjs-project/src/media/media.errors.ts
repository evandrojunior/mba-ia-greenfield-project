/** O arquivo não é um vídeo aceito: repetir o processamento daria o mesmo resultado. */
export class InvalidMediaError extends Error {
  constructor(reason: string) {
    super(`Invalid media: ${reason}`);
    this.name = 'InvalidMediaError';
  }
}
