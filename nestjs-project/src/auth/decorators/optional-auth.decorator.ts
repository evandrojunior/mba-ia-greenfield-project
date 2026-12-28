import { SetMetadata } from '@nestjs/common';

export const IS_OPTIONAL_AUTH_KEY = 'isOptionalAuth';

/**
 * Aceita chamadas anônimas e ainda identifica quem envia um token. Diferente de `@Public()`,
 * que ignora o token, aqui um token inválido resulta em 401.
 */
export const OptionalAuth = () => SetMetadata(IS_OPTIONAL_AUTH_KEY, true);
