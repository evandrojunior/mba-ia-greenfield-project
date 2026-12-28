import type { INestApplication } from '@nestjs/common';
import { json, type RequestHandler } from 'express';

/**
 * A conclusão aceita até 10000 partes, cerca de 700 KB de JSON, e o limite padrão do parser é
 * 100 KB. Amplia só essa rota; precisa rodar antes de `app.init()` ou `app.listen()`, quando o
 * Nest registra o parser global.
 */
export function useCompleteUploadBodyParser(app: INestApplication): void {
  const parser = json({ limit: '1mb' });
  // O Nest não registra o parser global se já encontra um middleware chamado `jsonParser`,
  // e as demais rotas ficariam sem corpo. A função com outro nome evita isso.
  const completeUploadParser: RequestHandler = (req, res, next) =>
    parser(req, res, next);
  app.use('/videos/:publicId/upload/complete', completeUploadParser);
}
