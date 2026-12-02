import { read, remove, write } from '../src/cache';
import { request } from '../src/httpsPromisfied';
import { getPuzzle, refreshPreviewAsset } from '../src/site';
import * as stats from '../src/stats';

jest.mock('../src/cache');
jest.mock('../src/httpsPromisfied');
jest.mock('../src/stats');

const legacyPuzzle = '<link href="/static/style.css?10" rel="stylesheet"><link href="/static/highcontrast.css?20" rel="stylesheet alternate">';
const puzzle = '<link href="../../static/style.css?10" rel="stylesheet"><link href="../../static/highcontrast.css?20" rel="stylesheet alternate">';
const favicon = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0x00]);
const missing = () => Object.assign(new Error('Missing cache file'), { code: 'ENOENT' });

describe('puzzle preview assets', () => {
    const originalEnv = { ...process.env };
    let cache: Map<string, string>;

    beforeEach(() => {
        jest.resetAllMocks();
        process.env.NO_HTTP = 'false';
        process.env.AOC_SESSION_COOKIE = 'session=test';
        delete process.env.CERTIFICATE;
        cache = new Map([
            ['2024/puzzles/1.html', puzzle],
            ['static/version', '10'],
            ['static/highcontrast-version', '20'],
            ['static/favicon.png', 'cached']
        ]);
        jest.mocked(read).mockImplementation(async path => {
            const value = cache.get(path);
            if (value === undefined) throw missing();
            return value;
        });
        jest.mocked(write).mockImplementation(async (path, data) => {
            cache.set(path, data.toString());
        });
    });

    afterEach(() => {
        process.env = { ...originalEnv };
    });

    test.each([false, true])('rewrites asset links in downloaded puzzles (force=%s)', async force => {
        const downloaded = `${legacyPuzzle}<link rel="icon" href='/favicon.png?v=1'><link href="/static/style.css.map"><a href="/favicon.png">icon</a>`;
        const expected = '<link href="../../static/style.css?10" rel="stylesheet">' +
            '<link href="../../static/highcontrast.css?20" rel="stylesheet alternate">' +
            '<link rel="icon" href=\'../../static/favicon.png?v=1\'><link href="/static/style.css.map"><a href="../../static/favicon.png">icon</a>';
        const textRequest: (method: string, path: string, cookie: string, ca?: string) => Promise<string> = request;
        jest.mocked(textRequest).mockResolvedValueOnce(downloaded);
        if (!force) cache.delete('2024/puzzles/1.html');

        await expect(getPuzzle(2024, 1, force)).resolves.toBe(expected);

        expect(request).toHaveBeenCalledTimes(1);
        expect(write).toHaveBeenCalledWith('2024/puzzles/1.html', expected);
        expect(stats.startPart1).toHaveBeenCalledWith(2024, 1);
    });

    test.each(['false', 'true'])('persists lazy rewrites once without downloading or restarting stats (NO_HTTP=%s)', async noHttp => {
        process.env.NO_HTTP = noHttp;
        cache.set('2024/puzzles/1.html', legacyPuzzle);

        await expect(getPuzzle(2024, 1)).resolves.toBe(puzzle);
        expect(cache.get('2024/puzzles/1.html')).toBe(puzzle);
        expect(write).toHaveBeenCalledWith('2024/puzzles/1.html', puzzle);

        await expect(getPuzzle(2024, 1)).resolves.toBe(puzzle);
        expect(write).toHaveBeenCalledTimes(1);
        expect(request).not.toHaveBeenCalled();
        expect(stats.startPart1).not.toHaveBeenCalled();
    });

    test('leaves up-to-date cached puzzle HTML unchanged', async () => {
        await expect(getPuzzle(2024, 1)).resolves.toBe(puzzle);
        expect(write).not.toHaveBeenCalled();
    });

    test('propagates lazy rewrite failures without downloading or restarting stats', async () => {
        cache.set('2024/puzzles/1.html', legacyPuzzle);
        jest.mocked(write).mockRejectedValueOnce(new Error('Write failed'));

        await expect(getPuzzle(2024, 1)).rejects.toThrow('Write failed');
        expect(cache.get('2024/puzzles/1.html')).toBe(legacyPuzzle);
        expect(request).not.toHaveBeenCalled();
        expect(stats.startPart1).not.toHaveBeenCalled();
    });

    test('propagates puzzle cache read errors other than missing files', async () => {
        const error = Object.assign(new Error('Permission denied'), { code: 'EACCES' });
        jest.mocked(read).mockRejectedValueOnce(error);

        await expect(getPuzzle(2024, 1)).rejects.toThrow(error);
        expect(request).not.toHaveBeenCalled();
        expect(write).not.toHaveBeenCalled();
    });

    test('downloads missing stylesheets with independent versions and a binary favicon', async () => {
        cache.delete('static/version');
        cache.delete('static/highcontrast-version');
        cache.delete('static/favicon.png');
        jest.mocked(request).mockImplementation(jest.fn()
            .mockResolvedValueOnce('default css')
            .mockResolvedValueOnce('contrast css')
            .mockResolvedValueOnce(favicon));

        await expect(getPuzzle(2024, 1)).resolves.toBe(puzzle);

        expect(request).toHaveBeenNthCalledWith(1, 'GET', '/static/style.css?10', 'session=test', undefined);
        expect(request).toHaveBeenNthCalledWith(2, 'GET', '/static/highcontrast.css?20', 'session=test', undefined);
        expect(request).toHaveBeenNthCalledWith(3, 'GET', '/favicon.png', 'session=test', undefined, undefined, 'buffer');
        expect(write).toHaveBeenCalledWith('static/style.css', 'default css');
        expect(write).toHaveBeenCalledWith('static/version', '10');
        expect(write).toHaveBeenCalledWith('static/highcontrast.css', 'contrast css');
        expect(write).toHaveBeenCalledWith('static/highcontrast-version', '20');
        expect(write).toHaveBeenCalledWith('static/favicon.png', favicon);
    });

    test('refreshes only the stylesheet whose version changed', async () => {
        cache.set('static/highcontrast-version', '19');
        const textRequest: (method: string, path: string, cookie: string, ca?: string) => Promise<string> = request;
        jest.mocked(textRequest).mockResolvedValueOnce('new css');
        await getPuzzle(2024, 1);
        expect(request).toHaveBeenCalledTimes(1);
        expect(request).toHaveBeenCalledWith('GET', '/static/highcontrast.css?20', 'session=test', undefined);
        expect(write).toHaveBeenCalledWith('static/highcontrast-version', '20');
    });

    test('reuses current cached assets', async () => {
        await getPuzzle(2024, 1);
        expect(request).not.toHaveBeenCalled();
        expect(write).not.toHaveBeenCalled();
    });

    test.each(['1', 'true', 'TRUE'])('does not request assets when NO_HTTP=%s', async value => {
        process.env.NO_HTTP = value;
        cache.delete('static/highcontrast-version');
        cache.delete('static/favicon.png');
        await expect(getPuzzle(2024, 1)).resolves.toBe(puzzle);
        expect(request).not.toHaveBeenCalled();
    });

    test('propagates cache errors other than missing files', async () => {
        const error = Object.assign(new Error('Permission denied'), { code: 'EACCES' });
        jest.mocked(read).mockReset().mockResolvedValueOnce(puzzle).mockRejectedValueOnce(error);
        await expect(getPuzzle(2024, 1)).rejects.toThrow(error);
        expect(request).not.toHaveBeenCalled();
    });

    test('propagates download failures without marking the stylesheet current', async () => {
        cache.set('static/highcontrast-version', '19');
        jest.mocked(request).mockRejectedValueOnce(new Error('Download failed'));
        await expect(getPuzzle(2024, 1)).rejects.toThrow('Download failed');
        expect(write).not.toHaveBeenCalled();
    });

    test.each([
        ['style.css', 'version', '10'],
        ['highcontrast.css', 'highcontrast-version', '20']
    ] as const)('explicitly refreshes %s and records its version', async (file, versionFile, version) => {
        const textRequest: (method: string, path: string, cookie: string, ca?: string) => Promise<string> = request;
        jest.mocked(textRequest).mockResolvedValueOnce(puzzle).mockResolvedValueOnce('new css');

        await refreshPreviewAsset(file);

        expect(request).toHaveBeenNthCalledWith(1, 'GET', '/', 'session=test', undefined);
        expect(request).toHaveBeenNthCalledWith(2, 'GET', `/static/${file}?${version}`, 'session=test', undefined);
        expect(remove).toHaveBeenCalledWith(`static/${versionFile}`);
        expect(write).toHaveBeenCalledWith(`static/${file}`, 'new css');
        expect(write).toHaveBeenCalledWith(`static/${versionFile}`, version);
    });

    test('refreshes all static assets using one homepage request', async () => {
        jest.mocked(request).mockImplementation(jest.fn()
            .mockResolvedValueOnce(puzzle)
            .mockResolvedValueOnce('default css')
            .mockResolvedValueOnce('contrast css')
            .mockResolvedValueOnce(favicon));

        await refreshPreviewAsset('static');

        expect(jest.mocked(request).mock.calls).toEqual([
            ['GET', '/', 'session=test', undefined],
            ['GET', '/static/style.css?10', 'session=test', undefined],
            ['GET', '/static/highcontrast.css?20', 'session=test', undefined],
            ['GET', '/favicon.png', 'session=test', undefined, undefined, 'buffer']
        ]);
        expect(write).toHaveBeenCalledWith('static/version', '10');
        expect(write).toHaveBeenCalledWith('static/highcontrast-version', '20');
        expect(write).toHaveBeenCalledWith('static/favicon.png', favicon);
    });

    test('explicitly refreshes the favicon as binary data', async () => {
        jest.mocked(request).mockResolvedValueOnce(favicon);

        await refreshPreviewAsset('favicon.png');

        expect(request).toHaveBeenCalledWith('GET', '/favicon.png', 'session=test', undefined, undefined, 'buffer');
        expect(write).toHaveBeenCalledWith('static/favicon.png', favicon);
        expect(remove).not.toHaveBeenCalled();
    });

    test('preserves cached stylesheet metadata when an explicit refresh fails', async () => {
        const textRequest: (method: string, path: string, cookie: string, ca?: string) => Promise<string> = request;
        jest.mocked(textRequest).mockResolvedValueOnce(puzzle).mockRejectedValueOnce(new Error('Download failed'));

        await expect(refreshPreviewAsset('style.css')).rejects.toThrow('Download failed');
        expect(remove).not.toHaveBeenCalled();
        expect(write).not.toHaveBeenCalled();
    });

    test('fails without changing the cache if a stylesheet version is missing', async () => {
        const textRequest: (method: string, path: string, cookie: string, ca?: string) => Promise<string> = request;
        jest.mocked(textRequest).mockResolvedValueOnce('<html></html>');

        await expect(refreshPreviewAsset('highcontrast.css')).rejects.toThrow('Could not find the version of highcontrast.css');
        expect(request).toHaveBeenCalledTimes(1);
        expect(remove).not.toHaveBeenCalled();
        expect(write).not.toHaveBeenCalled();
    });

    test('does not record a version if writing the stylesheet fails', async () => {
        const textRequest: (method: string, path: string, cookie: string, ca?: string) => Promise<string> = request;
        jest.mocked(textRequest).mockResolvedValueOnce(puzzle).mockResolvedValueOnce('new css');
        jest.mocked(write).mockRejectedValueOnce(new Error('Write failed'));

        await expect(refreshPreviewAsset('highcontrast.css')).rejects.toThrow('Write failed');
        expect(remove).toHaveBeenCalledWith('static/highcontrast-version');
        expect(write).not.toHaveBeenCalledWith('static/highcontrast-version', '20');
    });
});
