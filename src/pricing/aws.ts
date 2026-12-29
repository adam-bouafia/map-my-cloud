/**
 * How each AWS resource is billed. A meter is the usage type on an AWS bill without its region ("BoxUsage:m7i.large"),
 * a product is the operation on that bill ("RunInstances:0002" is Windows).
 */
import { Unknown } from '../hcl';
import { Resource, known, list } from '../terraform';
import { Billing, Context, GB, Line, NotPriceable, Rule, times } from './rules';

type Part = Omit<Line, 'service'>;
/** Meters with one price for the whole world. */
const WORLD = 'aws-other';
const lines = (service: string, ...parts: Part[]): Billing => ({ lines: parts.map(p => ({ service, ...p })) });
const once = (service: string, label: string, meter: string, product?: string): Rule => () => lines(service, { label, meter, product, qty: 1 });
const byUse = (reason: string): Rule => () => ({ usage: reason });

/** How many subnets an argument names. A list of ids is only known after `terraform apply`, the subnets behind it are not a secret. */
function subnets(c: Context, path = 'subnet_ids'): number {
    const given = known(c.raw(path));
    if (Array.isArray(given) && given.length) { return given.length; }
    const found = c.resource.refs.filter(r => r.via === path.split('.')[0]).map(r => c.all.get(r.to)).filter(r => r?.type === 'aws_subnet');
    const n = found.reduce((sum, r) => sum + r!.instances.length, 0);
    if (!n) { c.note('The number of subnets is not known yet: counted as one'); }
    return n || 1;
}

// ---------- Machines and disks ----------

function instance(type: string, qty: number, windows: boolean, label = 'Instance'): Line {
    return { label: `${label}: ${times(qty, type)}${windows ? ', Windows licence included' : ''}`, service: 'AmazonEC2', product: `RunInstances${windows ? ':0002' : ''}`, meter: `BoxUsage:${type}`, qty };
}

const VOLUMES: Record<string, string> = { gp2: 'EBS:VolumeUsage.gp2', gp3: 'EBS:VolumeUsage.gp3', io1: 'EBS:VolumeUsage.piops', io2: 'EBS:VolumeUsage.io2', st1: 'EBS:VolumeUsage.st1', sc1: 'EBS:VolumeUsage.sc1', standard: 'EBS:VolumeUsage' };

function volume(type: string, gb: number, iops: number, mbps: number, qty: number, label: string): Line[] {
    if (!VOLUMES[type]) { throw new NotPriceable(`Unknown disk type ${type}`); }
    const base = { service: 'AmazonEC2' };
    const out: Line[] = [{ ...base, label: `${label}: ${times(qty, `${GB(gb)} ${type}`)}`, meter: VOLUMES[type], qty: gb * qty }];
    const add = (n: number, what: string, meter: string, unit = 1) => { if (n > 0) { out.push({ ...base, label: `${label}: ${times(qty, `${n.toLocaleString('en-US')} ${what}`)}`, meter, qty: n * qty / unit }); } };
    // Every gp3 disk comes with 3,000 IOPS and 125 MB/s.
    if (type === 'gp3') { add(iops - 3000, 'extra IOPS', 'EBS:VolumeP-IOPS.gp3'); add(mbps - 125, 'extra MB/s', 'EBS:VolumeP-Throughput.gp3', 1024); }
    if (type === 'io1') { add(iops, 'IOPS', 'EBS:VolumeP-IOPS.piops'); }
    if (type === 'io2') {
        add(Math.min(iops, 32000), 'IOPS', 'EBS:VolumeP-IOPS.io2');
        add(Math.min(iops, 64000) - 32000, 'IOPS over 32,000', 'EBS:VolumeP-IOPS.io2.tier2');
        add(iops - 64000, 'IOPS over 64,000', 'EBS:VolumeP-IOPS.io2.tier3');
    }
    return out;
}

/** A disk block of an instance or a launch template. */
function blockDisk(c: Context, block: any, qty: number, label: string, usual: number): Line[] {
    const at = (name: string) => {
        const v = block?.[name];
        if (v instanceof Unknown) { throw new NotPriceable(`${name} is ${v.source}, which has no value yet`); }
        return v ?? undefined;
    };
    const size = at('volume_size'), type = at('volume_type');
    if (size === undefined) { c.note(`${label} size not set: counted as ${usual} GB`); }
    if (type === undefined) { c.note(`${label} type not set: counted as gp3`); }
    return volume(String(type ?? 'gp3'), Number(size ?? usual), Number(at('iops') ?? 0), Number(at('throughput') ?? 0), qty, label);
}

/** Only the name of an image can tell what runs on it. */
function isWindows(c: Context): boolean {
    const image = c.raw('ami') ?? c.raw('image_id'), words = image instanceof Unknown ? image.source : String(image ?? '');
    const windows = /windows/i.test(words) || known(c.raw('get_password_data')) === true;
    c.note(windows ? 'Counted as Windows, because its image says so' : 'Counted as Linux without a paid subscription');
    return windows;
}

