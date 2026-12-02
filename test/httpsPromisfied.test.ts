import { EventEmitter } from 'node:events';
import { ClientRequest, IncomingMessage } from 'node:http';
import { request as httpsRequest, RequestOptions } from 'node:https';

import { request } from '../src/httpsPromisfied';

jest.mock('node:https', () => ({ request: jest.fn() }));

describe('binary HTTP responses', () => {
    const originalEnv = { ...process.env };
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0xff, 0x00]);

    beforeEach(() => {
        process.env.NO_HTTP = 'false';
    });

    afterEach(() => {
        process.env = { ...originalEnv };
        jest.restoreAllMocks();
        jest.resetAllMocks();
    });

    test('fetch preserves arbitrary binary bytes', async () => {
        const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(png));
        const actual = await request('GET', '/favicon.png', 'session=test', undefined, undefined, 'buffer');
        expect(actual).toEqual(png);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    test('fetch still decodes text by default', async () => {
        jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('stylesheet'));
        await expect(request('GET', '/static/style.css?1', 'session=test')).resolves.toBe('stylesheet');
    });

    test.each(['text', 'buffer'] as const)('certificate-backed requests support %s responses', async responseType => {
        const body = responseType === 'buffer' ? png : Buffer.from('caf\u00e9');
        const requestWithCallback: (options: RequestOptions, callback: (response: IncomingMessage) => void) => ClientRequest = httpsRequest;
        jest.mocked(requestWithCallback).mockImplementation((_options, onResponse) => {
            const response = new EventEmitter() as IncomingMessage;
            const req = Object.assign(new EventEmitter(), {
                end() {
                    onResponse(response);
                    response.emit('data', body.subarray(0, 4));
                    response.emit('data', body.subarray(4));
                    response.emit('end');
                }
            });
            return req as ClientRequest;
        });

        const actual = responseType === 'buffer'
            ? await request('GET', '/favicon.png', 'session=test', 'certificate', undefined, 'buffer')
            : await request('GET', '/static/style.css?1', 'session=test', 'certificate');
        expect(actual).toEqual(responseType === 'buffer' ? body : body.toString('utf8'));
    });
});
