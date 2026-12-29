// Rebuilds data/prices-google.json.gz (no key needed): npm run prices:google
// Google only gives its price list to people with a key of their own, so this reads the open list that Nils Knieling makes from it:
// https://github.com/Cyclenerd/google-cloud-pricing-cost-calculator (Apache License 2.0, see data/prices-google.LICENSE.txt)
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const LIST = 'https://raw.githubusercontent.com/Cyclenerd/google-cloud-pricing-cost-calculator/master/pricing.yml';
const GKE = 'https://cloud.google.com/kubernetes-engine/pricing';
const HOURS = 730;

/** The list only uses nested names with plain values, so it needs no YAML library. Anything else in it is an error. */
function parse(text) {
    const root = {}, open = [[-1, root]];
    for (const line of text.split('\n')) {
        const [, space, name, value] = /^( *)([\w. -]+?):(?: +(.*))?$/.exec(line) ?? [];
        if (name === undefined) { continue; }
        while (open.at(-1)[0] >= space.length) { open.pop(); }
        const into = open.at(-1)[1];
        if (value !== undefined && !/^[|>]/.test(value)) { into[name] = value.replace(/^'(.*)'$/, '$1'); continue; }
        open.push([space.length, into[name] = {}]);
    }
    return root;
}

async function get(url) {
    const answer = await fetch(url);
    if (!answer.ok) { throw new Error(`${url} answered ${answer.status}`); }
    return answer.text();
}

const [yaml, gke] = await Promise.all([process.argv[2] ? readFileSync(process.argv[2], 'utf8') : get(LIST), get(GKE)]);
const list = parse(yaml), regions = Object.keys(list.region);
const rows = [];
const add = (service, region, product, meter, unit, price) => {
    if (price === undefined) { return; }
    const amount = Number(price);
    if (!Number.isFinite(amount) || amount <= 0) { throw new Error(`${meter} in ${region} costs ${price}`); }
    rows.push([service, region, product, '', meter, '', unit, amount, 0]);
};
/** One row per region in which it is sold. */
const each = (cost, row) => { for (const [region, price] of Object.entries(cost)) { row(region, price); } };

const VM = 'Google Compute Engine';
const { instance, license, network, storage } = list.compute;
/** Compared with Google's own pages on 29 December 2026, 485 of 493 machine sizes were the same. These were 13% too low, so they stay out. */
const WRONG = /^g4-standard-(6|12|24)$/;
for (const [type, { cost }] of Object.entries(instance)) {
    if (WRONG.test(type)) { continue; }
    // Some machines get a discount when they run all month. That price is only right per month.
    each(cost, (region, { hour, month }) => month - hour * HOURS < -0.01 ? add(VM, region, 'Machines', type, '1/Month', month) : add(VM, region, 'Machines', type, '1 Hour', hour));
}
for (const [type, { cost }] of Object.entries(license)) { each(cost, (system, { hour }) => add(VM, 'global', 'Licences', `${system}:${type}`, '1 Hour', hour)); }
const DISKS = { hdd: 'pd-standard', balanced: 'pd-balanced', ssd: 'pd-ssd', extreme: 'pd-extreme', 'hyperdisk-extreme': 'hyperdisk-extreme', local: 'local-ssd', 'hdd-replicated': 'regional pd-standard', 'balanced-replicated': 'regional pd-balanced', 'ssd-replicated': 'regional pd-ssd' };
for (const [key, meter] of Object.entries(DISKS)) { each(storage[key].cost, (region, { month }) => add(VM, region, 'Disks', meter, '1 GB/Month', month)); }
each(network.ip.vm.cost, (region, { hour }) => add(VM, region, 'Network', 'External address in use', '1 Hour', hour));
each(network.ip.unused.cost, (region, { hour }) => add(VM, region, 'Network', 'External address not in use', '1 Hour', hour));
// The list gives the highest price, which a gateway reaches at 32 machines.
each(network.nat.gateway.cost, (region, { hour }) => add(VM, region, 'Network', 'NAT gateway per machine', '1 Hour', hour / 32));
each(network.nat.data.cost, (region, { month }) => add(VM, region, 'Network', 'NAT data', '1 GB', month));
each(network.vpn.tunnel.cost, (region, { hour }) => add(VM, region, 'Network', 'VPN tunnel', '1 Hour', hour));
for (const [product, classes] of [['Storage', list.storage.bucket], ['Retrieval', list.storage.retrieval]]) {
    for (const [name, { cost }] of Object.entries(classes)) {
        const [, kind] = /^(standard|nearline|coldline|archiv)(-dual|-multi)?$/.exec(name) ?? [];
        if (kind) { each(cost, (region, { month }) => add('Google Cloud Storage', region, product, kind.replace(/v$/, 've'), product === 'Storage' ? '1 GB/Month' : '1 GB', month)); }
    }
}
// Not in the list, and the same for every cluster in the world. Google's own page says it in a sentence.
const fee = /flat cluster management fee of (?:<[^>]+>)*\$(\d+\.\d+) per cluster per hour/.exec(gke)?.[1];
if (!fee) { throw new Error(`${GKE} no longer says what a cluster costs`); }
add('Google Kubernetes Engine', 'global', 'Kubernetes Engine', 'Cluster management fee', '1 Hour', fee);

const date = new Date(Number(list.about.timestamp) * 1000).toISOString().slice(0, 10);
if (Object.keys(instance).length < 500 || regions.length < 40) { throw new Error('The list is not complete'); }
const file = gzipSync(JSON.stringify({ date, regions, rows }), { level: 9 });
writeFileSync(new URL('../data/prices-google.json.gz', import.meta.url), file);
console.log(`${rows.length} prices of ${date} for ${regions.length} regions, ${Math.round(file.length / 1024)} KB`);