function refuseSpecial(c: Context): void {
    if (c.str('instance_market_options.market_type', '') === 'spot') { throw new NotPriceable('Spot prices change all the time'); }
    const tenancy = c.str(c.raw('placement') ? 'placement.tenancy' : 'tenancy', 'default');
    if (tenancy !== 'default') { throw new NotPriceable('No price rule for dedicated machines yet'); }
}

const context = (r: Resource, all: Map<string, Resource>) => new Context(r, r.instances[0]?.attrs ?? {}, all);
const template = (c: Context): Context | undefined => { const r = c.target(/^aws_launch_(template|configuration)$/); return r && context(r, c.all); };

function machine(c: Context): Billing {
    const from = template(c);
    [c, from].forEach(x => x && refuseSpecial(x));
    const own = known(c.raw('instance_type')) || c.raw('instance_type') instanceof Unknown || !from ? c : from;
    const windows = isWindows(c.raw('ami') === undefined && from ? from : c);
    from?.notes.forEach(n => c.note(n));
    const out = [instance(own.str('instance_type'), 1, windows), ...blockDisk(c, list(c.attrs.root_block_device)[0], 1, 'Root disk', windows ? 30 : 8)];
    for (const d of list(c.attrs.ebs_block_device)) { out.push(...blockDisk(c, d, 1, 'Extra disk', 8)); }
    if (c.flag('associate_public_ip_address')) { out.push(address(1)); }
    return { lines: out };
}

/** Machines that a group starts from a launch template. */
function fromTemplate(c: Context, types: any, qty: number, windows?: boolean): Line[] {
    const from = template(c);
    if (from) { refuseSpecial(from); }
    const type = known(types) ?? (from ? from.str('instance_type') : undefined);
    if (!type) { throw new NotPriceable('The machine size is not known yet'); }
    const win = windows ?? (from ? isWindows(from) : false);
    const disks = list(from?.attrs.block_device_mappings).map(b => list(b?.ebs)[0]).filter(Boolean);
    const root = list(from?.attrs.root_block_device)[0];
    const out = [instance(String(type), qty, win, 'Machines'), ...(disks.length ? disks : [root]).flatMap((d, i) => blockDisk(c, d, qty, i ? 'Extra disk' : 'Root disk', win ? 30 : 8))];
    const open = (at?: any) => String(known(at?.associate_public_ip_address)) === 'true';
    if (open(from?.attrs) || open(list(from?.attrs.network_interfaces)[0])) { out.push(address(qty)); }
    from?.notes.forEach(n => c.note(n));
    return out;
}

function scalingGroup(c: Context): Billing {
    const mixed = c.raw('mixed_instances_policy');
    if (mixed) {
        if (Number(known(c.raw('mixed_instances_policy.instances_distribution.on_demand_percentage_above_base_capacity')) ?? 100) < 100) { throw new NotPriceable('Spot prices change all the time'); }
        c.note('Several machine sizes are allowed: priced as the first');
    }
    const wanted = known(c.raw('desired_capacity')), n = wanted === undefined ? c.num('min_size') : Number(wanted);
    if (wanted === undefined) { c.note('desired_capacity not set: priced at min_size'); }
    return { lines: fromTemplate(c, list(c.raw('mixed_instances_policy.launch_template.override'))[0]?.instance_type, n) };
}

function nodeGroup(c: Context): Billing {
    if (c.str('capacity_type', 'ON_DEMAND') === 'SPOT') { throw new NotPriceable('Spot prices change all the time'); }
    const n = c.num('scaling_config.desired_size'), windows = /^WINDOWS/.test(c.str('ami_type', '')), types = c.raw('instance_types');
    if (types instanceof Unknown) { throw new NotPriceable(`instance_types is ${types.source}, which has no value yet`); }
    if (list(types).length > 1) { c.note('Several machine sizes are allowed: priced as the first'); }
    if (template(c)) { return { lines: fromTemplate(c, list(types)[0], n, windows) }; }
    if (!list(types).length) { c.note('instance_types not set: AWS uses t3.medium'); }
    const gb = c.num('disk_size', windows ? 50 : 20);
    return { lines: [instance(String(known(list(types)[0]) ?? 't3.medium'), n, windows, 'Nodes'), ...volume('gp3', gb, 0, 0, n, 'Node disk')] };
}

// ---------- Containers and functions ----------

/** ECS writes a quarter of a processor as 256, "256" or ".25 vCPU", and 512 MB as 512, "512" or "0.5 GB". */
const amount = (text: string, word: RegExp) => word.test(text) ? parseFloat(text) : Number(text) / 1024;

