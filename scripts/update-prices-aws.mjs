// Rebuilds data/prices-aws.json.gz from the public AWS price list (no key needed).
// Run it before a release: npm run prices:aws   (one region, for a quick check: npm run prices:aws -- eu-west-1)
// The files are streamed: the one for EC2 is several hundred MB per region.
import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';

const BASE = 'https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws';
/** Region, and how its usage types start: "EUC1-BoxUsage:m7i.large". us-east-1 mostly has no start at all. */
const REGIONS = {
    'us-east-1': 'USE1', 'us-east-2': 'USE2', 'us-west-2': 'USW2', 'ca-central-1': 'CAN1',
    'eu-west-1': 'EUW1|EU', 'eu-west-2': 'EUW2', 'eu-west-3': 'EUW3', 'eu-central-1': 'EUC1', 'eu-north-1': 'EUN1',
    'ap-south-1': 'APS3', 'ap-southeast-1': 'APS1', 'ap-southeast-2': 'APS2', 'ap-northeast-1': 'APN1',
};
/** What the rules in src/pricing/aws.ts ask for: usage types without the region in front. */
const KEEP = {
    AmazonEC2: /^(BoxUsage:.+|EBS:VolumeUsage(\.(gp2|gp3|io2|piops|sc1|st1))?|EBS:VolumeP-IOPS\.(gp3|piops|io2(\.tier[23])?)|EBS:VolumeP-Throughput\.gp3|NatGateway-(Hours|Bytes))$/,
    AWSELB: /^(LoadBalancerUsage|LCUUsage|DataProcessing-Bytes)$/,
    AmazonVPC: /^(PublicIPv4:InUseAddress|VpcEndpoint-(GWLBE-)?(Hours|Bytes)|TransitGateway-(Hours|Bytes)|VPN-Usage-Hours:ipsec\.1|ClientVPN-(Endpoint|Connection)Hours)$/,
    AWSNetworkFirewall: /^(Endpoint-Hour|Traffic-GB-Processed)$/,
    AmazonRoute53: /^(ResolverNetworkInterface|HostedZone|DNS-Queries)$/,
    AWSGlobalAccelerator: /^Global-Accelerator-fixed-fee$/,
    awswaf: /^(WebACLV2|RuleV2|RequestV2-Tier1)$/,
    AmazonEKS: /^AmazonEKS-Hours:perCluster$/,
    AmazonECS: /^Fargate-/,
    AWSLambda: /^(Request|Lambda-GB-Second|Lambda-Provisioned-Concurrency)(-ARM)?$/,
    AmazonECR: /^TimedStorage-ByteHrs$/,
    AmazonS3: /^(TimedStorage-ByteHrs|Requests-Tier[12])$/,
    AmazonEFS: /^(TimedStorage(-Z)?-ByteHrs|ProvisionedTP-MiBpsHrs)$/,
    AmazonRDS: /^((InstanceUsage|InstanceUsageIOOptimized|Multi-AZUsage|MirrorUsage):db\..+|RDS:(Multi-AZ-|Mirror-)?(GP[23]-Storage|GP3-(PIOPS|Throughput)|PIOPS(-Storage(-IO2)?)?|IO2-PIOPS|StorageUsage)|Aurora:(ServerlessV2(IOOptimized)?Usage|StorageUsage|StorageIOUsage|IO-OptimizedStorageUsage))$/,
    AmazonDocDB: /^(InstanceUsage(IOOptimized)?:db\..+|StorageUsage|IO-OptimizedStorageUsage)$/,
    AmazonNeptune: /^(InstanceUsage(IOOptimized)?:db\..+|StorageUsage|IO-OptimizedStorageUsage)$/,
    AmazonElastiCache: /^NodeUsage:cache\..+$/,
    AmazonDynamoDB: /^((IA-)?(Read|Write)(CapacityUnit-Hrs|RequestUnits)|(IA-)?TimedStorage-ByteHrs)$/,
    AmazonES: /^(ESInstance:.+|ES:(GP2-Storage|GP3-Storage|GP3-PIOPS|GP3-Provisioned-ThroughPut|Magnetic-Storage|PIOPS|PIOPS-Storage|Managed-Storage))$/,
    AmazonMSK: /^((Kafka|Express)\.[a-z]\w+\.\w+|Kafka\.Storage\.GP2)$/,
    AmazonMQ: /^((Multi-AZ|Single-AZ|RabbitMQ-3-Instance|RabbitMQ-Single-Instance)Usage:mq\..+|TimedStorage-(EBS|RabbitMQ)-ByteHrs)$/,
    AmazonRedshift: /^(Node:.+|RMS:.+)$/,
    AmazonKinesis: /^(Storage-ShardHour|OnDemand-StreamHour|PutRequestPayloadUnits)$/,
    awskms: /^KMS-(Keys|Requests)$/,
    AWSSecretsManager: /^AWSSecretsManager-(Secrets|APIRequests)$/,
    AmazonCloudWatch: /^(DataProcessing-Bytes|TimedStorage-ByteHrs|CW:(AlarmMonitorUsage|HighResAlarmMonitorUsage|CompositeAlarmMonitorUsage))$/,
};
/** RDS sells every engine and licence under its own operation number: only the ones Terraform's `engine` can name with a licence included or free. */
const DATABASES = /^CreateDBInstance(:00(02|05|10|11|12|14|15|16|18|19|20|21))?$/;

/** One line of the CSV file. Every field is quoted or empty. */
function fields(line) {
    const out = [];
    for (let i = 0; i < line.length; i++) {
        if (line[i] !== '"') { const end = line.indexOf(',', i); out.push(line.slice(i, end < 0 ? line.length : end)); i = end < 0 ? line.length : end; continue; }
        let text = '';
        for (i++; line[i] !== '"' || line[i + 1] === '"'; i++) { text += line[i]; if (line[i] === '"') { i++; } }
        out.push(text);
        i++;
    }
    return out;
}

