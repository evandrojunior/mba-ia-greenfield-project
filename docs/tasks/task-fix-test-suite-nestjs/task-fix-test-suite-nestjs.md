# Correção: testes do backend falham num clone limpo

## Problema
- `npm test` roda os arquivos em paralelo sobre o mesmo banco; as suítes apagam dados e tabelas umas das outras.
- `migrations.integration-spec.ts` apaga as tabelas, mas não o tipo `verification_tokens_type_enum`; com o tipo já criado, a migration falha e o Jest não encerra.

## Solução
- `--runInBand` nos scripts `test`, `test:cov` e `test:e2e`.
- O teste de migrations também apaga o tipo.

## Critérios de aceite
- `npm test` passa duas vezes seguidas e depois de `migration:run`.
- `npm run test:e2e` continua passando.

## Fora de escopo
Banco separado para testes: os testes continuam apagando os dados do banco de desenvolvimento.

## Estado
G1, G2 e G3 aprovados juntos em 2026-12-21 (correção mínima).
Desvio do `fluxo`: mudança de poucas linhas, feita e verificada na sessão principal, sem os workflows `dev-ciclo` e `validacao-final`.