function fargate(c: Context): Billing {
    const strategy = list(c.raw('capacity_provider_strategy')).map(s => known(s?.capacity_provider));
    if (c.str('launch_type', '') !== 'FARGATE' && !strategy.includes('FARGATE')) {
        if (strategy.includes('FARGATE_SPOT')) { throw new NotPriceable('Spot prices change all the time'); }
        return { included: 'Runs on the machines of its cluster' };
    }
    if (strategy.includes('FARGATE_SPOT')) { c.note('Part of it runs on Spot for less: priced as if none does'); }
    const found = c.target(/^aws_ecs_task_definition$/);
    if (!found) { throw new NotPriceable('Its task definition is not in this code'); }
    const task = context(found, c.all), n = c.num('desired_count', 0);
    if (!known(c.raw('desired_count'))) { c.note('desired_count not set: Terraform starts none'); }
    const cpu = amount(task.str('cpu'), /vcpu/i), memory = amount(task.str('memory'), /gb/i), windows = /^WINDOWS/.test(task.str('runtime_platform.operating_system_family', 'LINUX'));
    const kind = windows ? 'Fargate-Windows' : task.str('runtime_platform.cpu_architecture', 'X86_64') === 'ARM64' ? 'Fargate-ARM' : 'Fargate';
    const extra = task.num('ephemeral_storage.size_in_gib', 20) - 20;
    return lines('AmazonECS',
        { label: `${times(n, `${cpu} vCPU`)}`, meter: `${kind}-vCPU-Hours:perCPU`, qty: n * cpu },
        { label: `${times(n, `${memory} GB memory`)}`, meter: `${kind}-GB-Hours`, qty: n * memory },
        ...(windows ? [{ label: 'Windows licence', meter: 'Fargate-Windows-OS-Hours:perCPU', qty: n * cpu }] : []),
        ...(extra > 0 ? [{ label: `${times(n, `${extra} GB extra storage`)}`, meter: 'Fargate-EphemeralStorage-GB-Hours', qty: n * extra }] : []));
}

const arm = (c: Context) => list(known(c.raw('architectures'))).includes('arm64') ? '-ARM' : '';

// ---------- Network ----------

const address = (n: number): Line => ({ label: times(n, 'Public IPv4 address'), service: 'AmazonVPC', meter: 'PublicIPv4:InUseAddress', qty: n });

function loadBalancer(c: Context): Billing {
    const kind = c.str('load_balancer_type', 'application'), product = `LoadBalancing:${kind.charAt(0).toUpperCase()}${kind.slice(1)}`;
    const out: Line[] = [
        { label: `${kind.charAt(0).toUpperCase()}${kind.slice(1)} load balancer`, service: 'AWSELB', product, meter: 'LoadBalancerUsage', qty: 1 },
        { label: 'Capacity units (LCU hours)', service: 'AWSELB', product, meter: 'LCUUsage', qty: 0, usage: 'lcu_hours' }];
    // A balancer on the internet has an address in every subnet. Elastic IPs are resources with a price of their own.
    const mapped = list(c.attrs.subnet_mapping), ownAddress = mapped.some(m => m?.allocation_id !== undefined);
    if (kind !== 'gateway' && !c.flag('internal') && !ownAddress && !/without-public-ipv4/.test(c.str('ip_address_type', 'ipv4'))) {
        out.push(address(mapped.length || subnets(c, 'subnets')));
    }
    return { lines: out };
}

function endpoint(c: Context): Billing {
    const kind = c.str('vpc_endpoint_type', 'Gateway');
    if (kind === 'Gateway') { return { free: 'Gateway endpoints are free' }; }
    if (kind !== 'Interface' && kind !== 'GatewayLoadBalancer') { throw new NotPriceable(`No price rule for ${kind} endpoints yet`); }
    const gwlb = kind === 'Interface' ? '' : 'GWLBE-', n = subnets(c);
    return lines('AmazonVPC', { label: times(n, `${kind} endpoint`), product: 'VpcEndpoint', meter: `VpcEndpoint-${gwlb}Hours`, qty: n },
        { label: 'Data processed (GB)', product: 'VpcEndpoint', meter: `VpcEndpoint-${gwlb}Bytes`, qty: 0, usage: 'data_gb' });
}

const transit = (kind: string, label: string): Part => ({ label, product: `TransitGateway${kind}`, meter: 'TransitGateway-Hours', qty: 1 });

// ---------- Databases ----------

/** The operation numbers on an RDS bill, per engine. The second is how newer machine families are listed. */
const ENGINES: Record<string, string[]> = {
    mysql: ['0002'], postgres: ['0014'], mariadb: ['0018'], 'aurora-mysql': ['0016'], 'aurora-postgresql': ['0021'],
    'sqlserver-ex': ['0010'], 'sqlserver-web': ['0011', '0401'], 'sqlserver-se': ['0012', '0402'], 'sqlserver-ee': ['0015'],
    'oracle-se2 license-included': ['0020'], 'oracle-se2 bring-your-own-license': ['0019'], 'oracle-ee bring-your-own-license': ['0005'],
};

function operations(c: Context, engine: string): string[] {
    const name = engine.replace(/-cdb$/, ''), found = ENGINES[/^oracle/.test(name) ? `${name} ${c.str('license_model', name === 'oracle-ee' ? 'bring-your-own-license' : undefined)}` : name];
    if (!found) { throw new NotPriceable(`No price rule for ${engine}`); }
    return found.map(n => `CreateDBInstance:${n}`);
}

