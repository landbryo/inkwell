import { z } from 'zod';
import type { Operation } from './operation.ts';

type Json = Record<string, any>;

const BASE = '/api/v1';
const ACCESS: Record<Operation['audience'], string> = {
  public: 'No sign-in needed.',
  member: 'Needs a browser session or an API token.',
  account: 'Needs a browser session. API tokens are refused.',
  token: 'Needs an API token, of any kind.',
  admin: 'Needs an admin’s browser session. API tokens are refused.',
};

/** Builds the OpenAPI 3.1 document from the operation list. */
export function openApi(operations: Operation[], version: string): Json {
  const schemas: Json = {
    Error: { type: 'object', properties: { error: { type: 'string' } }, required: ['error'] },
  };

  const convert = (schema: z.ZodType, io: 'input' | 'output'): Json => {
    const text = JSON.stringify(z.toJSONSchema(schema, { io })).replaceAll('#/$defs/', '#/components/schemas/');
    const { $schema: _, $defs, ...rest } = JSON.parse(text) as Json;
    Object.assign(schemas, $defs);
    // A schema with a name of its own comes back inline, so move it with the others.
    if (rest.id) {
      const { id, ...body } = rest;
      schemas[id] = body;
      return { $ref: `#/components/schemas/${id}` };
    }
    return rest;
  };

  const paths: Json = {};
  for (const op of operations) {
    const input = convert(op.input, 'input');
    const properties: Json = input.properties ?? {};
    const required: string[] = input.required ?? [];
    const inPath = [...op.path.matchAll(/:(\w+)/g)].map((m) => m[1]!);
    const rest = Object.keys(properties).filter((key) => !inPath.includes(key));
    const inQuery = op.method === 'get' ? rest : [];
    const inBody = op.method === 'get' ? [] : rest;

    const item: Json = {
      operationId: op.name,
      tags: [op.tag],
      summary: op.title,
      description: `${op.description}\n\n${ACCESS[op.audience]}`,
      responses: {
        200: { description: 'OK', content: { 'application/json': { schema: convert(op.output, 'output') } } },
        default: { description: 'Error', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
      },
    };
    const parameters = [
      ...inPath.map((name) => ({ name, in: 'path', required: true, schema: properties[name] })),
      ...inQuery.map((name) => ({ name, in: 'query', required: required.includes(name), schema: properties[name] })),
    ];
    if (parameters.length) item.parameters = parameters;
    if (inBody.length) {
      item.requestBody = {
        required: inBody.some((key) => required.includes(key)),
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: Object.fromEntries(inBody.map((key) => [key, properties[key]])),
              required: inBody.filter((key) => required.includes(key)),
              additionalProperties: false,
            },
          },
        },
      };
    }
    if (op.audience === 'public') item.security = [];
    else if (op.audience === 'token') item.security = [{ token: [] }];
    else item.security = op.audience === 'member' ? [{ token: [] }, { session: [] }] : [{ session: [] }];
    (paths[op.path.replace(/:(\w+)/g, '{$1}')] ??= {})[op.method] = item;
  }

  return {
    openapi: '3.1.0',
    info: { title: 'Inkwell API', version, description: 'Everything the Inkwell web app does goes through this API.' },
    servers: [{ url: BASE }],
    paths,
    components: {
      schemas,
      securitySchemes: {
        token: { type: 'http', scheme: 'bearer', description: 'A personal API token, made in Settings' },
        session: {
          type: 'apiKey', in: 'cookie', name: 'inkwell_session',
          description: 'Set by signing in. Requests that change something also need the header "X-Inkwell: 1".',
        },
      },
    },
  };
}

const esc = (text: string) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** A plain reference page, readable without any script or outside service. */
export function docsPage(operations: Operation[], doc: Json): string {
  const describe = (schema: Json): string => {
    if (schema.$ref) return schema.$ref.split('/').at(-1);
    if (schema.enum) return schema.enum.map((v: unknown) => JSON.stringify(v)).join(' | ');
    if (schema.const !== undefined) return JSON.stringify(schema.const);
    if (schema.anyOf) return schema.anyOf.map(describe).join(' | ');
    if (schema.type === 'array') return `${describe(schema.items)}[]`;
    if (schema.type === 'object' && schema.properties) {
      return `{ ${Object.entries(schema.properties).map(([k, v]) => `${k}: ${describe(v as Json)}`).join(', ')} }`;
    }
    return schema.format === 'date' ? 'date' : String(schema.type ?? 'any');
  };
  const table = (properties: Json, required: string[]) => `<table>${Object.entries(properties).map(([name, s]: [string, any]) =>
    `<tr><td><code>${name}</code>${required.includes(name) ? '' : ' <small>optional</small>'}</td><td><code>${esc(describe(s))}</code></td><td>${esc(s.description ?? '')}${s.default !== undefined && s.default !== '' ? ` Default: ${esc(JSON.stringify(s.default))}.` : ''}</td></tr>`).join('')}</table>`;

  const tags = [...new Set(operations.map((o) => o.tag))];
  const sections = tags.map((tag) => `<h2>${tag}</h2>${operations.filter((o) => o.tag === tag).map((op) => {
    const item = doc.paths[op.path.replace(/:(\w+)/g, '{$1}')][op.method];
    const body = item.requestBody?.content['application/json'].schema;
    const params: any[] = item.parameters ?? [];
    const properties = { ...Object.fromEntries(params.map((p) => [p.name, p.schema])), ...body?.properties };
    const required = [...params.filter((p) => p.required).map((p) => p.name), ...(body?.required ?? [])];
    return `<section id="${op.name}"><h3>${esc(op.title)}</h3>
<p class="route"><b>${op.method.toUpperCase()}</b> <code>${BASE}${op.path}</code>${op.audience === 'member' ? ` <span>MCP tool <code>${op.name}</code></span>` : ''}</p>
<p>${esc(item.description).replace('\n\n', '</p><p class="access">')}</p>
${Object.keys(properties).length ? table(properties, required) : ''}
<p>Returns <code>${esc(describe(item.responses[200].content['application/json'].schema))}</code></p></section>`;
  }).join('')}`).join('');

  const types = Object.entries(doc.components.schemas as Json).filter(([, s]) => s.properties)
    .map(([name, s]) => `<section id="type-${name}"><h3>${name}</h3>${table(s.properties, s.required ?? [])}</section>`).join('');

  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Inkwell API</title>
<style>:root{color-scheme:light dark}body{font:16px/1.55 system-ui,sans-serif;max-width:54rem;margin:0 auto;padding:2rem 1rem}
section{border-top:1px solid #8884;padding:.25rem 0 1rem}table{border-collapse:collapse;width:100%;display:block;overflow-x:auto}td{padding:.35rem .75rem .35rem 0;vertical-align:top}
h2{margin-top:3rem}code{font-size:.9em;overflow-wrap:anywhere}.route span,.access,small{opacity:.7}.route span{margin-left:1rem}pre{background:#8882;padding:1rem;overflow:auto;border-radius:6px}</style>
<p><a href="/">Back to Inkwell</a></p><h1>Inkwell API</h1><p>Everything the web app does goes through this API. The same actions are MCP tools at <code>/mcp</code>, and a machine-readable description is at <a href="${BASE}/openapi.json">openapi.json</a>.</p>
<p>Make a token in Settings, then send it with each request:</p><pre>curl -H "Authorization: Bearer inkw_…" http://localhost:3000${BASE}/dashboard</pre>
<p>A read-only token can use every GET request. Errors come back as <code>{ "error": "What went wrong" }</code> with a matching HTTP status.</p>
${sections}<h2>Types</h2>${types}</html>`;
}
