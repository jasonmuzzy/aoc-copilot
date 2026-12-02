import { readFile } from "node:fs/promises";
import { join, normalize } from 'node:path';

import * as fx from './fx';

type Egdb = {
    reason: string,
    part1length: number,
    inputs: {
        selector: string,
        indexes: (number | number[])[],
        transforms?: {
            functions: fx.Fx[],
            appliesTo: number[]
        }[],
    },
    answers: {
        selector?: string,
        indexesOrLiterals: (number | number[] | string)[],
        transforms?: {
            functions: fx.Fx[],
            appliesTo: number[]
        }[],
    },
    additionalInfos?: {
        key: string,
        selector: string,
        indexes: number[],
        transforms?: {
            functions: fx.Fx[],
            appliesTo: number[]
        }[],
    }
}

type AdditionalInfo = {
    [key: string]: string;
};


type Example = {
    part: number,
    inputs: string[],
    answer: string,
    additionalInfo?: AdditionalInfo
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isMissingFile(error: unknown) {
    return isRecord(error) && error.code === 'ENOENT';
}

function validateEgdb(value: unknown): asserts value is Egdb {
    if (!isRecord(value)) throw new TypeError('definition must be an object');
    if (typeof value.reason !== 'string') throw new TypeError('reason must be a string');
    if (!isRecord(value.inputs) || !Array.isArray(value.inputs.indexes)) throw new TypeError('inputs.indexes must be an array');
    const count = value.inputs.indexes.length;
    if (typeof value.part1length !== 'number' || !Number.isSafeInteger(value.part1length) || value.part1length < 0 || value.part1length > count) {
        throw new RangeError(`part1length must be an integer from 0 to ${count}`);
    }
    for (const field of ['inputs', 'answers', 'additionalInfos']) {
        const source = value[field];
        if (field === 'additionalInfos' && source === undefined) continue;
        if (!isRecord(source)) throw new TypeError(`${field} must be an object`);
        if ((field !== 'answers' || source.selector !== undefined) &&
            (typeof source.selector !== 'string' || source.selector.trim() === '')) {
            throw new TypeError(`${field}.selector must be a nonempty string`);
        }
        if (field === 'additionalInfos' && (typeof source.key !== 'string' || source.key.trim() === '')) {
            throw new TypeError('additionalInfos.key must be a nonempty string');
        }
        const indexes = field === 'answers' ? source.indexesOrLiterals : source.indexes;
        if (!Array.isArray(indexes) || indexes.length !== count) throw new TypeError(`${field} must have ${count} index entries`);
        indexes.forEach((entry: unknown, index) => {
            const validIndex = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value);
            if (field === 'answers' && typeof entry === 'string') return;
            if (validIndex(entry)) return;
            if (field !== 'additionalInfos' && Array.isArray(entry) && entry.every(validIndex)) return;
            throw new TypeError(`${field} index entry ${index} must contain integer indexes${field === 'answers' ? ' or a literal string' : ''}`);
        });
        if (field === 'answers' && source.selector === undefined &&
            indexes.some(entry => typeof entry === 'number' || (Array.isArray(entry) && entry.length > 0))) {
            throw new TypeError('answers.selector is required for HTML index lookups');
        }
        if (source.transforms !== undefined) {
            if (!Array.isArray(source.transforms)) throw new TypeError(`${field}.transforms must be an array`);
            const used = new Set<number>();
            source.transforms.forEach((transform: unknown, index) => {
                const path = `${field}.transforms[${index}]`;
                if (!isRecord(transform)) throw new TypeError(`${path} must be an object`);
                fx.validateFunctions(transform.functions, `${path}.functions`);
                if (!Array.isArray(transform.appliesTo)) throw new TypeError(`${path}.appliesTo must be an array`);
                for (const example of transform.appliesTo) {
                    if (typeof example !== 'number' || !Number.isSafeInteger(example) || example < 0 || example >= count) {
                        throw new RangeError(`${path}.appliesTo index ${example} is out of range for ${count} examples`);
                    }
                    if (used.has(example)) throw new Error(`${path}.appliesTo overlaps another transform for example ${example}`);
                    used.add(example);
                }
            });
        }
        if (field === 'answers') {
            indexes.forEach((entry: unknown, example: number) => {
                if (Array.isArray(entry) && !(Array.isArray(source.transforms) && source.transforms.some(transform =>
                    isRecord(transform) && Array.isArray(transform.appliesTo) && transform.appliesTo.includes(example)))) {
                    throw new Error(`answers example ${example}: array indexes require a transformation returning a string`);
                }
            });
        }
    }
}

