/**
 * How each Google Cloud resource is billed. The prices come from an open list that covers machines, disks, storage and
 * parts of the network. What it lacks is named here and stays without a price.
 */
import { Unknown } from '../hcl';
import { Resource, known, list, regionOf } from '../terraform';
import { Billing, Context, GB, Line, NotPriceable, Rule, times } from './rules';

type Part = Omit<Line, 'service'>;
const vm = (part: Part): Line => ({ service: 'Google Compute Engine', ...part });
/** "zones/europe-west4-a/machineTypes/e2-medium" is e2-medium. */
const last = (link: string) => link.slice(link.lastIndexOf('/') + 1);
const words = (v: any): string => v instanceof Unknown ? v.source : String(v ?? '');
const context = (r: Resource, all: Map<string, Resource>, attrs = r.instances[0]?.attrs ?? {}) => new Context(r, attrs, all);
/** The same rules read a block of a resource, such as the nodes inside a cluster. */
const inside = (c: Context, block: any) => new Context(c.resource, block ?? {}, c.all);

// ---------- Machines and disks ----------

/** Google lowers the price of these when they run all month. */
const SUSTAINED = /^(f1|g1|n1|n2|n2d|c2|m1|m2)-/;
/** These cannot start from the disks that older machines use. */
const HYPERDISK_ONLY = /^(n4|c4|h4|m4|x4|z4)/;
const NO_STANDARD = /^(a|c3|g2|g4|h3|m3|z3)/;

function machine(c: Context, type: string, qty: number, label: string, cards: any): Line {
    if (/(^|-)custom-/.test(type)) { throw new NotPriceable(`The open price list has no prices for custom machine sizes, such as ${type}`); }
    // Other machines with graphics cards have them in their price.
    const card = /^n1-/.test(type) && list(cards).find(g => g?.type);
    if (card) { throw new NotPriceable(`The open price list has no prices for graphics cards, such as ${last(words(card.type))}`); }
    if (SUSTAINED.test(type)) { c.note('Includes the discount Google gives by itself on a machine that runs all month'); }
    return vm({ label: `${label}: ${times(qty, type)}`, product: 'Machines', meter: type, qty });
}

function disk(type: string, gb: number, iops: number, qty: number, label: string, regional = false): Line[] {
    const out = [vm({ label: `${label}: ${times(qty, `${GB(gb)} ${regional ? 'regional ' : ''}${type}`)}`, product: 'Disks', meter: `${regional ? 'regional ' : ''}${type}`, qty: gb * qty })];
    // Sold by speed as well, and the list only has their space.
    if (/extreme/.test(type)) { out.push(vm({ label: `${label}: ${times(qty, `${iops || 'its'} IOPS`)}`, product: 'Disks', meter: `${type} IOPS`, qty: iops * qty })); }
    return out;
}

/** Software that Google bills with the machine. Only the name of an image can tell. */
function licence(c: Context, image: string, type: string, qty: number): Line[] {
    const [system, name] = /windows/i.test(image) ? ['windows', 'Windows'] : /rhel.*sap/i.test(image) ? ['rhel-sap', 'Red Hat for SAP'] : /rhel|red-?hat/i.test(image) ? ['rhel', 'Red Hat']
        : /sles.*sap/i.test(image) ? ['sles-sap', 'SUSE for SAP'] : /sles|\bsuse-cloud/i.test(image) ? ['sles', 'SUSE'] : [];
    c.note(system ? `Counted as ${name}, because its image says so` : 'Counted as Linux without a paid subscription');
    if (/sql-?(server-)?(ent|std|web|20\d\d-(ent|std|web))/i.test(image)) { throw new NotPriceable('The open price list has no prices for SQL Server licences'); }
    return system ? [vm({ label: `${name} licence: ${times(qty, type)}`, product: 'Licences', region: 'global', meter: `${system}:${type}`, qty })] : [];
}

function refuseSpot(c: Context, at = ''): void {
    if (/^(SPOT|FLEX_START|PREEMPTIBLE)$/.test(c.str(`${at}provisioning_model`, '')) || c.flag(`${at}preemptible`) || c.flag(`${at}spot`)) { throw new NotPriceable('Spot prices change all the time'); }
}

