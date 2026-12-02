import { open, readdir, rename, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

function rewriteAssetLinks(html: string) {
    return html.replace(/<[a-z][^>]*>/gi, tag => tag.replace(
        /(\shref\s*=\s*)(["'])(?:[^"'<>]*\/)?(style\.css|highcontrast\.css|favicon\.png)(?=[?#]|\2)/gi,
        '$1$2../../static/$3'
    ));
}

async function migrateCache(cacheDir: string, report: (file: string) => void) {
    const years = await readdir(cacheDir, { withFileTypes: true });
    let updated = 0;
    for (const year of years) {
        if (!year.isDirectory() || !/^\d{4}$/.test(year.name)) continue;
        const yearDir = join(cacheDir, year.name);
        const entries = await readdir(yearDir, { withFileTypes: true });
        const puzzles = entries.find(entry => entry.name === 'puzzles');
        if (!puzzles) continue;
        if (!puzzles.isDirectory()) throw new Error(`Not a puzzle directory: ${join(yearDir, 'puzzles')}`);
        const puzzleDir = join(yearDir, 'puzzles');
        for (const entry of await readdir(puzzleDir, { withFileTypes: true })) {
            if (!entry.isFile() || !entry.name.endsWith('.html')) continue;
            const path = join(puzzleDir, entry.name);
            const input = await open(path, 'r');
            let html: string;
            let mode: number;
            try {
                html = await input.readFile('utf8');
                mode = (await input.stat()).mode & 0o777;
            } finally {
                await input.close();
            }
            const rewritten = rewriteAssetLinks(html);
            if (rewritten === html) continue;
            const temporaryPath = join(puzzleDir, `.aocc-migrate-${randomUUID()}.tmp`);
            const output = await open(temporaryPath, 'wx', mode);
            try {
                try {
                    await output.writeFile(rewritten, 'utf8');
                    await output.chmod(mode);
                } finally {
                    await output.close();
                }
                await rename(temporaryPath, path);
            } finally {
                await rm(temporaryPath, { force: true });
            }
            updated++;
            report(join(year.name, 'puzzles', entry.name));
        }
    }

    return updated;
}

export { migrateCache, rewriteAssetLinks };
