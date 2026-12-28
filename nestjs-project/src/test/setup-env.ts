// Roda em `setupFiles` do Jest, depois de `dotenv/config`.
// Fila e bucket próprios: o worker do Compose não consome os jobs da suíte,
// e os testes não tocam nos arquivos do ambiente de desenvolvimento.
process.env.QUEUE_PREFIX = 'bull-test';
process.env.STORAGE_BUCKET = 'streamtube-test';
// Os testes rodam dentro da rede do Compose, onde o endereço do navegador não existe.
process.env.STORAGE_PUBLIC_ENDPOINT =
  process.env.STORAGE_ENDPOINT ?? 'http://minio:9000';
