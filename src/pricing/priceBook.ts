/**
 * List prices. Those of AWS and Google always come from the lists that ship with the extension: AWS only offers files of
 * hundreds of MB, and Google asks everyone for a key of their own. Those of Azure come from Microsoft's public Retail Prices API (no key, no sign-in).
 * Order: memory, disk cache, live API, and the snapshot that ships with the extension.
 *
 * Everything is read in US dollars and converted once at the end. The API can answer in euros itself, but it rounds
 * to four decimals, which turns small prices per second or per GB into zero. It uses one fixed rate for all its
 * prices, so the rate is read from its most expensive disk.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import type { Cloud } from '../terraform';

interface PriceQuery { service: string; region: string; product?: string; armSku?: string; /** Reservations instead of pay-as-you-go. */ term?: boolean }
export interface PriceRow { product: string; sku: string; meter: string; unit: string; price: number; from: number; armSku?: string; years?: number }

/** Thrown when live prices are needed and the API cannot be reached. */
export class PricesUnavailable extends Error {}

const API = 'https://prices.azure.com/api/retail/prices';
const FRESH_MS = 7 * 24 * 3600 * 1000;
const PARALLEL = 6;

type SnapshotRow = [service: string, region: string, product: string, sku: string, meter: string, armSku: string, unit: string, price: number, from: number];
interface Snapshot { date: string; regions: string[]; /** Every region Azure has, also those without bundled prices. */ places?: string[]; rates: Record<string, number>; rows: SnapshotRow[] }
interface Bundle { snapshot: Snapshot; index: Map<string, SnapshotRow[]> }
type Cache = Record<string, { at: number; rows: PriceRow[] }>;
const RATE_METER: PriceQuery = { service: 'Storage', region: 'eastus', product: 'Premium SSD Managed Disks' };
type Fetch = (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<any> }>;

export interface PriceBookOptions { snapshotFile: string; cacheDir?: string; live: boolean; currency: string; fetch?: Fetch; now?: () => number }

export class PriceBook {
    readonly currency: string;
    /** Date of the oldest price used, as YYYY-MM-DD. */
    asOf = '';
    private readonly bundles: { [cloud in Cloud]?: Bundle } = {};
    private cache: Cache = {};
    private dirty = false;
    private pending = new Map<string, Promise<PriceRow[]>>();
    private running = 0;
    private waiting: (() => void)[] = [];
    private readonly now: () => number;

    constructor(private readonly o: PriceBookOptions) {
        this.now = o.now ?? Date.now;
        this.currency = o.currency;
        const file = this.cacheFile();
        if (file && fs.existsSync(file)) {
            try { this.cache = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { this.cache = {}; }
        }
    }

    get live(): boolean { return this.o.live; }

    private cacheFile(): string | undefined {
        return this.o.live && this.o.cacheDir ? path.join(this.o.cacheDir, 'prices.json') : undefined;
    }

    save(): void {
        const file = this.cacheFile();
        if (!file || !this.dirty) { return; }
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify(this.cache));
        this.dirty = false;
    }

    /** What one US dollar is worth in the chosen currency, at Microsoft's own rate. */
    async rate(): Promise<number> {
        if (this.currency === 'USD') { return 1; }
        if (!this.o.live) {
            const rate = this.bundle().snapshot.rates[this.currency];
            if (!rate) { throw new Error(`No exchange rate for ${this.currency}`); }
            return rate;
        }
        const p80 = async (currency?: string) => (await this.rows(RATE_METER, currency)).find(r => r.meter === 'P80 LRS Disk')?.price;
        const [usd, other] = await Promise.all([p80(), p80(this.currency)]);
        if (!usd || !other) { throw new PricesUnavailable(`no exchange rate for ${this.currency}`); }
        return other / usd;
    }

    rows(q: PriceQuery, currency = 'USD'): Promise<PriceRow[]> {
        const key = [q.service, q.region, q.product ?? '', q.armSku ?? '', currency, ...(q.term ? ['term'] : [])].join('|');
        let found = this.pending.get(key);
        if (!found) { this.pending.set(key, found = this.load(q, key, currency)); }
        return found;
    }

    private async load(q: PriceQuery, key: string, currency: string): Promise<PriceRow[]> {
        const cloud = sellerOf(q.service);
        if (cloud !== 'azure' || !this.o.live) { this.seen(this.bundle(cloud).snapshot.date); return this.fromSnapshot(q); }
        // Sizes and regions come from the user's code and can hold anything, so only names from Microsoft's own list are sent.
        if (!this.bundle().snapshot.places!.includes(q.region) && !this.official(1, q.region)) { return []; }
        if (q.product && !this.official(2, q.product) || q.armSku && !this.official(5, q.armSku)) {
            const all = await this.rows({ ...q, product: undefined, armSku: undefined }, currency);
            return all.filter(r => (!q.product || r.product === q.product) && (!q.armSku || r.armSku?.toLowerCase() === q.armSku.toLowerCase()));
        }
        const cached = this.cache[key];
        if (cached && this.now() - cached.at < FRESH_MS) { this.seen(day(cached.at)); return cached.rows; }
        try {
            const rows = await this.download(q, currency);
            this.cache[key] = { at: this.now(), rows };
            this.dirty = true;
            this.seen(day(this.now()));
            return rows;
        } catch (e: any) {
            if (cached) { this.seen(day(cached.at)); return cached.rows; }
            throw new PricesUnavailable(e?.message ?? String(e));
        }
    }