const outside = (c: Context): number => list(c.attrs.network_interface).filter(n => list(n?.access_config).length).length;
const address = (qty: number): Line => vm({ label: times(qty, 'External address'), product: 'Network', meter: 'External address in use', qty });

/** What starts a machine: a disk made from an image, or one that has a price of its own. */
function bootDisk(c: Context, type: string, block: Context, sizeAt: string, typeAt: string, image: string, qty: number, label: string): Line[] {
    const windows = /windows/i.test(image), usual = HYPERDISK_ONLY.test(type) ? 'hyperdisk-balanced' : NO_STANDARD.test(type) ? 'pd-balanced' : 'pd-standard';
    const gb = block.num(sizeAt, windows ? 50 : 10), kind = last(block.str(typeAt, usual));
    if (!known(block.raw(sizeAt)) ) { c.note(`${label} size not set: counted as ${gb} GB, what most ${windows ? 'Windows' : 'Linux'} images take`); }
    if (!known(block.raw(typeAt))) { c.note(`${label} type not set: counted as ${usual}`); }
    return disk(kind, gb, block.num('provisioned_iops', 0), qty, label);
}

function single(c: Context): Billing {
    refuseSpot(c, 'scheduling.');
    const type = last(c.str('machine_type')), start = 'boot_disk.initialize_params.', image = words(c.raw(`${start}image`));
    const out: Line[] = [];
    if (c.str('desired_status', '') === 'TERMINATED') { c.note('The machine is switched off: only its disks cost money'); }
    else { out.push(machine(c, type, 1, 'Machine', c.attrs.guest_accelerator), ...licence(c, image, type, 1)); }
    if (!c.raw('boot_disk.source')) { out.push(...bootDisk(c, type, inside(c, list(c.raw('boot_disk.initialize_params'))[0]), 'size', 'type', image, 1, 'Boot disk')); }
    const local = list(c.attrs.scratch_disk).reduce((sum, d) => sum + Number(known(d?.size) ?? 375), 0);
    if (local) { out.push(...disk('local-ssd', local, 0, 1, 'Local disks')); }
    if (outside(c)) { out.push(address(outside(c))); }
    return { lines: out };
}

const TEMPLATE = /^google_compute_(region_)?instance_template$/;
function template(c: Context): Context {
    const r = c.target(TEMPLATE);
    if (!r?.instances.length) { throw new NotPriceable('Its instance template is not in this code'); }
    return context(r, c.all);
}

/** How many machines a group starts with. */
function groupSize(c: Context): number {
    const scaler = [...c.all.values()].find(r => /^google_compute_(region_)?autoscaler$/.test(r.type) && r.refs.some(x => x.to === c.resource.address));
    if (!scaler?.instances.length) {
        if (c.raw('target_size') === undefined) { c.note('target_size not set: Google starts no machines'); }
        return c.num('target_size', 0);
    }
    c.note('Priced at the smallest number of machines: the autoscaler can add more');
    return context(scaler, c.all).num('autoscaling_policy.min_replicas');
}

function group(c: Context): Billing {
    const from = template(c), n = groupSize(c);
    return n ? fromTemplate(c, from, n, last(from.str('machine_type'))) : { free: 'Starts without machines' };
}

function fromTemplate(c: Context, from: Context, n: number, type: string): Billing {
    refuseSpot(from, 'scheduling.');
    const out: Line[] = [];
    const disks = list(from.attrs.disk).filter(d => d?.source === undefined || d.source === null), local = disks.filter(d => known(d.type) === 'SCRATCH' || known(d.disk_type) === 'local-ssd');
    const others = disks.filter(d => !local.includes(d)), image = words(others[0]?.source_image);
    out.push(machine(c, type, n, 'Machines', from.attrs.guest_accelerator), ...licence(c, image, type, n));
    others.forEach((d, i) => out.push(...bootDisk(c, type, inside(from, d), 'disk_size_gb', 'disk_type', i ? words(d.source_image) : image, n, i ? 'Extra disk' : 'Boot disk')));
    if (local.length) { out.push(...disk('local-ssd', local.reduce((sum, d) => sum + Number(known(d.disk_size_gb) ?? 375), 0), 0, n, 'Local disks')); }
    if (outside(from)) { out.push(address(outside(from) * n)); }
    return { lines: out };
}

