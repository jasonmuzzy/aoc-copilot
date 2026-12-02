import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { migrateCache } from '../src/cacheMigration';

describe('cache migration', () => {
    let cacheDir: string;

    beforeEach(async () => {
        cacheDir = await mkdtemp(join(tmpdir(), 'aocc-migration-test-'));
    });

    afterEach(async () => {
        await rm(cacheDir, { recursive: true, force: true });
    });

    test('rewrites puzzle links, preserves other content, and is idempotent', async () => {
        const puzzles = join(cacheDir, '2025', 'puzzles');
        await mkdir(puzzles, { recursive: true });
        await mkdir(join(cacheDir, '2024'), { recursive: true });
        const original = '<link href="/static/style.css?32">' +
            '<link href="../../incorrect/highcontrast.css?2#preview">' +
            '<link href="../../favicon.png">' +
            '<a href="other.css">other</a><link href="/static/style.css.map">';
        const expected = '<link href="../../static/style.css?32">' +
            '<link href="../../static/highcontrast.css?2#preview">' +
            '<link href="../../static/favicon.png">' +
            '<a href="other.css">other</a><link href="/static/style.css.map">';
        await writeFile(join(puzzles, '1.html'), original, { mode: 0o640 });
        await writeFile(join(puzzles, '2.html'), expected);
        await writeFile(join(puzzles, 'notes.txt'), original);
        const report = jest.fn();

        await expect(migrateCache(cacheDir, report)).resolves.toBe(1);
        expect(await readFile(join(puzzles, '1.html'), 'utf8')).toBe(expected);
        expect((await stat(join(puzzles, '1.html'))).mode & 0o777).toBe(0o640);
        expect(await readFile(join(puzzles, 'notes.txt'), 'utf8')).toBe(original);
        expect(report.mock.calls).toEqual([[join('2025', 'puzzles', '1.html')]]);

        report.mockClear();
        await expect(migrateCache(cacheDir, report)).resolves.toBe(0);
        expect(report).not.toHaveBeenCalled();
    });

    test('rewrites arbitrary paths and both quote styles without changing cached assets', async () => {
        const puzzles = join(cacheDir, '2023', 'puzzles');
        await mkdir(puzzles, { recursive: true });
        await mkdir(join(cacheDir, 'static'));
        await writeFile(join(puzzles, '3.html'),
            '<a href="https://example.test/old/style.css?1">x</a><link href=\'highcontrast.css\'><link href="/bad/favicon.png#x">');
        await writeFile(join(cacheDir, 'favicon.png'), Buffer.from('old'));
        await writeFile(join(cacheDir, 'static', 'favicon.png'), Buffer.from('new'));

        await expect(migrateCache(cacheDir, () => {})).resolves.toBe(1);
        expect(await readFile(join(puzzles, '3.html'), 'utf8')).toBe(
            '<a href="../../static/style.css?1">x</a><link href=\'../../static/highcontrast.css\'><link href="../../static/favicon.png#x">');
        expect(await readFile(join(cacheDir, 'static', 'favicon.png'), 'utf8')).toBe('new');
    });

    test('fails on an invalid puzzle directory', async () => {
        await mkdir(join(cacheDir, '2024'));
        await writeFile(join(cacheDir, '2024', 'puzzles'), 'not a directory');
        await expect(migrateCache(cacheDir, () => {})).rejects.toThrow('Not a puzzle directory');
    });

    test('does not migrate HTML if the static refresh fails', async () => {
        const puzzles = join(cacheDir, 'AoC-Copilot', '2025', 'puzzles');
        await mkdir(puzzles, { recursive: true });
        const html = '<link href="/static/style.css?32">';
        await writeFile(join(puzzles, '1.html'), html);

        const result = spawnSync(process.execPath, ['-r', 'ts-node/register', 'src/bin.ts', 'migrate-cache'], {
            cwd: process.cwd(),
            env: { ...process.env, CACHE_DIR: cacheDir, NO_HTTP: 'true', AOC_SESSION_COOKIE: 'session=test' },
            encoding: 'utf8'
        });

        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain('no HTTP requests allowed');
        expect(await readFile(join(puzzles, '1.html'), 'utf8')).toBe(html);
    });
});