function database(c: Context): Billing {
    const source = c.target(/^aws_db_instance$/), first = source && context(source, c.all);
    const inherit = (path: string, fallback?: string) => known(c.raw(path)) === undefined && !(c.raw(path) instanceof Unknown) && first ? first.str(path, fallback) : c.str(path, fallback);
    const engine = inherit('engine'), size = c.str('instance_class'), microsoft = /^sqlserver/.test(engine);
    const twice = c.flag('multi_az'), place = !twice ? '' : microsoft ? 'Mirror-' : 'Multi-AZ-';
    const meter = !twice ? [`InstanceUsage:${size}`] : microsoft ? [`MirrorUsage:${size}`, `Multi-AZUsage:${size}`] : [`Multi-AZUsage:${size}`];
    const base = { service: 'AmazonRDS', label: `${engine} ${size.replace(/^db\./, '')}${twice ? ', two zones' : ''}`, meter, qty: 1 };
    const [usual, newer] = operations(c, engine);
    const out: Line[] = [{ ...base, product: usual, ...(newer ? { or: { ...base, product: newer } } : {}) }];

    const gb = Number(inherit('allocated_storage')), iops = Number(inherit('iops', '0')), mbps = Number(inherit('storage_throughput', '0')), type = inherit('storage_type', iops ? 'io1' : 'gp2');
    const names: Record<string, string> = { gp2: 'GP2-Storage', gp3: 'GP3-Storage', io1: 'PIOPS-Storage', io2: 'PIOPS-Storage-IO2', standard: 'StorageUsage' };
    if (!names[type]) { throw new NotPriceable(`Unknown storage type ${type}`); }
    const add = (n: number, what: string, name: string) => { if (n > 0) { out.push({ label: `${n.toLocaleString('en-US')} ${what}`, service: 'AmazonRDS', meter: `RDS:${place}${name}`, qty: n }); } };
    add(gb, `GB ${type} storage`, names[type]);
    // Bigger gp3 storage is spread over four volumes, and each brings its own free speed. SQL Server does not do that.
    const big = !microsoft && gb >= (/^oracle/.test(engine) ? 200 : 400);
    if (type === 'gp3') { add(iops - (big ? 12000 : 3000), 'extra IOPS', 'GP3-PIOPS'); add(mbps - (big ? 500 : 125), 'extra MB/s', 'GP3-Throughput'); }
    if (type === 'io1') { add(iops, 'IOPS', 'PIOPS'); }
    if (type === 'io2') { add(iops, 'IOPS', 'IO2-PIOPS'); }
    c.note('Backups larger than the database itself come on top');
    return { lines: out };
}

const optimised = (c?: Context) => /iopt1$/.test(String(known(c?.raw('storage_type')) ?? ''));

/** Aurora, DocumentDB and Neptune: the cluster has the storage, its instances the machines. */
function clusterInstance(service: string, type: RegExp): Rule {
    return c => {
        const found = c.target(type), cluster = found && context(found, c.all), fast = optimised(cluster) ? 'IOOptimized' : '', size = c.str('instance_class');
        const engine = service === 'AmazonRDS' ? known<string>(c.raw('engine')) ?? cluster?.str('engine') ?? c.str('engine') : '', product = engine ? operations(c, engine)[0] : undefined;
        if (size !== 'db.serverless') { return lines(service, { label: `${engine ? `${engine} ` : ''}${size.replace(/^db\./, '')}`, product, meter: `InstanceUsage${fast}:${size}`, qty: 1 }); }
        if (service !== 'AmazonRDS' || !cluster) { throw new NotPriceable('No price rule for this serverless database yet'); }
        const least = cluster.num('serverlessv2_scaling_configuration.min_capacity');
        c.note(`Priced at its smallest size. It grows to ${known(cluster.raw('serverlessv2_scaling_configuration.max_capacity')) ?? '?'} ACU when it is busy`);
        return lines(service, { label: `${engine} serverless, ${least} ACU`, product, meter: `Aurora:ServerlessV2${fast}Usage`, qty: least });
    };
}

function cluster(service: string): Rule {
    return c => {
        const start = service === 'AmazonRDS' ? 'Aurora:' : '', fast = optimised(c);
        if (known(c.raw('db_cluster_instance_class'))) { throw new NotPriceable('No price rule for Multi-AZ DB clusters yet'); }
        return lines(service, { label: 'Data stored (GB)', meter: `${start}${fast ? 'IO-OptimizedStorageUsage' : 'StorageUsage'}`, qty: 0, usage: 'storage_gb' },
            ...(fast || service !== 'AmazonRDS' ? [] : [{ label: 'Reads and writes to storage', meter: `${start}StorageIOUsage`, qty: 0, usage: 'io_requests' }]));
    };
}

function cache(c: Context, engine: string, nodes: number): Billing {
    const product = { memcached: 'CreateCacheCluster:0001', redis: 'CreateCacheCluster:0002', valkey: 'CreateCacheCluster:Valkey' }[engine], size = c.str('node_type');
    if (!product) { throw new NotPriceable(`No price rule for ${engine}`); }
    return lines('AmazonElastiCache', { label: `${engine}: ${times(nodes, size.replace(/^cache\./, ''))}`, product, meter: `NodeUsage:${size}`, qty: nodes });
}

