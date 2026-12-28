import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exportSpec } from './openapi-export';

describe('exportSpec (integration)', () => {
  let outputPath: string;
  let document: Record<string, unknown>;

  beforeAll(async () => {
    outputPath = join(tmpdir(), `openapi-test-${Date.now()}.json`);
    await exportSpec(outputPath);
    document = JSON.parse(readFileSync(outputPath, 'utf-8')) as Record<
      string,
      unknown
    >;
  }, 30_000);

  it('exports a valid OpenAPI 3.x document', () => {
    expect(document.openapi).toMatch(/^3\./);
  });

  it('sets info.title to "StreamTube API"', () => {
    const info = document.info as Record<string, unknown>;
    expect(info.title).toBe('StreamTube API');
  });

  it('sets info.version to "1.0"', () => {
    const info = document.info as Record<string, unknown>;
    expect(info.version).toBe('1.0');
  });

  it('includes access-token Bearer security scheme', () => {
    const components = document.components as Record<string, unknown>;
    const schemes = components.securitySchemes as Record<
      string,
      Record<string, unknown>
    >;
    expect(schemes['access-token']).toMatchObject({
      type: 'http',
      scheme: 'bearer',
      bearerFormat: 'JWT',
    });
  });

  it('includes non-empty components.schemas from DTO inference', () => {
    const components = document.components as Record<string, unknown>;
    const schemas = components.schemas as Record<string, unknown>;
    expect(Object.keys(schemas).length).toBeGreaterThan(0);
  });

  it('includes ApiErrorEnvelope schema with expected properties', () => {
    const components = document.components as Record<string, unknown>;
    const schemas = components.schemas as Record<
      string,
      Record<string, unknown>
    >;
    expect(schemas['ApiErrorEnvelope']).toBeDefined();
    const props = schemas['ApiErrorEnvelope'].properties as Record<
      string,
      unknown
    >;
    expect(props).toHaveProperty('statusCode');
    expect(props).toHaveProperty('error');
    expect(props).toHaveProperty('message');
    expect(props).toHaveProperty('code');
  });

  it('has at least one path with a 401 response referencing ApiErrorEnvelope', () => {
    const paths = document.paths as Record<
      string,
      Record<string, Record<string, unknown>>
    >;
    const apiErrorRef = '#/components/schemas/ApiErrorEnvelope';

    const hasRef = Object.values(paths).some((methods) =>
      Object.values(methods).some((operation) => {
        const responses = operation.responses as Record<
          string,
          Record<string, unknown>
        >;
        const r401 = responses?.['401'];
        if (!r401) return false;
        const content = r401.content as Record<string, Record<string, unknown>>;
        const jsonContent = content?.['application/json'];
        const schema = jsonContent?.schema as Record<string, unknown>;
        return schema?.['$ref'] === apiErrorRef;
      }),
    );

    expect(hasRef).toBe(true);
  });

  it('protected auth endpoints include access-token security requirement', () => {
    const paths = document.paths as Record<
      string,
      Record<string, Record<string, unknown>>
    >;
    const protectedPaths = [
      { path: '/auth/logout', method: 'post' },
      { path: '/auth/me', method: 'get' },
    ];

    for (const { path, method } of protectedPaths) {
      const operation = paths[path]?.[method];
      expect(operation).toBeDefined();
      const security = operation?.security as Array<Record<string, unknown>>;
      expect(security).toBeDefined();
      expect(security.some((req) => 'access-token' in req)).toBe(true);
    }
  });

  it('all auth endpoints have a non-empty summary', () => {
    const paths = document.paths as Record<
      string,
      Record<string, Record<string, unknown>>
    >;
    const authPaths = Object.entries(paths).filter(([p]) =>
      p.startsWith('/auth/'),
    );

    expect(authPaths.length).toBeGreaterThan(0);

    for (const [, methods] of authPaths) {
      for (const operation of Object.values(methods)) {
        expect(typeof operation.summary).toBe('string');
        expect((operation.summary as string).length).toBeGreaterThan(0);
      }
    }
  });

  describe('video endpoints', () => {
    interface Operation {
      summary?: string;
      security?: Record<string, unknown>[];
      responses: Record<string, unknown>;
    }
    const operation = (method: string, path: string) =>
      (document.paths as Record<string, Record<string, Operation>>)[path]?.[
        method
      ];
    const uploadPath = '/videos/{publicId}/upload';

    it('documents every video operation with a summary, its security and its statuses', () => {
      const bearer = { 'access-token': [] };
      const required = [bearer];
      const optional = [{}, bearer];
      const expected: [string, string, object[], string[]][] = [
        ['post', '/videos', required, ['201', '400', '401', '404']],
        [
          'post',
          `${uploadPath}/part-urls`,
          required,
          ['200', '400', '401', '404', '409'],
        ],
        [
          'get',
          `${uploadPath}/parts`,
          required,
          ['200', '401', '404', '409', '410'],
        ],
        [
          'post',
          `${uploadPath}/complete`,
          required,
          ['202', '400', '401', '404', '409', '410', '413', '422', '503'],
        ],
        ['delete', uploadPath, required, ['204', '401', '404', '409']],
        ['get', '/videos/{publicId}', optional, ['200', '401', '404']],
        ...['stream-url', 'download-url', 'thumbnail-url'].map(
          (route): [string, string, object[], string[]] => [
            'get',
            `/videos/{publicId}/${route}`,
            optional,
            ['200', '401', '404', '409'],
          ],
        ),
      ];

      for (const [method, path, security, statuses] of expected) {
        const documented = operation(method, path);
        expect(documented?.summary).toBeTruthy();
        expect(documented.security).toEqual(security);
        expect(Object.keys(documented.responses).sort()).toEqual(statuses);
      }
    });
  });
});

// O Jest compila sem o plugin do Swagger, que descreve os DTOs de requisição;
// por isso a conferência é no arquivo gerado por `npm run openapi:export`.
describe('openapi.json', () => {
  const { components } = JSON.parse(readFileSync('openapi.json', 'utf-8')) as {
    components: {
      schemas: Record<string, { properties: object; required?: string[] }>;
    };
  };

  it('describes the properties of every schema', () => {
    const empty = Object.entries(components.schemas)
      .filter(([, { properties }]) => Object.keys(properties).length === 0)
      .map(([name]) => name);

    expect(empty).toEqual([]);
  });

  it('declares the required fields of the video request bodies', () => {
    const { schemas } = components;

    expect(schemas.InitiateUploadDto.required).toEqual([
      'filename',
      'content_type',
      'size',
    ]);
    expect(schemas.SignPartsDto.required).toEqual(['part_numbers']);
    expect(schemas.CompleteUploadDto.required).toEqual(['parts']);
    expect(schemas.CompletedPartDto.required).toEqual(['part_number', 'etag']);
  });
});
