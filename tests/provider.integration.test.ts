// @vitest-environment node
import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OpenAiCompatibleProvider } from '../src/provider/client';

describe('OpenAI-compatible provider against a local server', () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    server = createServer((request, response) => {
      if (request.method !== 'POST' || request.url !== '/v1/chat/completions') {
        response.writeHead(404).end();
        return;
      }
      let raw = '';
      request.setEncoding('utf8');
      request.on('data', (chunk: string) => { raw += chunk; });
      request.on('end', () => {
        const mode = JSON.parse(raw).messages[0].content as string;
        if (mode === 'hang') return;
        if (mode === 'json') {
          response.writeHead(200, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ choices: [{ message: { content: '<p>Final only.</p>' } }] }));
          return;
        }
        const status = Number(mode);
        if ([400, 401, 429].includes(status)) {
          response.writeHead(status, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ error: { message: `fixture-${status}` } }));
          return;
        }
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        if (mode === 'malformed') {
          response.end('data: {bad json}\n\ndata: [DONE]\n\n');
          return;
        }
        if (mode === 'interrupted') {
          response.end('data: {"choices":[{"delta":{"content":"<p>Partial"}}]}\n\n');
          return;
        }
        const event = 'data: {"choices":[{"delta":{"content":"<p>Fragmented.</p>"}}]}\n\ndata: [DONE]\n\n';
        response.write(event.slice(0, 9));
        response.write(event.slice(9, 31));
        response.end(event.slice(31));
      });
    });
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error): void => reject(error);
      server.once('error', onError);
      server.listen(0, '127.0.0.1', () => {
        server.off('error', onError);
        resolve();
      });
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Local provider fixture did not bind a TCP port.');
    baseUrl = `http://127.0.0.1:${address.port}/v1`;
  });

  afterAll(async () => {
    if (server?.listening) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  });

  const provider = (): OpenAiCompatibleProvider => new OpenAiCompatibleProvider({
    baseUrl, apiKey: '', model: 'fixture', contextLimit: 8_000
  });

  it('handles byte-fragmented SSE and final-only JSON', async () => {
    await expect(provider().transform([{ role: 'user', content: 'fragmented' }], 100)).resolves.toMatchObject({ html: '<p>Fragmented.</p>' });
    await expect(provider().transform([{ role: 'user', content: 'json' }], 100)).resolves.toMatchObject({ html: '<p>Final only.</p>' });
  });

  it.each([[400], [401], [429]])('surfaces local HTTP failure %i', async (status) => {
    await expect(provider().transform([{ role: 'user', content: String(status) }], 100)).rejects.toThrow(`fixture-${status}`);
  });

  it.each([
    ['malformed', 'malformed event stream'],
    ['interrupted', 'ended before completion']
  ])('fails closed for %s output', async (mode, expected) => {
    await expect(provider().transform([{ role: 'user', content: mode }], 100)).rejects.toThrow(expected);
  });

  it.each([
    ['cancellation', new DOMException('Cancelled', 'AbortError')],
    ['timeout', new DOMException('Timed out', 'TimeoutError')]
  ])('aborts a hanging local request for %s', async (_mode, reason) => {
    const controller = new AbortController();
    const pending = provider().transform([{ role: 'user', content: 'hang' }], 100, controller.signal);
    setTimeout(() => controller.abort(reason), 10);
    await expect(pending).rejects.toMatchObject({ name: reason.name });
  });
});
