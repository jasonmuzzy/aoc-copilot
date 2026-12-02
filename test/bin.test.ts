jest.mock('../src/site');
jest.mock('../src/cacheMigration');

describe('refresh command', () => {
    const originalArgv = process.argv;

    afterEach(() => {
        process.argv = originalArgv;
        jest.restoreAllMocks();
    });

    test('migrate-cache refreshes static assets before migrating the configured cache', async () => {
        const originalArgv = process.argv;
        process.argv = ['node', 'bin', 'migrate-cache'];
        const info = jest.spyOn(console, 'info').mockImplementation(() => {});
        try {
            let migration!: typeof import('../src/cacheMigration');
            let site!: typeof import('../src/site');
            let cacheDir!: string;
            let finishRefresh!: () => void;
            jest.isolateModules(() => {
                migration = require('../src/cacheMigration');
                site = require('../src/site');
                cacheDir = (require('../src/cache') as typeof import('../src/cache')).CACHE_DIR;
                jest.mocked(site.refreshPreviewAsset).mockImplementation(() => new Promise(resolve => { finishRefresh = resolve; }));
                jest.mocked(migration.migrateCache).mockResolvedValue(0);
                require('../src/bin');
            });
            expect(site.refreshPreviewAsset).toHaveBeenCalledWith('static');
            expect(migration.migrateCache).not.toHaveBeenCalled();
            finishRefresh();
            await new Promise(resolve => setImmediate(resolve));
            expect(migration.migrateCache).toHaveBeenCalledWith(cacheDir, expect.any(Function));
            expect(info).toHaveBeenCalledWith('Updated 0 puzzle file(s).');
        } finally {
            process.argv = originalArgv;
            info.mockRestore();
        }
    });

    test.each([
        ['refresh', 'style.css'],
        ['refresh', 'highcontrast.css'],
        ['download', 'favicon.png']
    ])('%s %s refreshes a shared asset without a year or day', async (command, file) => {
        process.argv = ['node', 'bin', command, file];
        jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
        jest.spyOn(console, 'info').mockImplementation(() => {});

        let site!: typeof import('../src/site');
        jest.isolateModules(() => {
            site = require('../src/site');
            jest.mocked(site.refreshPreviewAsset).mockResolvedValue();
            require('../src/bin');
        });
        await new Promise(resolve => setImmediate(resolve));

        expect(site.refreshPreviewAsset).toHaveBeenCalledWith(file);
        expect(site.validateYearDay).not.toHaveBeenCalled();
    });

    test.each(['refresh', 'download'])('%s static refreshes all shared assets', async command => {
        process.argv = ['node', 'bin', command, 'static'];
        jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
        jest.spyOn(console, 'info').mockImplementation(() => {});

        let site!: typeof import('../src/site');
        jest.isolateModules(() => {
            site = require('../src/site');
            jest.mocked(site.refreshPreviewAsset).mockResolvedValue();
            require('../src/bin');
        });
        await new Promise(resolve => setImmediate(resolve));

        expect(site.refreshPreviewAsset).toHaveBeenCalledTimes(1);
        expect(site.refreshPreviewAsset).toHaveBeenCalledWith('static');
        expect(site.validateYearDay).not.toHaveBeenCalled();
    });

    test('still refreshes a puzzle with its year and day', async () => {
        process.argv = ['node', 'bin', 'refresh', 'puzzle', '2024', '1'];
        jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
        jest.spyOn(console, 'info').mockImplementation(() => {});

        let site!: typeof import('../src/site');
        jest.isolateModules(() => {
            site = require('../src/site');
            jest.mocked(site.validateYearDay).mockResolvedValue();
            jest.mocked(site.getPuzzle).mockResolvedValue('puzzle');
            require('../src/bin');
        });
        await new Promise(resolve => setImmediate(resolve));

        expect(site.validateYearDay).toHaveBeenCalledWith(2024, 1);
        expect(site.getPuzzle).toHaveBeenCalledWith(2024, 1, true);
    });
});