// ---------- Kubernetes ----------

const isZone = (place: string) => /-[a-z]$/.test(place);

/** In how many zones each node of a pool is repeated. */
function zones(c: Context, cluster: Context): number {
    const own = c.raw('node_locations'), given = own ?? cluster.raw('node_locations');
    const settings = cluster.resource.provider;
    const place = String(known(c.raw('location')) ?? cluster.str('location', String(known(settings?.zone) ?? known(settings?.region) ?? '')));
    if (given instanceof Unknown) { throw new NotPriceable(`node_locations is ${given.source}, which has no value yet`); }
    if (!place) { throw new NotPriceable('location is not set'); }
    if (list(given).length) { return list(given).length + (!own && isZone(place) ? 1 : 0); }
    if (isZone(place)) { return 1; }
    c.note('A cluster of a whole region repeats its nodes in three zones');
    return 3;
}

/** The number of nodes a pool starts with, in all its zones. */
function nodes(c: Context, cluster: Context): number {
    if (c.raw('autoscaling')) { c.note('Priced at the number of nodes it starts with: the autoscaler can add more'); }
    const path = ['node_count', 'initial_node_count', 'autoscaling.min_node_count'].find(p => c.raw(p) !== undefined && c.raw(p) !== null);
    return !path && c.raw('autoscaling.total_min_node_count') ? c.num('autoscaling.total_min_node_count') : c.num(path ?? 'node_count') * zones(c, cluster);
}

function nodeLines(c: Context, cluster: Context): Line[] {
    const n = nodes(c, cluster), at = 'node_config.';
    if (!n) { return []; }
    refuseSpot(c, at);
    const type = last(c.str(`${at}machine_type`, 'e2-medium'));
    if (!known(c.raw(`${at}machine_type`))) { c.note('machine_type not set: Google uses e2-medium'); }
    const own = c.raw(`${at}boot_disk`), kind = last(c.str(own ? `${at}boot_disk.disk_type` : `${at}disk_type`, HYPERDISK_ONLY.test(type) ? 'hyperdisk-balanced' : 'pd-balanced'));
    const gb = c.num(own ? `${at}boot_disk.size_gb` : `${at}disk_size_gb`, 100);
    const out = [machine(c, type, n, 'Nodes', c.raw(`${at}guest_accelerator`)), ...disk(kind, gb, 0, n, 'Node disk')];
    if (/^WINDOWS/i.test(c.str(`${at}image_type`, ''))) { out.push(...licence(c, 'windows', type, n)); }
    const local = Number(known(c.raw(`${at}local_ssd_count`)) ?? known(c.raw(`${at}ephemeral_storage_local_ssd_config.local_ssd_count`)) ?? 0);
    if (local) { out.push(...disk('local-ssd', 375 * local, 0, n, 'Local disks')); }
    if (!hidden(c, cluster)) { out.push(address(n)); }
    return out;
}

/** Nodes have an address on the internet, unless the cluster or the pool keeps them private. */
const hidden = (c: Context, cluster: Context): boolean => String(known(c.raw('network_config.enable_private_nodes')) ?? known(cluster.raw('private_cluster_config.enable_private_nodes')) ?? known(cluster.raw('default_node_pool_config.enable_private_nodes'))) === 'true';

const CLUSTER = /^google_container_cluster$/;
/** The pools written in the cluster itself, or the one that every cluster starts with. */
function ownPools(c: Context): Context[] {
    if (c.flag('remove_default_node_pool') || c.flag('enable_autopilot')) { return []; }
    const written = list(c.attrs.node_pool);
    if (written.length) { return written.map(block => inside(c, block)); }
    // Its node_locations come on top of its own zone, so they stay the cluster's.
    return c.raw('initial_node_count') !== undefined || c.raw('node_config') ? [inside(c, { ...c.attrs, node_locations: undefined, node_count: c.raw('initial_node_count') ?? 1 })] : [];
}

