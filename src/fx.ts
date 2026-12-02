type Fx = { [key: string]: (string | number | Fx[])[] }
type FxContext = { readonly exampleIndex: number }
type FxData = string | number | (string | number)[] | undefined;
type ArgumentType = 'string' | 'integer' | 'number' | 'scalar';

const argumentsByOperation: Record<string, { types: ArgumentType[], optional?: number, rest?: ArgumentType }> = {
    add: { types: ['scalar', 'scalar'] },
    at: { types: ['integer'] },
    concat: { types: [], rest: 'string' },
    exampleIndex: { types: [] },
    format: { types: ['string'] },
    join: { types: ['string'] },
    length: { types: [] },
    match: { types: ['string', 'string'], optional: 1 },
    multiply: { types: ['number', 'number'] },
    parseInt: { types: [] },
    pick: { types: [], rest: 'integer' },
    product: { types: [] },
    replaceAll: { types: ['string', 'string'] },
    slice: { types: ['integer', 'integer'], optional: 1 },
    split: { types: ['string'] },
    substring: { types: ['integer', 'integer'], optional: 1 },
    sum: { types: [] },
    toString: { types: [] },
    toUpperCase: { types: [] },
    wrap: { types: [] }
};

function withContext(error: unknown, location: string) {
    const nativeError = types.isNativeError(error);
    const message = `${location}: ${nativeError ? error.message : String(error)}`;
    const options = { cause: error };
    if (nativeError && error.name === 'TypeError') return new TypeError(message, options);
    if (nativeError && error.name === 'RangeError') return new RangeError(message, options);
    if (nativeError && error.name === 'SyntaxError') return new SyntaxError(message, options);
    return new Error(message, options);
}

function validateArgument(value: unknown, type: ArgumentType, location: string) {
    const valid = type === 'string' ? typeof value === 'string'
        : type === 'integer' ? typeof value === 'number' && Number.isSafeInteger(value)
        : type === 'number' ? (typeof value === 'number' && Number.isFinite(value)) ||
            (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)))
        : typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value));
    if (!valid) throw new TypeError(`${location} must be ${type === 'integer' ? 'an integer' : `a ${type}`}`);
}

function validateArguments(id: string, args: unknown[], location: string, nested: boolean) {
    const contract = argumentsByOperation[id];
    const minimum = contract.types.length - (contract.optional ?? 0);
    const maximum = contract.rest ? Infinity : contract.types.length;
    if (args.length < minimum || args.length > maximum) {
        throw new TypeError(`${location}: ${id} ${maximum === 0 ? 'takes no arguments' : `expects ${minimum === maximum ? minimum : `${minimum} to ${maximum}`} arguments`}`);
    }
    args.forEach((arg, i) => {
        const path = `${location} argument ${i}`;
        if (nested && Array.isArray(arg)) validateFunctions(arg, path);
        else {
            const type = contract.types[i] ?? contract.rest;
            if (type === undefined) throw new TypeError(`${path} is not supported`);
            validateArgument(arg, type, path);
        }
    });
}

function validateFunctions(fxs: unknown, location = 'pipeline'): asserts fxs is Fx[] {
    if (!Array.isArray(fxs)) throw new TypeError(`${location} must be an array of transformation steps`);
    fxs.forEach((step: unknown, index) => {
        const path = `${location} step ${index}`;
        if (step === null || typeof step !== 'object' || Array.isArray(step) || Object.keys(step).length !== 1) {
            throw new TypeError(`${path} must contain exactly one operation`);
        }
        const [[id, args]] = Object.entries(step);
        if (id !== 'map' && !Object.hasOwn(argumentsByOperation, id)) throw new TypeError(`${path}: unknown operation "${id}"`);
        if (!Array.isArray(args)) throw new TypeError(`${path} (${id}) arguments must be an array`);
        if (id === 'map') {
            if (args.length !== 1) throw new TypeError(`${path}: map expects one pipeline argument`);
            validateFunctions(args[0], `${path} (map)`);
        } else {
            validateArguments(id, args, `${path} (${id})`, true);
            if (id === 'match' && typeof args[0] === 'string' && (args[1] === undefined || typeof args[1] === 'string')) {
                try {
                    new RegExp(args[0], args[1]);
                } catch (error) {
                    throw withContext(error, `${path} (match)`);
                }
            }
        }
    });
}

