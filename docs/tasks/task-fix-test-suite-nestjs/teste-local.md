# Teste local (2026-12-21, commit 8110ccb)

| Cenário | Resultado |
|---|---|
| `npm test` duas vezes seguidas | passou (144/144) |
| `npm test -- --runInBand` | passou (144/144) |
| `npm test` depois de `migration:run`, com migrations registradas no fim | passou (144/144) |
| `npm run test:e2e` | passou (52/52) |
| `npm run test:cov` | passou (144/144) |
| `npx tsc --noEmit` | passou |
| ESLint no arquivo alterado | passou |

`npm run lint` no projeto inteiro tem 190 problemas anteriores, fora do escopo. `npm audit`: 97 vulnerabilidades anteriores, sem mudança de dependências.