function pool(c: Context): Billing {
    const cluster = c.target(CLUSTER), found = nodeLines(c, cluster ? context(cluster, c.all) : c);
    return found.length ? { lines: found } : { free: 'Starts without nodes' };
}

function cluster(c: Context): Billing {
    const out: Line[] = [{ service: 'Google Kubernetes Engine', label: 'Cluster management fee', region: 'global', meter: 'Cluster management fee', qty: 1 }];
    const auto = c.flag('enable_autopilot'), place = String(known(c.raw('location')) ?? '');
    if (auto || isZone(place)) { c.note('Google gives every billing account a credit that pays this fee for one Autopilot or single-zone cluster. It is not taken off here'); }
    if (auto) { c.note('What your pods ask for comes on top'); return { lines: out }; }
    ownPools(c).forEach(own => out.push(...nodeLines(own, c)));
    return { lines: out };
}

// ---------- Network ----------

/** Machines in a region that have no address of their own, so they go out through a NAT gateway. */
function behindNat(c: Context): number {
    const region = regionOf(c.resource, c.attrs, c.all);
    let n = 0;
    for (const r of c.all.values()) {
        for (const { attrs } of r.instances) {
            if (!/^google_(compute_(instance|instance_from_template|(region_)?instance_group_manager)|container_(cluster|node_pool))$/.test(r.type) || regionOf(r, attrs, c.all) !== region) { continue; }
            const x = new Context(r, attrs, c.all);
            try {
                if (r.type === 'google_compute_instance') { n += outside(x) ? 0 : 1; }
                else if (r.type === 'google_container_node_pool') {
                    const found = x.target(CLUSTER), of = found ? context(found, c.all) : x;
                    n += hidden(x, of) ? nodes(x, of) : 0;
                } else if (CLUSTER.test(r.type)) { ownPools(x).forEach(own => { n += hidden(own, x) ? nodes(own, x) : 0; }); }
                else { n += outside(template(x)) ? 0 : r.type === 'google_compute_instance_from_template' ? 1 : groupSize(x); }
            } catch (e) { if (!(e instanceof NotPriceable)) { throw e; } }
        }
    }
    return n;
}

function nat(c: Context): Billing {
    const n = behindNat(c), out: Line[] = [];
    if (n) {
        c.note('Google charges a NAT gateway per machine that goes out through it: counted are the machines in this region without an address of their own');
        out.push(vm({ label: `NAT gateway for ${n === 1 ? 'one machine' : `${n} machines`}`, product: 'Network', meter: 'NAT gateway per machine', qty: Math.min(n, 32) }));
    } else { c.note('No machines found that go out through it. Google charges the gateway per machine'); }
    // Addresses you reserve yourself have a price of their own.
    if (c.str('nat_ip_allocate_option', 'AUTO_ONLY') === 'AUTO_ONLY' && c.str('type', 'PUBLIC') === 'PUBLIC') { out.push(address(1)); }
    out.push(vm({ label: 'Data processed (GB)', product: 'Network', meter: 'NAT data', qty: 0, usage: 'data_gb' }));
    return { lines: out };
}

function reserved(region?: string): Rule {
    return c => {
        if (c.str('address_type', 'EXTERNAL') === 'INTERNAL') { return { free: 'Internal addresses are free' }; }
        const by = (type: RegExp) => c.children(type) > 0;
        if (by(/^google_compute_((global_)?forwarding_rule|vpn_\w+)$/)) { return { free: 'Free while a load balancer or VPN uses it' }; }
        if (by(/^google_compute_(instance|(region_)?instance_template|instance_from_template)$/)) { return { included: 'Counted with the machine that uses it' }; }
        if (by(/^google_compute_router_nat$/)) { return { lines: [address(1)] }; }
        c.note('Nothing in this code uses this address, and Google charges more for those. A load balancer would use it for free');
        return { lines: [vm({ label: 'External address not in use', product: 'Network', meter: 'External address not in use', qty: 1, region })] };
    };
}