function interpolate(data: FxData, fxs: unknown, context?: FxContext): FxData {
    validateFunctions(fxs);
    for (const [index, fx] of fxs.entries()) {
        const [[id, [...args]]] = Object.entries(fx);
        try {
            if (id === 'exampleIndex') {
                if (context === undefined || !Number.isSafeInteger(context.exampleIndex) || context.exampleIndex < 0) {
                    throw new TypeError('exampleIndex requires a non-negative integer in the interpolation context');
                }
                data = context.exampleIndex;
            } else if (id === 'map') {
                if (!Array.isArray(data)) throw new TypeError('map requires an array');
                data = data.map((rowData, row) => {
                    try {
                        const result = interpolate(rowData, args[0], context);
                        if (typeof result !== 'string' && typeof result !== 'number') throw new TypeError('map must return a string or number for each row');
                        return result;
                    } catch (error) {
                        throw withContext(error, `map row ${row}`);
                    }
                });
            } else {
                const evaluated = args.map((arg, i) => {
                    if (!Array.isArray(arg)) return arg;
                    try {
                        return interpolate(data, arg, context);
                    } catch (error) {
                        throw withContext(error, `argument ${i}`);
                    }
                });
                validateArguments(id, evaluated, id, false);
                validateInput(data, id);
                data = ops[id].apply(data, evaluated);
                if (typeof data === 'number' && !Number.isFinite(data)) throw new RangeError(`${id} produced a non-finite number`);
            }
        } catch (error) {
            throw withContext(error, `step ${index} (${id})`);
        }
    }
    return data;
}

function validateInput(data: FxData, id: string) {
    if (['add', 'multiply'].includes(id)) return;
    if (['sum', 'product'].includes(id)) {
        validateNumericArray(data, id);
        return;
    }
    if (['at', 'pick', 'slice', 'join', 'format'].includes(id)) {
        if (!Array.isArray(data)) throw new TypeError(`${id} requires an array`);
        if (!data.every(value => typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value)))) {
            throw new TypeError(`${id} requires an array of strings or finite numbers`);
        }
    } else if (['length', 'toString', 'wrap'].includes(id)) {
        if (id === 'length' ? typeof data !== 'string' && !Array.isArray(data) : typeof data !== 'string' && typeof data !== 'number') {
            throw new TypeError(`${id} requires ${id === 'length' ? 'a string or array' : 'a string or number'}`);
        }
        if (typeof data === 'number' && !Number.isFinite(data)) throw new TypeError(`${id} requires a finite number`);
    } else if (typeof data !== 'string') throw new TypeError(`${id} requires a string`);
}

function validateNumericArray(data: unknown, operation: string): asserts data is number[] {
    if (!Array.isArray(data) || !data.every(value => typeof value === 'number' && Number.isFinite(value))) {
        throw new TypeError(`${operation} requires an array of finite numbers`);
    }
    if (data.length === 0) throw new RangeError(`${operation} requires a nonempty array`);
}

const ops: { [key: string]: Function } = {
    add(lhs: string | number, rhs: string | number): string | number {
        return typeof lhs === 'string' || typeof rhs === 'string' ? String(lhs) + String(rhs) : lhs + rhs;
    },
    at(this: (string | number)[], index: number) {
        if (index < -this.length || index >= this.length) throw new RangeError(`at index ${index} is out of range for array length ${this.length}`);
        const result = this.at(index);
        if (result === undefined) throw new Error(`at index ${index} has no value`);
        return result;
    },
    concat(this: string, ...str: string[]) { return this.concat(...str); },
    format(this: (string | number)[], template: string) {
        return template.replace(/\{(\d+)\}/g, (placeholder, digits: string) => {
            const index = Number(digits);
            if (!Number.isSafeInteger(index) || index >= this.length) {
                throw new RangeError(`format placeholder ${placeholder} is out of range for array length ${this.length}`);
            }
            return String(this[index]);
        });
    },
    join(this: string[], separator: string) { return this.join(separator); },
    length(this: string[]) { return this.length; },
    match(this: string, pattern: string, flags?: string) {
        const result = this.match(new RegExp(pattern, flags));
        if (result === null) throw new Error('match found no results');
        return result;
    },
    multiply(multiplicand: string | number, multiplier: string | number) { return Number(multiplicand) * Number(multiplier); },
    parseInt(this: string) {
        const result = parseInt(this);
        if (!Number.isFinite(result)) throw new TypeError('parseInt could not parse a number');
        return result;
    },
    pick(this: (string | number)[], ...indexes: number[]) {
        return indexes.map(index => {
            if (index < -this.length || index >= this.length) {
                throw new RangeError(`pick index ${index} is out of range for array length ${this.length}`);
            }
            return this[index < 0 ? this.length + index : index];
        });
    },
    product(this: number[]) {
        return this.reduce((product, value) => product * value);
    },
    replaceAll(this: string, oldValue: string, newValue: string) { return this.replaceAll(oldValue, newValue); },
    slice(this: string[], start: number, end?: number) { return this.slice(start, end); },
    split(this: string, separator: string) { return this.split(separator); },
    substring(this: string, start: number, end?: number) { return this.substring(start, end); },
    sum(this: number[]) {
        return this.reduce((sum, value) => sum + value);
    },
    toString(this: number) { return this.toString(); },
    toUpperCase(this: string) { return this.toUpperCase(); },
    wrap(this: string | number) {
        return [this];
    },
}

export {
    Fx,
    FxContext,
    FxData,
    interpolate,
    validateFunctions,
    withContext
}
import { types } from 'node:util';