function dynamo(c: Context): Billing {
    const rare = c.str('table_class', 'STANDARD') === 'STANDARD' ? '' : 'IA-';
    const storage: Part = { label: 'Data stored (GB)', meter: `${rare}TimedStorage-ByteHrs`, qty: 0, usage: 'storage_gb' };
    if (list(c.attrs.replica).length) { c.note('Copies in other regions come on top'); }
    if (c.str('billing_mode', 'PROVISIONED') === 'PAY_PER_REQUEST') {
        return lines('AmazonDynamoDB', { label: 'Reads', meter: `${rare}ReadRequestUnits`, qty: 0, usage: 'read_requests' }, { label: 'Writes', meter: `${rare}WriteRequestUnits`, qty: 0, usage: 'write_requests' }, storage);
    }
    const index = (path: string) => list(c.attrs.global_secondary_index).reduce((n, g) => n + Number(known(g?.[path]) ?? 0), 0);
    const reads = c.num('read_capacity') + index('read_capacity'), writes = c.num('write_capacity') + index('write_capacity');
    c.note('The first 25 read and 25 write units of an account are free: not taken off here');
    return lines('AmazonDynamoDB', { label: `${reads} read units`, meter: `${rare}ReadCapacityUnit-Hrs`, qty: reads }, { label: `${writes} write units`, meter: `${rare}WriteCapacityUnit-Hrs`, qty: writes }, storage);
}

function search(c: Context): Billing {
    const bare = (path: string, fallback?: string) => c.str(path, fallback).replace(/\.(search|elasticsearch)$/, ''), n = c.num('cluster_config.instance_count', 1);
    const node = (label: string, size: string, qty: number): Part => ({ label: `${label}: ${times(qty, size)}`, meter: `ESInstance:${size}`, qty });
    const out = [node('Data nodes', bare('cluster_config.instance_type'), n)];
    if (c.flag('cluster_config.dedicated_master_enabled')) { out.push(node('Master nodes', bare('cluster_config.dedicated_master_type'), c.num('cluster_config.dedicated_master_count', 3))); }
    if (c.flag('cluster_config.warm_enabled')) { out.push(node('Warm nodes', bare('cluster_config.warm_type'), c.num('cluster_config.warm_count'))); }
    if (c.flag('ebs_options.ebs_enabled')) {
        const type = c.str('ebs_options.volume_type', 'gp2'), gb = c.num('ebs_options.volume_size') * n;
        const meter = ({ gp2: 'ES:GP2-Storage', gp3: 'ES:GP3-Storage', io1: 'ES:PIOPS-Storage', standard: 'ES:Magnetic-Storage' } as Record<string, string>)[type];
        if (!meter) { throw new NotPriceable(`Unknown disk type ${type}`); }
        out.push({ label: `${GB(gb)} ${type}`, meter, qty: gb });
        const iops = c.num('ebs_options.iops', 0);
        if (type === 'io1') { out.push({ label: `${iops} IOPS per node`, meter: 'ES:PIOPS', qty: iops * n }); }
        else if (iops > 3000 || c.num('ebs_options.throughput', 0) > 125) { c.note('Extra disk speed comes on top'); }
    }
    return lines('AmazonES', ...out);
}

function kafka(c: Context): Billing {
    const [family, ...size] = c.str('broker_node_group_info.instance_type').split('.'), n = c.num('number_of_broker_nodes'), express = family === 'express';
    const gb = express ? 0 : c.num('broker_node_group_info.storage_info.ebs_storage_info.volume_size', 0) * n;
    if (express) { c.note('Data stored and written comes on top'); }
    return lines('AmazonMSK', { label: `Brokers: ${times(n, size.join('.'))}`, meter: `${express ? 'Express' : 'Kafka'}.${size.join('.')}`, qty: n }, ...(gb ? [{ label: `${GB(gb)} storage`, meter: 'Kafka.Storage.GP2', qty: gb }] : []));
}

function broker(c: Context): Billing {
    const rabbit = /rabbit/i.test(c.str('engine_type')), mode = c.str('deployment_mode', 'SINGLE_INSTANCE'), size = c.str('host_instance_type');
    const start = rabbit ? mode === 'CLUSTER_MULTI_AZ' ? 'RabbitMQ-3-Instance' : 'RabbitMQ-Single-Instance' : mode === 'ACTIVE_STANDBY_MULTI_AZ' ? 'Multi-AZ' : 'Single-AZ';
    return lines('AmazonMQ', { label: `${rabbit ? 'RabbitMQ' : 'ActiveMQ'} ${size.replace(/^mq\./, '')}${start === 'RabbitMQ-3-Instance' ? ', three nodes' : start === 'Multi-AZ' ? ', two zones' : ''}`, meter: `${start}Usage:${size}`, qty: 1 },
        { label: 'Messages stored (GB)', meter: `TimedStorage-${rabbit ? 'RabbitMQ' : 'EBS'}-ByteHrs`, qty: 0, usage: 'storage_gb' });
}