// ---------- Storage ----------

const WIDE: Record<string, string> = { us: 'us-multi', eu: 'europe-multi', asia: 'asia-multi', eur4: 'eur4', nam4: 'nam4', asia1: 'asia1' };
function bucket(c: Context): Billing {
    const place = c.str('location').toLowerCase(), region = WIDE[place];
    if (c.raw('custom_placement_config')) { throw new NotPriceable('The open price list has no prices for buckets in two regions of your choice'); }
    const kind = c.str('storage_class', 'STANDARD').toLowerCase().replace(/^(multi_)?regional$/, 'standard');
    const part = (p: Part): Line => ({ service: 'Google Cloud Storage', region, ...p });
    return { lines: [part({ label: `Data stored (GB), ${kind}`, product: 'Storage', meter: kind, qty: 0, usage: 'storage_gb' }),
        ...(kind === 'standard' ? [] : [part({ label: 'Data read back (GB)', product: 'Retrieval', meter: kind, qty: 0, usage: 'retrieval_gb' })])] };
}

const RULES: Record<string, Rule> = {
    compute_instance: single,
    compute_instance_from_template: c => { const from = template(c); return fromTemplate(c, from, 1, last((c.raw('machine_type') ? c : from).str('machine_type'))); },
    compute_instance_group_manager: group,
    compute_region_instance_group_manager: group,
    compute_disk: c => ({ lines: disk(last(c.str('type', 'pd-standard')), c.num('size'), c.num('provisioned_iops', 0), 1, 'Disk') }),
    compute_region_disk: c => ({ lines: disk(last(c.str('type', 'pd-standard')), c.num('size'), c.num('provisioned_iops', 0), 1, 'Disk', true) }),
    container_cluster: cluster,
    container_node_pool: pool,
    compute_router_nat: nat,
    compute_address: reserved(),
    // Not tied to a region, and the list has these prices by region.
    compute_global_address: reserved('us-central1'),
    compute_vpn_tunnel: () => ({ lines: [vm({ label: 'VPN tunnel', product: 'Network', meter: 'VPN tunnel', qty: 1 })] }),
    storage_bucket: bucket,
    network_services_gateway: c => c.str('type', '') === 'SECURE_WEB_GATEWAY' ? lacks('secure web gateways')(c) : { free: 'No charge of its own' },
    compute_project_cloud_armor_tier: c => /ENTERPRISE/.test(c.str('cloud_armor_tier')) ? lacks('Cloud Armor Enterprise')(c) : { free: 'No charge of its own' },
};

const lacks = (what: string): Rule => () => { throw new NotPriceable(`The open price list has no prices for ${what}`); };
const byUse = (reason: string): Rule => () => ({ usage: reason });