    private seen(date: string): void { if (!this.asOf || date < this.asOf) { this.asOf = date; } }

    private async download(q: PriceQuery, currency: string): Promise<PriceRow[]> {
        const quote = (s: string) => `'${s.replace(/'/g, "''")}'`;
        const filter = [
            `serviceName eq ${quote(q.service)}`, `armRegionName eq ${quote(q.region)}`, `priceType eq '${q.term ? 'Reservation' : 'Consumption'}'`,
            q.product && `productName eq ${quote(this.official(2, q.product)!)}`, q.armSku && `armSkuName eq ${quote(this.official(5, q.armSku)!)}`
        ].filter(Boolean).join(' and ');
        const rows: PriceRow[] = [];
        let url: string | undefined = `${API}?currencyCode=${quote(currency)}&$filter=${encodeURIComponent(filter)}`;
        while (url) {
            const page = await this.get(url);
            for (const r of page.Items ?? []) {
                rows.push({ product: r.productName, sku: r.skuName, meter: r.meterName, unit: r.unitOfMeasure, price: r.retailPrice, from: r.tierMinimumUnits, ...(r.armSkuName ? { armSku: r.armSkuName } : {}), ...(r.reservationTerm ? { years: parseInt(r.reservationTerm) } : {}) });
            }
            url = typeof page.NextPageLink === 'string' && page.NextPageLink.startsWith('https://prices.azure.com') ? page.NextPageLink : undefined;
        }
        return rows;
    }

    private async get(url: string): Promise<any> {
        if (this.running >= PARALLEL) { await new Promise<void>(go => this.waiting.push(go)); }
        this.running++;
        try {
            const call: Fetch = this.o.fetch ?? (globalThis as any).fetch;
            for (let attempt = 0; ; attempt++) {
                const res = await call(url, { signal: AbortSignal.timeout(15000) });
                if (res.ok) { return await res.json(); }
                if (attempt === 2 || (res.status !== 429 && res.status < 500)) { throw new Error(`The price service answered ${res.status}`); }
                await new Promise(r => setTimeout(r, 1500 * (attempt + 1)));
            }
        } finally {
            this.running--;
            this.waiting.shift()?.();
        }
    }

    private bundle(cloud: Cloud = 'azure'): Bundle {
        return this.bundles[cloud] ??= open(path.join(path.dirname(this.o.snapshotFile), `prices-${cloud}.json.gz`));
    }

    /** The day of the bundled prices. */
    get date(): string { return this.bundle().snapshot.date; }

    /** True when the bundled prices know this region. */
    bundled(region: string, cloud?: Cloud): boolean { return this.bundle(cloud).snapshot.regions.includes(region); }

    private fromSnapshot(q: PriceQuery): PriceRow[] {
        if (q.term) { return []; }
        return (this.bundle(sellerOf(q.service)).index.get(`${q.service}|${q.region}`) ?? [])
            .filter(r => (!q.product || r[2] === q.product) && (!q.armSku || r[5].toLowerCase() === q.armSku.toLowerCase()))
            .map(([, , product, sku, meter, , unit, price, from]) => ({ product, sku, meter, unit, price, from }));
    }

    /** A region, product or size as Microsoft writes it, or undefined when it is not in its list. The API compares capitals, Terraform does not. */
    private official(column: 1 | 2 | 5, name: string): string | undefined {
        const lower = name.toLowerCase();
        return this.bundle().snapshot.rows.find(r => r[column].toLowerCase() === lower)?.[column];
    }
}

/** AWS names its services AmazonEC2, AWSLambda or awskms, and ours for Google start with its name. Azure has none like that. */
const sellerOf = (service: string): Cloud => /^(Amazon|AWS|aws)/.test(service) ? 'aws' : /^Google /.test(service) ? 'google' : 'azure';

function open(file: string): Bundle {
    const snapshot: Snapshot = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8')), index = new Map<string, SnapshotRow[]>();
    for (const r of snapshot.rows) {
        const key = `${r[0]}|${r[1]}`, at = index.get(key);
        if (at) { at.push(r); } else { index.set(key, [r]); }
    }
    return { snapshot, index };
}

const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