const accelerator: Rule = () => lines('AWSGlobalAccelerator', { label: 'Accelerator', region: WORLD, meter: 'Global-Accelerator-fixed-fee', qty: 1 });
const key: Rule = () => lines('awskms', { label: 'Key', meter: 'KMS-Keys', qty: 1 }, { label: 'Requests', meter: 'KMS-Requests', qty: 0, usage: 'requests' });

const RULES: Record<string, Rule> = {
    instance: machine,
    ebs_volume: c => ({ lines: volume(c.str('type', 'gp2'), c.num('size'), c.num('iops', 0), c.num('throughput', 0), 1, 'Disk') }),
    autoscaling_group: scalingGroup,
    eks_cluster: c => { c.note('An old Kubernetes version in extended support costs more'); return lines('AmazonEKS', { label: 'Control plane', meter: 'AmazonEKS-Hours:perCluster', qty: 1 }); },
    eks_node_group: nodeGroup,
    ecs_service: fargate,
    lambda_function: c => lines('AWSLambda', { label: 'Requests', meter: `Request${arm(c)}`, qty: 0, usage: 'requests' }, { label: 'Compute (GB seconds)', meter: `Lambda-GB-Second${arm(c)}`, qty: 0, usage: 'gb_seconds' }),
    lambda_provisioned_concurrency_config: c => {
        const found = c.target(/^aws_lambda_function$/), owner = found && context(found, c.all), n = c.num('provisioned_concurrent_executions');
        if (!owner) { throw new NotPriceable('Its function is not in this code'); }
        const gb = owner.num('memory_size', 128) / 1024;
        return lines('AWSLambda', { label: `${n} ready with ${gb * 1024} MB`, meter: `Lambda-Provisioned-Concurrency${arm(owner)}`, qty: n * gb });
    },
    ecr_repository: () => lines('AmazonECR', { label: 'Images stored (GB)', meter: 'TimedStorage-ByteHrs', qty: 0, usage: 'storage_gb' }),

    nat_gateway: () => lines('AmazonEC2', { label: 'NAT gateway', product: 'NatGateway', meter: 'NatGateway-Hours', qty: 1 }, { label: 'Data processed (GB)', product: 'NatGateway', meter: 'NatGateway-Bytes', qty: 0, usage: 'data_gb' }),
    eip: () => ({ lines: [address(1)] }),
    lb: loadBalancer,
    alb: loadBalancer,
    elb: () => lines('AWSELB', { label: 'Classic load balancer', product: 'LoadBalancing', meter: 'LoadBalancerUsage', qty: 1 }, { label: 'Data processed (GB)', product: 'LoadBalancing', meter: 'DataProcessing-Bytes', qty: 0, usage: 'data_gb' }),
    vpc_endpoint: endpoint,
    ec2_transit_gateway_vpc_attachment: () => lines('AmazonVPC', transit('VPC', 'Attachment'), { label: 'Data processed (GB)', product: 'TransitGatewayVPC', meter: 'TransitGateway-Bytes', qty: 0, usage: 'data_gb' }),
    ec2_transit_gateway_peering_attachment: () => lines('AmazonVPC', transit('Peering', 'Attachment')),
    vpn_connection: c => lines('AmazonVPC', { label: 'VPN connection', product: 'CreateVpnConnection', meter: 'VPN-Usage-Hours:ipsec.1', qty: 1 }, ...(c.raw('transit_gateway_id') ? [transit('VPN', 'Transit gateway attachment')] : [])),
    ec2_client_vpn_network_association: () => lines('AmazonVPC', { label: 'Client VPN in one subnet', meter: 'ClientVPN-EndpointHours', qty: 1 }, { label: 'Connections (hours)', meter: 'ClientVPN-ConnectionHours', qty: 0, usage: 'connection_hours' }),
    networkfirewall_firewall: c => {
        const n = list(c.attrs.subnet_mapping).length || 1;
        return lines('AWSNetworkFirewall', { label: times(n, 'Firewall endpoint'), meter: 'Endpoint-Hour', qty: n }, { label: 'Data processed (GB)', meter: 'Traffic-GB-Processed', qty: 0, usage: 'data_gb' });
    },
    globalaccelerator_accelerator: accelerator, globalaccelerator_custom_routing_accelerator: accelerator,
    route53_zone: () => lines('AmazonRoute53', { label: 'Hosted zone', region: WORLD, meter: 'HostedZone', qty: 1 }, { label: 'Queries', region: WORLD, meter: 'DNS-Queries', qty: 0, usage: 'queries' }),
    route53_resolver_endpoint: c => { const n = list(c.attrs.ip_address).length || 1; return lines('AmazonRoute53', { label: times(n, 'Network card'), meter: 'ResolverNetworkInterface', qty: n }); },
    wafv2_web_acl: c => {
        const n = list(c.attrs.rule).length;
        return lines('awswaf', { label: 'Web ACL', meter: 'WebACLV2', qty: 1 }, ...(n ? [{ label: times(n, 'Rule'), meter: 'RuleV2', qty: n }] : []), { label: 'Requests', meter: 'RequestV2-Tier1', qty: 0, usage: 'requests' });
    },

    s3_bucket: () => lines('AmazonS3', { label: 'Data stored (GB)', meter: 'TimedStorage-ByteHrs', qty: 0, usage: 'storage_gb' },
        { label: 'Writes and lists', meter: 'Requests-Tier1', qty: 0, usage: 'write_requests' }, { label: 'Reads', meter: 'Requests-Tier2', qty: 0, usage: 'read_requests' }),
    efs_file_system: c => {
        const speed = c.str('throughput_mode', 'bursting') === 'provisioned' ? c.num('provisioned_throughput_in_mibps') : 0;
        return lines('AmazonEFS', ...(speed ? [{ label: `${speed} MiB/s provisioned`, meter: 'ProvisionedTP-MiBpsHrs', qty: speed }] : []),
            { label: 'Data stored (GB)', meter: `TimedStorage${c.raw('availability_zone_name') ? '-Z' : ''}-ByteHrs`, qty: 0, usage: 'storage_gb' });
    },

    db_instance: database,
    rds_cluster: cluster('AmazonRDS'), docdb_cluster: cluster('AmazonDocDB'), neptune_cluster: cluster('AmazonNeptune'),
    rds_cluster_instance: clusterInstance('AmazonRDS', /^aws_rds_cluster$/),
    docdb_cluster_instance: clusterInstance('AmazonDocDB', /^aws_docdb_cluster$/),
    neptune_cluster_instance: clusterInstance('AmazonNeptune', /^aws_neptune_cluster$/),
    elasticache_cluster: c => {
        const found = c.target(/^aws_elasticache_replication_group$/), group = found && context(found, c.all);
        if (!group) { return cache(c, c.str('engine'), c.num('num_cache_nodes', 1)); }
        return cache(known(c.raw('node_type')) ? c : group, group.str('engine', 'redis'), 1);
    },
    elasticache_replication_group: c => {
        // Older versions of the provider had the shards in a block, and another name for the copies.
        const at = c.raw('cluster_mode.num_node_groups') === undefined ? '' : 'cluster_mode.', copies = known(c.raw('num_cache_clusters')) ?? known(c.raw('number_cache_clusters'));
        const shards = c.raw(`${at}num_node_groups`) || c.raw(`${at}replicas_per_node_group`);
        return cache(c, c.str('engine', 'redis'), shards && !copies ? c.num(`${at}num_node_groups`, 1) * (1 + c.num(`${at}replicas_per_node_group`, 0)) : c.num(c.raw('number_cache_clusters') ? 'number_cache_clusters' : 'num_cache_clusters', 1));
    },
    dynamodb_table: dynamo,
    opensearch_domain: search, elasticsearch_domain: search,
    redshift_cluster: c => {
        const size = c.str('node_type'), n = c.num('number_of_nodes', 1);
        return lines('AmazonRedshift', { label: times(n, size), meter: `Node:${size}`, qty: n }, ...(/^dc/.test(size) ? [] : [{ label: 'Data stored (GB)', meter: `RMS:${size}`, qty: 0, usage: 'storage_gb' }]));
    },
    msk_cluster: kafka,
    mq_broker: broker,
    kinesis_stream: c => {
        if (c.str('stream_mode_details.stream_mode', 'PROVISIONED') === 'ON_DEMAND') { c.note('Data in and out comes on top'); return lines('AmazonKinesis', { label: 'On-demand stream', meter: 'OnDemand-StreamHour', qty: 1 }); }
        const n = c.num('shard_count');
        return lines('AmazonKinesis', { label: times(n, 'Shard'), meter: 'Storage-ShardHour', qty: n }, { label: 'Records written (25 KB each)', meter: 'PutRequestPayloadUnits', qty: 0, usage: 'put_requests' });
    },

    kms_key: key, kms_replica_key: key, kms_external_key: key, kms_replica_external_key: key,
    secretsmanager_secret: () => lines('AWSSecretsManager', { label: 'Secret', meter: 'AWSSecretsManager-Secrets', qty: 1 }, { label: 'Requests', meter: 'AWSSecretsManager-APIRequests', qty: 0, usage: 'requests' }),
    cloudwatch_log_group: () => lines('AmazonCloudWatch', { label: 'Logs taken in (GB)', product: 'PutLogEvents', meter: 'DataProcessing-Bytes', qty: 0, usage: 'ingested_gb' }, { label: 'Logs kept (GB)', meter: 'TimedStorage-ByteHrs', qty: 0, usage: 'stored_gb' }),
    cloudwatch_metric_alarm: c => lines('AmazonCloudWatch', { label: 'Alarm', meter: c.num('period', 60) < 60 ? 'CW:HighResAlarmMonitorUsage' : 'CW:AlarmMonitorUsage', qty: 1 }),
    cloudwatch_composite_alarm: once('AmazonCloudWatch', 'Composite alarm', 'CW:CompositeAlarmMonitorUsage'),
};