function applyTransform(data: fx.FxData, functions: fx.Fx[], field: 'inputs', exampleIndex: number): string[];
function applyTransform(data: fx.FxData, functions: fx.Fx[], field: 'answers' | 'additionalInfos', exampleIndex: number): string;
function applyTransform(data: fx.FxData, functions: fx.Fx[], field: 'inputs' | 'answers' | 'additionalInfos', exampleIndex: number): string | string[] {
    try {
        const output = fx.interpolate(data, functions, { exampleIndex });
        const location = functions.length ? `pipeline result after step ${functions.length - 1}` : 'empty pipeline result';
        if (field === 'inputs') {
            if (Array.isArray(output) && output.every(row => typeof row === 'string')) return output;
            throw new TypeError(`${location} must return a string[]`);
        }
        if (typeof output === 'string') return output;
        throw new TypeError(`${location} must return a string`);
    } catch (error) {
        throw fx.withContext(error, `${field} example ${exampleIndex}`);
    }
}

async function getExamples(year: number, day: number, part1only: boolean, $: cheerio.Root, addDb?: Egdb, addTests: Example[] = []) {
    const examples: Example[] = [];
    let definitionLoaded = false;
    try {
        const egdbFilename = normalize(join(__dirname, '..', 'egdb', year.toString(), `${day}.json`));
        let egdb: unknown;
        if (addDb === undefined) {
            const json = await readFile(egdbFilename, { encoding: 'utf-8' });
            definitionLoaded = true;
            egdb = JSON.parse(json);
        } else {
            definitionLoaded = true;
            egdb = addDb;
        }
        validateEgdb(egdb);
        const select = (selector: string, field: string) => {
            try {
                return $(selector);
            } catch (error) {
                throw fx.withContext(error, `${field} selector "${selector}"`);
            }
        };
        const element = (selection: cheerio.Cheerio | undefined, index: number, field: string, example: number) => {
            if (selection === undefined) throw new TypeError(`${field} example ${example}: selector is required for HTML index lookups`);
            if (index < -selection.length || index >= selection.length) {
                throw new RangeError(`${field} example ${example}: selector index ${index} is out of range for ${selection.length} matches`);
            }
            return selection.eq(index);
        };
        const inputs = select(egdb.inputs.selector, 'inputs');
        const answers = egdb.answers.selector === undefined
            ? undefined
            : egdb.answers.selector === egdb.inputs.selector
                ? inputs
                : select(egdb.answers.selector, 'answers');
        const additionalInfos = egdb.additionalInfos
            ? egdb.additionalInfos.selector === egdb.inputs.selector
                ? inputs
                : egdb.additionalInfos.selector === egdb.answers.selector
                    ? answers
                    : select(egdb.additionalInfos.selector, 'additionalInfos')
            : undefined;
        egdb.inputs.indexes.filter((v, i) => !part1only || i < egdb.part1length).forEach((inputIndex, i) => {
            examples.push({
                part: i < egdb.part1length ? 1 : 2,
                inputs: (() => {
                    let result: string[] = [];
                    result = typeof inputIndex === 'number'
                        ? (() => {
                            const input = element(inputs, inputIndex, 'inputs', i);
                            return input.html()?.includes('<br') ? input.html()!.split('<br>') : input.text().split('\n');
                        })()
                        : inputIndex.flatMap(index => element(inputs, index, 'inputs', i).text().split('\n'));
                    const transform = egdb.inputs.transforms?.find(tx => tx.appliesTo.includes(i));
                    if (!!transform) {
                        result = applyTransform(result, transform.functions, 'inputs', i);
                    }
                    return result;
                })(),
                answer: (() => {
                    let result = '';
                    if (typeof egdb.answers.indexesOrLiterals[i] === 'string') {
                        result = egdb.answers.indexesOrLiterals[i];
                    } else {
                        let interim = typeof egdb.answers.indexesOrLiterals[i] === 'number'
                            ? element(answers, egdb.answers.indexesOrLiterals[i], 'answers', i).text()
                            : egdb.answers.indexesOrLiterals[i].map(index => element(answers, index, 'answers', i).text());
                        const transform = egdb.answers.transforms?.find(tx => tx.appliesTo.includes(i));
                        if (!!transform) {
                            result = applyTransform(interim, transform.functions, 'answers', i);
                        } else if (typeof interim === 'string') result = interim;
                        else {
                            throw new Error(`answers example ${i}: array indexes require a transformation returning a string`);
                        }
                    }
                    if (result.includes('\n')) {
                        const answers = result.split('\n');
                        while (answers.at(-1) == '') answers.pop();
                        return answers.join('\n');
                    } else return result;
                })(),
                ...(egdb.additionalInfos) && {
                    additionalInfo: {
                        [egdb.additionalInfos.key]: (() => {
                            let result = element(additionalInfos!, egdb.additionalInfos.indexes[i], 'additionalInfos', i).text();
                            const transform = egdb.additionalInfos.transforms?.find(tx => tx.appliesTo.includes(i));
                            if (!!transform) {
                                result = applyTransform(result, transform.functions, 'additionalInfos', i);
                            }
                            return result;
                        })()
                    }
                }
            });
        });
    } catch (err) {
        if (definitionLoaded || !isMissingFile(err)) {
            throw fx.withContext(err, `EGDB ${year} day ${day}`);
        }
        // Look for "no-examples" file which is useful when the default search strategy works fine
        // for part 1 but there is no part 2 example.
        let noExamples: number[] = [];
        try {
            const egdbFilename = normalize(join(__dirname, '..', 'egdb', year.toString(), `no-examples.json`));
            const suppression: unknown = JSON.parse(await readFile(egdbFilename, { encoding: 'utf-8' }));
            if (!isRecord(suppression)) throw new TypeError('no-examples definition must be an object');
            for (const [key, parts] of Object.entries(suppression)) {
                if (!/^\d+$/.test(key) || Number(key) < 1 || Number(key) > 25 || !Array.isArray(parts) || !parts.every(part => part === 1 || part === 2)) {
                    throw new TypeError(`no-examples entry "${key}" must list puzzle parts 1 or 2`);
                }
            }
            const parts = suppression[day.toString()];
            if (Array.isArray(parts)) noExamples = parts;
        } catch (error) {
            if (!isMissingFile(error)) throw fx.withContext(error, `EGDB ${year} day ${day} no-examples`);
        }
        const dss = defaultSearchStrategy($);
        const inputs = dss.inputs.split('\n');
        if (noExamples.indexOf(1) === -1 && dss.answer1 !== '') {
            examples.push({ part: 1, inputs, answer: dss.answer1 });
        }
        if (day != 25 && !part1only && noExamples.indexOf(2) === -1 && dss.answer2 !== '') {
            examples.push({ part: 2, inputs, answer: dss.answer2 });
        }
    }
    for (const test of addTests) examples.push(test);
    for (const eg of examples) while (eg.inputs.length > 1 && eg.inputs.at(-1) === '') eg.inputs.pop();
    return examples;
}

