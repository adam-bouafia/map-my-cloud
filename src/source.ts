/** Reads code from disk, or as it would be after an edit that nobody made yet. */
import * as fs from 'fs';
import * as path from 'path';

let edited = new Map<string, string>();

/** VS Code leaves the mark at the start of a file out too, so places in the text are the same. */
export function readCode(file: string): string {
    const text = edited.get(path.resolve(file));
    if (text !== undefined) { return text; }
    // A pipe or a device never ends, so reading one would freeze the editor.
    if (!fs.statSync(file).isFile()) { throw new Error(`${file} is not a normal file`); }
    return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
}

/** Runs `use` as if these files, by full path, held these texts. Nothing is written. */
export function withTexts<T>(texts: Map<string, string>, use: () => T): T {
    edited = texts;
    try { return use(); } finally { edited = new Map(); }
}