/** Groups of types that share one answer. The first match wins. */
const GROUPS: [RegExp, Rule][] = [
    [/^(spot_|ec2_fleet)/, () => { throw new NotPriceable('Spot prices change all the time'); }],
    [/^(sqs_queue|sns_topic|sfn_state_machine|cloudwatch_event_(bus|rule)|apigatewayv2_api|api_gateway_rest_api|appsync_graphql_api|kinesis_firehose_delivery_stream|ses_|sesv2_|scheduler_schedule|pipes_pipe)$/, byUse('Billed per request or message')],
    [/^(cloudfront_distribution|vpc_peering_connection|s3_bucket_replication_configuration)$/, byUse('Billed per request and per GB of traffic')],
    [/^(eks_fargate_profile|batch_compute_environment|codebuild_project|glue_job|emrserverless_application|athena_workgroup|sagemaker_model|bedrock\w*|elasticache_serverless_cache|redshiftserverless_workgroup)$/, byUse('Billed for what runs in it')],
    [/^(athena_capacity_reservation|cloudfront_anycast_ip_list|dynamodb_(table_replica|global_secondary_index)|networkfirewall_vpc_endpoint_association|route53_traffic_policy_instance)$/, () => { throw new NotPriceable('No price rule for this resource type yet'); }],
    [/^(cloudformation_stack(_instances|_set_instance)?|servicecatalog_provisioned_product)$/, () => { throw new NotPriceable('What its template creates is not read'); }],
    [/^(ami_(copy|from_instance)|db_snapshot(_copy)?|backup_logically_air_gapped_vault|cloudfront_(multitenant_distribution|distribution_tenant)|cloudtrail_event_data_store|cloudwatch_(dashboard|metric_stream|contributor_(managed_)?insight_rule)|config_(config_rule|conformance_pack|organization_\w+)|dynamodb_contributor_insights|flow_log|glue_(crawler|data_quality_ruleset|dev_endpoint|ml_transform)|guardduty_malware_protection_plan|lambda_capacity_provider|route53_resolver_firewall_rule_group_association|securityhub_account_v2|service_discovery_(service|(private|public)_dns_namespace))$/, byUse('Billed by use')],
    [/_policy$/, () => ({ free: 'No charge of its own' })],
    [/^(s3tables_table_bucket|s3vectors_vector_bucket|s3_directory_bucket|dsql_cluster|db_instance_automated_backups_replication|keyspaces_table)$/, byUse('Billed for what you store and read')],
    [/^(backup_vault|cognito_user_pool|route53_health_check|config_configuration_recorder|cloudtrail|guardduty_detector|securityhub_account|inspector2_enabler|xray_|ebs_snapshot|ami)$/, byUse('Billed by use')],
    [/^(iam_|security_group|vpc$|vpc_(block_public_access_|ipv4|ipv6|dhcp|security_group|endpoint_|peering_connection_)|default_|subnet$|route$|route_table|main_route_table|internet_gateway|egress_only_internet_gateway|network_acl|network_interface|eip_association|customer_gateway$|vpn_gateway|vpn_connection_route|key_pair$|launch_|placement_group$|volume_attachment$|ami_|autoscaling_|appautoscaling_|lb_|alb_|elb_|load_balancer_|app_cookie|proxy_protocol|ec2_(transit_gateway(_route|_policy|$)|tag|client_vpn_(endpoint|authorization|route)|managed_prefix|instance_state|availability)|ram_|eks_(addon|access|identity|pod)|ecs_(cluster|task_definition|capacity|account|tag)|ecr_|lambda_|s3_|s3control_|efs_|db_(subnet|parameter|option|event|instance_role|snapshot)|rds_cluster_(parameter|role|endpoint|activity)|rds_global|docdb_(subnet|cluster_parameter)|neptune_(subnet|cluster_parameter|parameter)|elasticache_(subnet|parameter|user)|dynamodb_|opensearch_domain_|elasticsearch_domain_|redshift_(subnet|parameter)|msk_(configuration|scram|topic)|mq_configuration|kms_|secretsmanager_|ssm_|acm_|route53_|cloudfront_|cloudwatch_|sqs_|sns_|sfn_|apigatewayv2_|api_gateway_(?!stage)|wafv2_|networkfirewall_|globalaccelerator_|cognito_|backup_|organizations_|account_|budgets_|resourcegroups_|servicecatalog_|cloudformation_|service_discovery_|codedeploy_|glue_|athena_|config_|cloudtrail_|guardduty_|securityhub_|inspector2_|accessanalyzer_|imagebuilder_|batch_)/, () => ({ free: 'No charge of its own' })],
];

export function awsBilling(c: Context): Billing {
    const type = c.resource.type.replace(/^aws_/, '');
    const rule = Object.prototype.hasOwnProperty.call(RULES, type) ? RULES[type] : GROUPS.find(([re]) => re.test(type))?.[1];
    if (!rule) { throw new NotPriceable('No price rule for this resource type yet'); }
    return rule(c);
}
