/** What the price rules of the three clouds share. A rule never guesses a tier. What it assumes it writes down as a note; what it cannot know it refuses. */
import { Unknown } from '../hcl';
import { Attrs, Resource, list } from '../terraform';
import type { PriceRow } from './priceBook';

export interface Line {
    label: string;
    service: string;
    product?: string;
    armSku?: string;
    sku?: string | string[];
    meter?: string | string[];
    where?: (r: PriceRow) => boolean;
    /** Overrides the region of the resource, for meters that are sold worldwide. */
    region?: string;
    qty: number;
    /** Set for what depends on use: the name to fill in under mapMyCloud.cost.usage. */
    usage?: string;
    /** Tried when no meter matches this line. */
    or?: Line;
}
export type Billing = { lines: Line[] } | { free: string } | { included: string } | { usage: string };

export class NotPriceable extends Error {}

/** A value that nobody has filled in yet must not turn into a default. */
export function certain(v: any, name: string): any {
    if (v instanceof Unknown) { throw new NotPriceable(`${name} is ${v.source}, which has no value yet`); }
    return v;
}

export class Context {
    readonly notes = new Set<string>();
    constructor(readonly resource: Resource, readonly attrs: Attrs, readonly all: Map<string, Resource>) {}

    /** Bicep and ARM do not use Terraform's names, so there the words are written out. */
    private named(path: string): string { return /\.tf$/.test(this.resource.file) ? path : path.replace(/[._]/g, ' '); }
    raw(path: string): any { return path.split('.').reduce((v, k) => list(v)[0]?.[k], this.attrs as any); }

    private value(path: string, fallback: any): any {
        const v = certain(this.raw(path), this.named(path));
        if (v === undefined || v === null || v === '') {
            if (fallback === undefined) { throw new NotPriceable(`${this.named(path)} is not set`); }
            return fallback;
        }
        return v;
    }
    str(path: string, fallback?: string): string { return String(this.value(path, fallback)); }
    num(path: string, fallback?: number): number {
        const n = Number(this.value(path, fallback));
        if (!Number.isFinite(n)) { throw new NotPriceable(`${this.named(path)} is not a number`); }
        return n;
    }
    flag(path: string, fallback = false): boolean { return String(this.value(path, fallback)) === 'true'; }
    note(text: string): void { this.notes.add(text); }

    /** The resource this one points at, by type. */
    target(type: RegExp, from = this.resource): Resource | undefined {
        return from.refs.map(r => this.all.get(r.to)).find(r => r && type.test(r.type));
    }
    /** How many instances of the matching types point at this resource. */
    children(type: RegExp): number {
        let n = 0;
        for (const r of this.all.values()) { if (type.test(r.type) && r.refs.some(x => x.to === this.resource.address)) { n += r.instances.length; } }
        return n;
    }
}

export type Rule = (c: Context) => Billing;
export const GB = (n: number) => `${n.toLocaleString('en-US')} GB`;
export const times = (n: number, what: string) => n === 1 ? what : `${n} × ${what}`;