/** The units of 25 services, in the spelling the rest of the extension reads. */
function unit(raw, price, from) {
    if (/requests?$|^IOs$|queries$|requestunits$/i.test(raw)) { return ['1M', price * 1e6, from / 1e6]; }
    if (/(^|-)(hrs?|hours?)$|^hourly$|^shardhour$|^streamhr$/i.test(raw)) { return ['1 Hour', price, from]; }
    if (/^GB-?mo|^GB-month/i.test(raw)) { return ['1 GB/Month', price, from]; }
    if (/^(GB|GigaBytes)$/i.test(raw)) { return ['1 GB', price, from]; }
    if (/^Lambda-GB-Second$/i.test(raw)) { return ['1 GB Second', price, from]; }
    if (/mo(nth)?$|^(keys|secrets|alarms|metrics|hosted ?zones?)$/i.test(raw)) { return ['1/Month', price, from]; }
    throw new Error(`Unit not known: ${raw}`);
}

/** A file as it comes in. A connection that says nothing for 20 seconds is replaced, and the new one goes on where it was. */
async function* download(url) {
    let got = 0, etag;
    for (let failed = 0; ;) {
        const stop = new AbortController();
        let clock = setTimeout(() => stop.abort(), 20000);
        try {
            const res = await fetch(url, { signal: stop.signal, headers: { 'accept-encoding': 'identity', ...(got && { range: `bytes=${got}-`, 'if-match': etag }) } });
            if (res.status !== (got ? 206 : 200)) { throw new Error(`${url} answered ${res.status}`); }
            etag ??= res.headers.get('etag');
            for await (const chunk of res.body) {
                clearTimeout(clock);
                got += chunk.length;
                failed = 0;
                yield chunk;
                clock = setTimeout(() => stop.abort(), 20000);
            }
            return;
        } catch (e) { if (++failed === 5) { throw e; } } finally { clearTimeout(clock); }
    }
}

/** A bill says db.m5.2xl where Terraform says db.m5.2xlarge, but not for every size. Secrets Manager has three spellings, by region. */
const oneSpelling = meter => meter.replace(/(\.\d*xl)(?=$|\.tpc)/, '$1arge').replace(/^(AWSSecretsManager)-?(Secret|APIRequest)s?$/, '$1-$2s');

async function read(service, region) {
    const own = new Map(), start = new RegExp(`^(?:${REGIONS[region] ?? region}|${region})-`);
    let at;
    for await (const line of createInterface({ input: Readable.from(download(`${BASE}/${service}/current/${region}/index.csv`)), crlfDelay: Infinity })) {
        if (!at) { if (line.startsWith('"SKU"')) { at = Object.fromEntries(fields(line).map((name, i) => [name, i])); } continue; }
        // Most lines are reservations and dedicated hosts: skip those before taking the line apart.
        if (!line.includes('"OnDemand"') || service === 'AmazonEC2' && line.includes('"Compute Instance') && !line.includes('BoxUsage:')) { continue; }
        const f = fields(line), get = name => f[at[name]] ?? '';
        if (get('TermType') !== 'OnDemand' || get('Currency') !== 'USD') { continue; }
        const meter = oneSpelling(get('usageType').replace(start, '')), price = Number(get('PricePerUnit')), operation = get('operation');
        if (!KEEP[service].test(meter)) { continue; }
        if (meter.startsWith('BoxUsage:') && !(get('Tenancy') === 'Shared' && get('CapacityStatus') === 'Used' && get('Pre Installed S/W') === 'NA' && /^RunInstances(:0002)?$/.test(operation))) { continue; }
        if (service === 'AmazonRDS' && !DATABASES.test(operation)) { continue; }
        const [name, each, from] = unit(get('Unit'), price, Number(get('StartingRange') || 0));
        const key = `${operation}|${meter}|${from}`, same = own.get(key);
        if (same && same[7] !== each) { throw new Error(`Two prices for ${service} ${region} ${key}: ${same[7]} and ${each}`); }
        own.set(key, [service, region, operation, '', meter, '', name, Number(each.toPrecision(10)), from]);
    }
    // A free start is per account and not per resource ("the first 25 GB"), so the paid price counts from zero.
    for (const [key, row] of own) {
        const next = row[7] === 0 && row[8] === 0 && [...own.values()].filter(r => r !== row && r[2] === row[2] && r[4] === row[4]).sort((a, b) => a[8] - b[8])[0];
        if (next) { next[8] = 0; own.delete(key); }
    }
    const rows = [...own.values()].filter(r => r[7] > 0);
    console.log(`${region}  ${service}: ${rows.length}`);
    return rows;
}

const regions = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(REGIONS);
/** Sold worldwide: these prices stand in a file of their own. */
const WORLDWIDE = [['AmazonRoute53', 'aws-other'], ['AWSGlobalAccelerator', 'aws-other']];
const jobs = [...regions.flatMap(r => Object.keys(KEEP).filter(s => s !== 'AWSGlobalAccelerator').map(s => [s, r])), ...WORLDWIDE];
const rows = [];
await Promise.all(Array.from({ length: 10 }, async () => { for (let job; (job = jobs.shift());) { rows.push(...await read(...job)); } }));
rows.sort((a, b) => a.join('|') < b.join('|') ? -1 : 1);
const file = gzipSync(JSON.stringify({ date: new Date().toISOString().slice(0, 10), regions, rows }), { level: 9 });
writeFileSync(new URL('../data/prices-aws.json.gz', import.meta.url), file);
console.log(`${rows.length} prices, ${Math.round(file.length / 1024)} KB`);