function defaultSearchStrategy($: cheerio.Root) {

    // Try to find the example input, checking first for a "larger example" or a "complex example".
    // larger example:  2019: 5, 18, 20; 2020: 10, 24; 2021: 8, 12, 18, 22; 2022: 9, 18; 2023: 10; 2024: 10, 12, 24
    // complex example:  2019: 18; 2022: 24
    let inputElements: cheerio.Cheerio | undefined;
    const larger = $("p:contains('larger example'),p:contains('complex example') + pre code");
    for (let i = 0; i < larger.length; ++i) {
        if (larger.eq(i).parent().prev('p').text().endsWith('larger example:') ||
            larger.eq(i).parent().prev('p').text().endsWith('complex example:')) {
            inputElements = larger.eq(i);
            break;
        }
    }

    // If no larger/complex example was found then look next for the <pre><code> block that follows "xample".
    if (inputElements === undefined) inputElements = $("p:contains('xample'):contains(':')").nextAll("pre").find('code');
    // If no example input was still found then just return the first <pre><code> block.
    if (inputElements.length === 0) inputElements = $('article pre code').first();
    const br = inputElements.eq(0).html()?.includes('<br');
    const inputs = br ? inputElements.eq(0).html()!.replaceAll('<br>', '\n') : inputElements.eq(0).text();

    // Return the highest scoring potential answer element:
    // +1 if it's all numeric
    // +1 if the previous element is null
    const bestAnswer = (elements: cheerio.Cheerio) => {
        return elements.length < 2
            ? elements
            : elements.eq([...Array(elements.length).keys()].reduce((pv, cv) => {
                const bestScore = (/^\d+$/.test(elements.eq(pv).text()) ? 1 : 0)
                    + (elements[pv].prev === null ? 1 : 0);
                const thisScore = (/^\d+$/.test(elements.eq(cv).text()) ? 1 : 0)
                    + (elements[cv].prev === null ? 1 : 0);
                return thisScore >= bestScore ? cv : pv;
            }));
    }

    const answer1 = bestAnswer($(`article:first p:has(em,code)`).find("em,code").find("em,code")).text();
    const answer2 = bestAnswer($(`article:last p:has(em,code)`).find("em,code").find("em,code")).text();

    return { inputs, answer1, answer2 };

}

export {
    AdditionalInfo,
    defaultSearchStrategy,
    Egdb,
    Example,
    getExamples
}