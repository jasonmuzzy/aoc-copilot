import { load } from 'cheerio';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Egdb, getExamples } from '../src/examples';
import * as mut from '../src/fx';

/**
 * Run with `npm run test` or `npx jest fx.test.ts`
 */
describe('Unit tests', () => {
    test('add', () => {
        expect(mut.interpolate(undefined, [{ 'add': [1, 2] }])).toEqual(3);
        expect(mut.interpolate(undefined, [{ 'add': ['1', '2'] }])).toEqual('12');
    });
    test('at', () => {
        expect(mut.interpolate(['13', '42', '99'], [{ 'at': [1] }])).toEqual('42');
    });
    test('concat', () => {
        expect(mut.interpolate('10 players; last marble is worth 1618', [{ 'concat': [' points'] }])).toEqual('10 players; last marble is worth 1618 points');
    });
    test('format substitutes positional values in any order with repetition', () => {
        expect(mut.interpolate(['first', 42, ''], [
            { 'format': ['{1}: {0}/{0}/{2}'] }
        ])).toBe('42: first/first/');
    });
    test('format preserves literal text and does not interpret substituted values', () => {
        expect(mut.interpolate(['$&{1}\n'], [
            { 'format': ['{0}literal {name} {0+1}'] }
        ])).toBe('$&{1}\nliteral {name} {0+1}');
        expect(mut.interpolate([], [{ 'format': ['literal'] }])).toBe('literal');
        expect(mut.interpolate([], [{ 'format': [''] }])).toBe('');
    });
    test.each(['{1}', '{99999999999999999999}'])('format rejects missing placeholder %s', template => {
        expect(() => mut.interpolate(['first'], [{ 'format': [template] }])).toThrow(RangeError);
    });
    test('format rejects non-array input and missing or non-string templates', () => {
        expect(() => mut.interpolate('first', [{ 'format': ['{0}'] }])).toThrow('format requires an array');
        expect(() => mut.interpolate(['first'], [{ 'format': [] }])).toThrow(/format.*expects 1 arguments/);
        expect(() => mut.interpolate(['first'], [{ 'format': [42] }])).toThrow(/format.*argument 0 must be a string/);
    });
    test('join', () => {
        expect(mut.interpolate(['1,2,3,', '4,5,6,', '7,8,9', ''], [{ 'join': [''] }])).toEqual('1,2,3,4,5,6,7,8,9');
    });
    test('length', () => {
        expect(mut.interpolate(['13', '42', '99'], [{ 'length': [] }])).toEqual(3);
    });
    test('match', () => {
        expect(mut.interpolate('10 + 20 = 30', [{ 'match': ['\\d+$', 'g'] }])).toEqual(['30']);
    });
    test('multiply', () => {
        expect(mut.interpolate(undefined, [{ 'multiply': [6, 7] }])).toEqual(42);
    });
    test('parseInt', () => {
        expect(mut.interpolate('42', [{ 'parseInt': [] }])).toEqual(42);
    });
    test('sum and product aggregate numbers without string coercion', () => {
        expect(mut.interpolate([2, -3, 0.5], [{ 'sum': [] }])).toBe(-0.5);
        expect(mut.interpolate([2, -3, 0.5], [{ 'product': [] }])).toBe(-3);
        expect(mut.interpolate([2, 0, 3], [{ 'product': [] }])).toBe(0);
        for (const operation of ['sum', 'product']) {
            expect(mut.interpolate([42], [{ [operation]: [] }])).toBe(42);
        }
    });
    test.each(['sum', 'product'])('%s rejects empty arrays, non-numeric values, and non-arrays', operation => {
        expect(() => mut.interpolate([], [{ [operation]: [] }])).toThrow(/requires a nonempty array/);
        for (const input of [['1', 2], [NaN], [Infinity], '12', undefined]) {
            expect(() => mut.interpolate(input, [{ [operation]: [] }])).toThrow(/requires an array of finite numbers/);
        }
    });
    test('pick preserves requested order, duplicates, negative indexes, and value types', () => {
        expect(mut.interpolate(['13', 42, '99'], [{ 'pick': [2, 0, -2, 2, -3] }])).toEqual(['99', '13', 42, '99', '13']);
    });
    test('pick with no indexes returns an empty array', () => {
        expect(mut.interpolate(['13'], [{ 'pick': [] }])).toEqual([]);
        expect(mut.interpolate([], [{ 'pick': [] }])).toEqual([]);
    });
    test.each([3, -4])('pick rejects out-of-range index %s', index => {
        expect(() => mut.interpolate(['13', '42', '99'], [{ 'pick': [index] }])).toThrow(RangeError);
    });
    test.each([0.5, NaN, Infinity, '1'])('pick rejects non-integer index %s', index => {
        expect(() => mut.interpolate(['13', '42'], [{ 'pick': [index] }])).toThrow(/pick.*argument 0 must be an integer/);
    });
    test.each(['13', 42, undefined])('pick rejects non-array input %s', input => {
        expect(() => mut.interpolate(input, [{ 'pick': [0] }])).toThrow('pick requires an array');
    });
    test('replaceAll', () => {
        expect(mut.interpolate('a\nb\nc\n\n1\n2\n3\n', [{ 'replaceAll': ['\n', ''] }])).toEqual('abc123');
    });
    test('slice', () => {
        expect(mut.interpolate(['13', '42', '99'], [{ 'slice': [1, 2] }])).toEqual(['42']);
    });
    test('split', () => {
        expect(mut.interpolate('a\nb\nc\n\n1\n2\n3\n', [{ 'split': ['\n\n'] }])).toEqual(['a\nb\nc', '1\n2\n3\n']);
    });
    test('substring', () => {
        expect(mut.interpolate('start middle end', [{ 'substring': [6, 12] }])).toEqual('middle');
    });
    test('toString', () => {
        expect(mut.interpolate(42, [{ 'toString': [] }])).toEqual('42');
    });
    test('toUpperCase', () => {
        expect(mut.interpolate("o", [{ 'toUpperCase': [] }])).toEqual('O');
    });
    test.each(['hello', '', 'a\nb\n', 42, 0])('wrap preserves scalar value %s as one array element', input => {
        expect(mut.interpolate(input, [{ 'wrap': [] }])).toEqual([input]);
    });
    test('wrap rejects arrays and missing values', () => {
        expect(() => mut.interpolate(['hello'], [{ 'wrap': [] }])).toThrow('wrap requires a string or number');
        expect(() => mut.interpolate(undefined, [{ 'wrap': [] }])).toThrow('wrap requires a string or number');
    });
});