/** Groups of types that share one answer. The first match wins. */
const GROUPS: [RegExp, Rule][] = [
    [/_iam_(member|binding|policy|audit_config)$|^project_iam_/, () => ({ free: 'No charge of its own' })],
    [/^sql_(database_instance|source_)/, lacks('Cloud SQL')],
    [/^(redis_(instance|cluster)|memcache_instance|memorystore_instance)$/, lacks('Memorystore')],
    [/^compute_(global_)?forwarding_rule$/, lacks('load balancers')],
    [/^spanner_instance$/, lacks('Spanner')],
    [/^alloydb_instance$/, lacks('AlloyDB')],
    [/^bigtable_instance$/, lacks('Bigtable')],
    [/^filestore_instance$/, lacks('Filestore')],
    [/^(composer_environment|dataproc_cluster|data_fusion_instance|notebooks_\w+|workbench_instance|colab_\w+|vertex_ai_(endpoint|index_endpoint|featurestore|feature_online_store))$/, lacks('this service')],
    [/^(container_(attached|aws|azure)_(cluster|node_pool)|bigquery_(bi_reservation|capacity_commitment)|network_connectivity_(spoke|transport)|pubsub_lite_(reservation|topic)|spanner_instance_partition)$/, lacks('this service')],
    [/^deployment_manager_deployment$/, () => { throw new NotPriceable('What its template creates is not read'); }],
    [/^(alloydb_(cluster|backup)|bigtable_backup|bigquery_(job|data_transfer_config)|cloud_run_v2_instance|data_catalog_\w+|dataplex_(datascan|task|lake)|eventarc_(message_bus|pipeline)|firebase_(app_hosting_backend|data_connect_service|database_instance|hosting_site)|network_management_\w+|network_security_dns_threat_detector|recaptcha_enterprise_key|storage_(anywhere_cache|transfer_job))$/, byUse('Billed by use')],
    [/^vpc_access_connector$/, lacks('VPC connectors. Direct VPC egress has no hourly charge')],
    [/^compute_(interconnect|interconnect_attachment|reservation|future_reservation|node_group|region_commitment)$/, lacks('reserved hardware and connections')],
    [/^(dns_managed_zone|kms_crypto_key|secret_manager_(regional_)?secret|compute_(region_)?security_policy(_rule)?|cloud_scheduler_job|privateca_\w+|network_services_edge_cache_\w+|network_security_firewall_endpoint|apigee_instance|apigee_environment|looker_instance|gke_backup_backup_plan)$/, lacks('this service')],
    [/^(cloud_run_\w*(service|job|worker_pool)|cloudfunctions\w*_function|app_engine_\w+_version|api_gateway_gateway|workflows_workflow|cloudbuild_trigger|dataflow_\w*job|cloud_tasks_queue|eventarc_trigger|vertex_ai_\w+)$/, byUse('Billed for what runs in it')],
    [/^(pubsub_(topic|subscription)|bigquery_(dataset|table)|bigquery_reservation|firestore_database|artifact_registry_repository|container_registry|logging_\w*bucket_config|datastream_stream|identity_platform_config)$/, byUse('Billed for what you store and send')],
    [/^compute_((region_)?instant_snapshot|snapshot|region_snapshot|image|machine_image)$/, byUse('Billed for the space it takes')],
    [/^monitoring_uptime_check_config$/, byUse('Billed per check, after a free amount')],
    [/^compute_(network|subnetwork|firewall|region_network|shared_vpc|project_|route$|router$|router_(interface|peer|route)|(region_)?(instance_template|autoscaler|health_check|backend_service|url_map|target_\w+|ssl_\w+)|https?_health_check|managed_ssl|global_network|(region_)?(network_)?(endpoint|instance_group|per_instance)|network_endpoint|instance_group|backend_bucket|target_\w+|ha_vpn_gateway|vpn_gateway|external_vpn_gateway|resource_policy|disk_resource|region_disk_resource|attached_disk|service_attachment|network_attachment|node_template|packet_mirroring|snapshot_|image_|disk_|instance_settings|organization_|region_resize|resize_|public_)/, () => ({ free: 'No charge of its own' })],
    [/^(project($|_)|projects?_|folder|organization|service_account|service_networking_|service_directory_|iam_|billing_|org_policy_|tags_|essential_contacts|access_context|storage_|sql_|bigquery_|bigtable_|spanner_|alloydb_|redis_|memorystore_|pubsub_|kms_|secret_manager_|dns_|logging_|monitoring_|certificate_manager_|firebase\w*|firestore_|container_|gke_hub_|cloud_run_|app_engine_|cloud_identity_|identity_platform_|iap_|artifact_registry_|network_connectivity_|network_services_|network_security_|network_management_|os_(login|config)_|binary_authorization_|apikeys_|api_gateway_|endpoints_|scc_|data_catalog_|dataplex_|eventarc_|workload_|deployment_manager_|resource_manager_|apigee_|recaptcha_|vertex_ai_)/, () => ({ free: 'No charge of its own' })],
];

export function googleBilling(c: Context): Billing {
    const type = c.resource.type.replace(/^google_/, '');
    const rule = Object.prototype.hasOwnProperty.call(RULES, type) ? RULES[type] : GROUPS.find(([re]) => re.test(type))?.[1];
    if (!rule) { throw new NotPriceable('No price rule for this resource type yet'); }
    return rule(c);
}