describe('Integration tests', () => {
    test('format wrap builds a single input line from extracted values', () => {
        expect(mut.interpolate(['10', '1618'], [
            { 'format': ['{0} players; last marble is worth {1} points'] },
            { 'wrap': [] }
        ])).toEqual(['10 players; last marble is worth 1618 points']);
    });

    describe('Validation and contextual errors', () => {
        const definition: Egdb = {
            reason: 'Synthetic validation test',
            part1length: 1,
            inputs: { selector: 'pre code', indexes: [0] },
            answers: { selector: 'p em', indexesOrLiterals: [0] }
        };
        const html = '<article><pre><code>input\n</code></pre><p><code><em>42</em></code></p></article>';
        const missing = Object.assign(new Error('Missing definition'), { code: 'ENOENT' });

        afterEach(() => jest.restoreAllMocks());

        test.each([
            [null, /pipeline must be an array/],
            [[{}], /step 0 must contain exactly one operation/],
            [[{ length: [], wrap: [] }], /exactly one operation/],
            [[{ toString: 'invalid' }], /arguments must be an array/],
            [[{ constructor: [] }], /unknown operation "constructor"/],
            [[{ replaceAll: ['x'] }], /expects 2 arguments/],
            [[{ map: [[] , []] }], /map expects one pipeline/],
            [[{ match: ['['] }], /step 0 \(match\)/]
        ])('rejects malformed pipeline %#', (pipeline, expected) => {
            expect(() => mut.interpolate('input', pipeline)).toThrow(expected);
        });

        test('reports nested argument and map row paths while preserving error types and causes', () => {
            expect(() => mut.interpolate(['input'], [
                { 'add': [[{ 'at': [2] }], 1] }
            ])).toThrow(/step 0 \(add\): argument 0: step 0 \(at\).*out of range/);
            expect(() => mut.interpolate(['1', 'invalid'], [
                { 'map': [[{ 'parseInt': [] }]] }
            ])).toThrow(/step 0 \(map\): map row 1: step 0 \(parseInt\)/);
            try {
                mut.interpolate([], [{ 'at': [0] }]);
                throw new Error('Expected interpolation to fail');
            } catch (error) {
                expect(error).toBeInstanceOf(RangeError);
                expect(error).toHaveProperty('cause');
            }
        });

        test('rejects missing regex matches, invalid chaining, and non-finite arithmetic', () => {
            expect(() => mut.interpolate('input', [{ 'match': ['\\d+'] }])).toThrow(/step 0 \(match\): match found no results/);
            expect(() => mut.interpolate('input', [{ 'map': [[{ 'length': [] }]] }])).toThrow(/map requires an array/);
            expect(() => mut.interpolate(undefined, [{ 'multiply': [Number.MAX_VALUE, 2] }])).toThrow(/produced a non-finite number/);
            expect(() => mut.interpolate('input', [{ 'concat': [42] }])).toThrow(/argument 0 must be a string/);
            expect(mut.interpolate('input', [{ 'concat': ['-', 'suffix'] }])).toBe('input-suffix');
        });

        test.each([
            [{ ...definition, part1length: 2 }, /part1length/],
            [{ ...definition, answers: { selector: 'p em', indexesOrLiterals: [] } }, /answers must have 1 index entries/],
            [{ ...definition, inputs: { selector: 'code', indexes: ['0'] } }, /inputs index entry 0/],
            [{ ...definition, inputs: { ...definition.inputs, transforms: [{ functions: [], appliesTo: [1] }] } }, /appliesTo index 1 is out of range/],
            [{ ...definition, inputs: { ...definition.inputs, transforms: [{ functions: [], appliesTo: [0] }, { functions: [], appliesTo: [0] }] } }, /overlaps.*example 0/],
            [{ ...definition, additionalInfos: { key: 'steps', selector: 'code', indexes: [] } }, /additionalInfos must have 1 index entries/]
        ])('does not silently fall back for malformed definition %#', async (invalid, expected) => {
            const read = jest.spyOn(fs, 'readFile').mockResolvedValue(JSON.stringify(invalid));
            await expect(getExamples(2015, 20, true, load(html))).rejects.toThrow(expected);
            expect(read).toHaveBeenCalledTimes(1);
        });

        test('includes puzzle, field, example, and step for transformation and output errors', async () => {
            const invalid = structuredClone(definition);
            invalid.answers.transforms = [{ functions: [{ match: ['\\d+'] }, { at: [2] }], appliesTo: [0] }];
            await expect(getExamples(2015, 20, true, load(html), invalid)).rejects.toThrow(/EGDB 2015 day 20: answers example 0: step 1 \(at\)/);
            invalid.answers.transforms = [{ functions: [{ length: [] }], appliesTo: [0] }];
            await expect(getExamples(2015, 20, true, load(html), invalid)).rejects.toThrow(/answers example 0: pipeline result after step 0 must return a string/);
            invalid.answers.indexesOrLiterals = [1];
            await expect(getExamples(2015, 20, true, load(html), invalid)).rejects.toThrow(/answers example 0: selector index 1 is out of range/);
        });

        test('validates inactive pipelines before part-one-only extraction', async () => {
            const invalid = structuredClone(definition);
            invalid.inputs.indexes.push(0);
            invalid.answers.indexesOrLiterals.push(0);
            invalid.answers.transforms = [{ functions: [{ match: ['['] }], appliesTo: [1] }];
            await expect(getExamples(2015, 20, true, load(html), invalid)).rejects.toThrow(/EGDB 2015 day 20: answers.transforms\[0\].functions step 0 \(match\)/);
        });

        test('only missing definition files trigger default extraction', async () => {
            const read = jest.spyOn(fs, 'readFile').mockRejectedValue(missing);
            await expect(getExamples(2015, 20, true, load(html))).resolves.toEqual([{ part: 1, inputs: ['input'], answer: '42' }]);
            expect(read).toHaveBeenCalledTimes(2);
            read.mockReset().mockRejectedValue(Object.assign(new Error('Denied'), { code: 'EACCES' }));
            await expect(getExamples(2015, 20, true, load(html))).rejects.toThrow(/EGDB 2015 day 20: Denied/);
            expect(read).toHaveBeenCalledTimes(1);
        });

        test('handles real filesystem ENOENT errors across Jest runtimes', async () => {
            const directory = await fs.mkdtemp(join(tmpdir(), 'aocc-validation-'));
            const readFile = fs.readFile;
            try {
                jest.spyOn(fs, 'readFile').mockImplementation(() => readFile(join(directory, 'missing.json'), 'utf8'));
                await expect(getExamples(2015, 20, true, load(html))).resolves.toEqual([{ part: 1, inputs: ['input'], answer: '42' }]);
            } finally {
                await fs.rm(directory, { recursive: true, force: true });
            }
        });

        test('surfaces malformed primary JSON and suppression definitions', async () => {
            const read = jest.spyOn(fs, 'readFile').mockResolvedValue('{');
            await expect(getExamples(2015, 20, true, load(html))).rejects.toThrow(/EGDB 2015 day 20/);
            expect(read).toHaveBeenCalledTimes(1);
            read.mockReset().mockRejectedValueOnce(missing).mockResolvedValueOnce('{"20":[3]}');
            await expect(getExamples(2015, 20, true, load(html))).rejects.toThrow(/EGDB 2015 day 20 no-examples: no-examples entry/);
        });

        test('allows an explicit empty selection when counting zero items', async () => {
            const empty = structuredClone(definition);
            delete empty.answers.selector;
            empty.answers.indexesOrLiterals = [[]];
            empty.answers.transforms = [{ functions: [{ length: [] }, { toString: [] }], appliesTo: [0] }];
            await expect(getExamples(2015, 20, true, load(html), empty)).resolves.toEqual([{ part: 1, inputs: ['input'], answer: '0' }]);
        });

        test('allows selector-free literal answers alongside independent additional-info selection', async () => {
            const literal: Egdb = {
                ...definition,
                answers: { indexesOrLiterals: ['0'] },
                additionalInfos: { key: 'steps', selector: 'p em', indexes: [0] }
            };
            await expect(getExamples(2015, 20, true, load(html), literal)).resolves.toEqual([
                { part: 1, inputs: ['input'], answer: '0', additionalInfo: { steps: '42' } }
            ]);
        });

        test.each([
            { indexesOrLiterals: [0] },
            { indexesOrLiterals: [[0]] },
            { indexesOrLiterals: ['0', 0] }
        ])('requires an answer selector for HTML lookups %#', async ({ indexesOrLiterals }) => {
            const invalid: Egdb = {
                ...definition,
                inputs: { ...definition.inputs, indexes: indexesOrLiterals.map(() => 0) },
                answers: { indexesOrLiterals }
            };
            await expect(getExamples(2015, 20, true, load(html), invalid)).rejects.toThrow('answers.selector is required for HTML index lookups');
        });

        test('rejects null answer selectors even for literals', async () => {
            const invalid = { ...definition, answers: { selector: null, indexesOrLiterals: ['0'] } };
            jest.spyOn(fs, 'readFile').mockResolvedValue(JSON.stringify(invalid));
            await expect(getExamples(2015, 20, true, load(html))).rejects.toThrow('answers.selector must be a nonempty string');
        });
    });
    test('exampleIndex works in nested arguments and remains the example index inside map', () => {
        const context = Object.freeze({ exampleIndex: 1 });
        expect(mut.interpolate(['first', 'second'], [
            { 'at': [[{ 'exampleIndex': [] }]] }
        ], context)).toBe('second');
        expect(mut.interpolate(['a', 'b', 'c'], [
            { 'map': [[{ 'exampleIndex': [] }, { 'toString': [] }]] }
        ], context)).toEqual(['1', '1', '1']);
    });
    test('exampleIndex rejects missing or invalid context and arguments', () => {
        expect(() => mut.interpolate(undefined, [{ 'exampleIndex': [] }])).toThrow(/exampleIndex requires/);
        for (const exampleIndex of [-1, 0.5, NaN, Infinity]) {
            expect(() => mut.interpolate(undefined, [{ 'exampleIndex': [] }], { exampleIndex })).toThrow(/exampleIndex requires/);
        }
        expect(() => mut.interpolate(undefined, [{ 'exampleIndex': [0] }], { exampleIndex: 0 })).toThrow('exampleIndex takes no arguments');
    });
    test.each([true, false])('extraction supplies exampleIndex to every field across parts (part1only=%s)', async part1only => {
        const select: mut.Fx[] = [{ 'at': [[{ 'exampleIndex': [] }]] }];
        const textSelect: mut.Fx[] = [{ 'split': ['\n'] }, ...select];
        const definition: Egdb = {
            reason: 'Synthetic example-index test',
            part1length: 1,
            inputs: {
                selector: '#inputs', indexes: [0, 0],
                transforms: [{ functions: [...select, { 'wrap': [] }], appliesTo: [0, 1] }]
            },
            answers: {
                selector: '#answers', indexesOrLiterals: [0, 0],
                transforms: [{ functions: textSelect, appliesTo: [0, 1] }]
            },
            additionalInfos: {
                key: 'steps', selector: '#steps', indexes: [0, 0],
                transforms: [{ functions: textSelect, appliesTo: [0, 1] }]
            }
        };
        const $ = load('<pre id="inputs">first\nsecond</pre><pre id="answers">10\n20</pre><pre id="steps">3\n4</pre>');
        const expected = [
            { part: 1, inputs: ['first'], answer: '10', additionalInfo: { steps: '3' } },
            { part: 2, inputs: ['second'], answer: '20', additionalInfo: { steps: '4' } }
        ];
        await expect(getExamples(2015, 20, part1only, $, definition)).resolves.toEqual(part1only ? expected.slice(0, 1) : expected);
    });
    test('join wrap returns a single input line without regex matching', () => {
        expect(mut.interpolate(['10', '1618'], [
            { 'join': [' players; last marble is worth '] },
            { 'concat': [' points'] },
            { 'wrap': [] }
        ])).toEqual(['10 players; last marble is worth 1618 points']);
    });
    test('match pick join', () => {
        expect(mut.interpolate('values: 13, 42, 99', [
            { 'match': ['\\d+', 'g'] },
            { 'pick': [2, 0, 1] },
            { 'join': [','] }
        ])).toEqual('99,13,42');
    });
    test('join concat', () => {
        expect(mut.interpolate(['10', '1618'], [{ 'join': [' players; last marble is worth '] }, { 'concat': [' points'] }])).toEqual('10 players; last marble is worth 1618 points');
    });
    test('join match', () => {
        expect(mut.interpolate(['1,2,3,', '4,5,6,', '7,8,9', ''], [{ 'join': [''] }, { 'match': ['.+', 'g'] }])).toEqual(['1,2,3,4,5,6,7,8,9']);
    });
    test('map substring', () => {
        expect(mut.interpolate(['-a-', '-b-', '-c-'], [{ 'map': [[{ 'substring': [1, 2] }]] }])).toEqual(['a', 'b', 'c']);
    });
    test('match at', () => {
        expect(mut.interpolate('10 + 20 = 30', [{ 'match': ['\\d+$', 'g'] }, { 'at': [0] }])).toEqual('30');
    });
    test('multiply at', () => {
        expect(mut.interpolate(['10', '22'], [{ 'multiply': [[{ 'at': [0] }], [{ 'at': [1] }]] }, { 'toString': [] }])).toEqual('220');
    });
    test('split length toString', () => {
        expect(mut.interpolate('row 1\nrow2\nrow3', [{ 'split': ['\n'] }, { 'length': [] }, { 'toString': [] }])).toEqual('3');
    });
    test('map (parseInt) sum toString', () => {
        expect(mut.interpolate(['1', '2'], [
            {
                'map': [
                    [{ 'parseInt': [] }]
                ]
            },
            { 'sum': [] },
            { 'toString': [] }
        ])).toEqual('3');
    });
    test('split slice map (parseInt) product toString', () => {
        expect(mut.interpolate('a\nb\n13\n42\n99\nc\nd\n', [
            { 'split': ['\n'] },
            { 'slice': [2, 5] },
            {
                'map': [
                    [{ 'parseInt': [] }]
                ]
            },
            { 'product': [] },
            { 'toString': [] }
        ])).toEqual('54054');
    });
    test('substring toUpperCase', () => {
        expect(mut.interpolate('The letter o', [{ 'substring': [11] }, { 'toUpperCase': [] }])).toEqual('O');
    });
});
