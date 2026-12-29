/** Turns a Terraform project into what the map shows: boxes, things in them, and lines between them. */
import { Project, Resource, cloudOf, known, list, regionOf } from './terraform';
import { Estimate, Status, term } from './pricing/estimate';
import { Change, capacity, resized } from './pricing/budget';
import { Finding, SEVERITIES, Severity } from './security';
import { iconName, typeLabel } from './icons';

export interface Node {
    id: string;
    /** The name in the cloud when the code states it, else the Terraform name. */
    name: string;
    typeLabel: string;
    icon: string;
    count: number;
    countUnknown: boolean;
    fact?: string;
    monthly: number;
    /** What it costs now, when the map shows a setup that changes it. */
    was?: number;
    /** Its size now, when that setup has another. */
    sizeWas?: string;
    status?: Status;
    severity?: Severity;
    findingCount: number;
    /** Addresses of small parts (rules, secrets, network cards) shown as part of this node. */
    parts: string[];
}
export interface Group { id: string; kind: 'resourceGroup' | 'network' | 'subnet'; title: string; detail?: string; groups: Group[]; nodes: Node[] }
export interface Edge { from: string; to: string; label: string }
export interface Graph { root: Group; edges: Edge[]; hidden: string[] }
interface GraphOptions { exclude: string[]; showSku: boolean; showAddresses: boolean; showLines: boolean; showCost: boolean; threshold: Severity | 'none'; changes?: Change[] }

const RG = 'azurerm_resource_group', VNET = 'azurerm_virtual_network', SUBNET = 'azurerm_subnet';
const NETWORKS = new Set([VNET, 'aws_vpc', 'google_compute_network']), SUBNETS = new Set([SUBNET, 'aws_subnet', 'google_compute_subnetwork']);
const GROUPS = new Set([RG, ...NETWORKS, ...SUBNETS]);
const isAzure = (r: Resource) => cloudOf(r.type) === 'azure';
/** These only connect two other resources, so they become a line. */
const GLUE = /^(?!aws_ec2_).*(_association$|_attachment$|_role_assignment$|_assignment$|_peering$|_virtual_network_link$|_diagnostic_setting$|_virtual_network_swift_connection$|_autoscale_setting$|^google_.*_iam_(member|binding|policy|audit_config)$|^google_compute_(region_)?(attached_disk|autoscaler)$|^google_(service_networking_connection|project_service)$)/;
const ALWAYS_DRAWN = /^google_(compute_(instance|disk|router_nat|(region_)?instance_group_manager|(global_)?forwarding_rule)|container_node_pool|sql_database_instance|pubsub_(topic|subscription))$|^aws_(instance|db_instance|\w+_cluster_instance|ecs_service|eks_node_group|vpc_endpoint)$|^azurerm_(app_service|sql_database|mssql_database|mssql_managed_instance|managed_disk|kubernetes_cluster_node_pool|container_app)$/;
/** References that allow traffic from a subnet, or reach into one, do not place the resource in it. */
const NOT_INSIDE = /acl|rule|allow|virtual_network_subnet_id|depends_on/;

/** AWS and Google keep many settings in things of their own. Used by one thing, they are part of it. */
const HELPER = /^google_(service_account|compute_((region_)?instance_template|resource_policy|router|\w*health_check|(region_)?(target_\w+_proxy|url_map|(managed_)?ssl_\w+)))$|^aws_(security_group|\w*subnet_group|\w*(parameter|option)_group|launch_template|launch_configuration|ecs_task_definition|iam_(role|policy|instance_profile)|key_pair|network_interface|lb_target_group|alb_target_group|msk_configuration|mq_configuration|appautoscaling_target)$/;
/** Arguments that say in which subnets an AWS or Google resource stands. */
const STANDS_IN = /subnet|network_interface|^network$|vpc_zone_identifier|vpc_config|vpc_options|network_configuration|broker_node_group_info/;

const text = (v: any) => typeof v === 'string' || typeof v === 'number' ? String(v) : undefined;
/** What a type is about. Half of Google's types start with "compute", which says nothing. */
const firstWord = (type: string) => type.replace(/^(azurerm|aws|google_compute(_region|_global)?|google)_/, '').split('_')[0];

/** One short fact worth reading on the map. Attributes are named one by one, so a secret can never get here. */
export function facts(r: Resource): [string, string][] {
    const a = r.instances[0]?.attrs ?? {};
    const out: [string, string][] = [];
    const add = (label: string, ...values: any[]) => {
        const parts = values.flatMap(v => list(known(v))).map(text).filter((v): v is string => !!v);
        if (parts.length) { out.push([label, parts.join(' ')]); }
    };
    if (r.type.startsWith('google_')) {
        const deep = (path: string) => known(path.split('.').reduce((v, k) => list(v)[0]?.[k], a as any));
        const short = (v: any) => text(known(v))?.replace(/^.*\//, ''), gb = known(a.size);
        add('Size', short(a.machine_type) ?? short(deep('node_config.machine_type')) ?? deep('settings.tier') ?? (/node_pool$/.test(r.type) ? 'e2-medium' : undefined));
        if (gb !== undefined && /disk$/.test(r.type)) { add('Size', `${gb} GB`, short(a.type) ?? 'pd-standard'); }
        if (known(a.memory_size_gb)) { add('Size', `${a.memory_size_gb} GB`, a.tier); }
        const nodes = known(a.node_count) ?? known(a.initial_node_count), many = known(a.target_size);
        if (many !== undefined) { add('Instances', `${many} machine${many === 1 ? '' : 's'}`); }
        if (nodes !== undefined && /node_pool$/.test(r.type)) { add('Instances', `${nodes} node${nodes === 1 ? '' : 's'} per zone`); }
        if (deep('scaling.min_instance_count') ?? deep('template.scaling.min_instance_count')) { add('Instances', `at least ${deep('scaling.min_instance_count') ?? deep('template.scaling.min_instance_count')}`); }
        add('Class', a.storage_class);
        add('Engine', a.database_version ?? a.redis_version);
        add('Addresses', a.ip_cidr_range);
        add('Region', regionOf(r, a, new Map()));
        return out;
    }
    if (r.type.startsWith('aws_')) {
        const deep = (path: string) => known(path.split('.').reduce((v, k) => list(v)[0]?.[k], a as any));
        add('Size', a.instance_type ?? a.instance_class ?? a.node_type ?? a.host_instance_type ?? known(list(a.instance_types)[0]) ?? deep('broker_node_group_info.instance_type') ?? deep('cluster_config.instance_type'));
        if (r.type === 'aws_ebs_volume' && known(a.size)) { add('Size', `${a.size} GB`, a.type); }
        if (r.type === 'aws_lambda_function') { add('Memory', `${known(a.memory_size) ?? 128} MB`); add('Runtime', a.runtime); }
        add('Type', a.load_balancer_type);
        const many = [[a.desired_count, 'task'], [a.desired_capacity ?? deep('scaling_config.desired_size'), 'machine'], [a.number_of_nodes ?? a.num_cache_clusters, 'node']].find(([n]) => known(n) !== undefined);
        if (many) { add('Instances', `${many[0]} ${many[1]}${many[0] === 1 ? '' : 's'}`); }
        add('Engine', a.engine, a.engine_version);
        if (known(a.allocated_storage)) { add('Storage', `${a.allocated_storage} GB`, a.storage_type); }
        add('Addresses', a.cidr_block);
        add('Region', regionOf(r, a, new Map()));
        return out;
    }
    const sku = list(known(a.sku))[0], pool = list(known(a.default_node_pool))[0], storage = list(known(a.storage_account_type));
    if (sku && typeof sku === 'object') { add('Size', known(sku.name) ?? known(sku.size), known(sku.capacity) > 1 ? `x ${sku.capacity}` : undefined); }
    else { add('Size', sku); }
    const redis = text(known(a.family)) && text(known(a.capacity));
    add('Size', a.vm_size ?? a.size ?? a.sku_name, redis ? `${a.family}${a.capacity}` : undefined);
    if (pool) { add('Nodes', known(pool.node_count) > 1 ? `${pool.node_count} x` : undefined, pool.vm_size); }
    const containers = list(known(list(known(a.template))[0]?.container ?? a.container)), cpu = text(known(containers[0]?.cpu)), memory = text(known(containers[0]?.memory));
    if (containers.length === 1 && cpu && memory) { add('Size', `${cpu} vCPU, ${/i$/.test(memory) ? memory.replace(/(\d)([A-Z])/, '$1 $2') : `${memory} GB`}`); }
    if (known(a.account_replication_type)) { add('Storage', a.account_tier, a.account_replication_type); }
    if (known(a.disk_size_gb)) { add('Disk', `${a.disk_size_gb} GB`, storage[0]); }
    add('Addresses', known(a.address_space) ?? known(a.address_prefixes) ?? known(a.address_prefix));
    add('Version', a.kubernetes_version ?? (typeof known(a.version) === 'object' ? undefined : a.version));
    add('Instances', a.instances ?? a.worker_count);
    add('Region', a.location);
    return out;
}

const sizeOf = (r: Resource) => facts(r).find(f => f[0] !== 'Region' && f[0] !== 'Addresses')?.[1];
/** The size after a change; when the size stays, what the change does in a few words. */
export function sizeWith(r: Resource, change?: Change): string | undefined {
    if (change?.term && !change.sets.length) { return `Reserved for ${term(change.term)}`; }
    const now = sizeOf(r), to = sizeOf(resized(r, change));
    return !change || to && to !== now ? to : !change.halved && change.risks[0]?.split(':')[0] || capacity(change);
}

export function buildGraph(project: Project, estimate: Estimate | undefined, findings: Finding[], options: GraphOptions): Graph {
    const all = new Map(project.resources.map(r => [r.address, r]));
    const excluded = new Set(options.exclude);
    const hidden: string[] = [];
    const visible = project.resources.filter(r => {
        const show = /^(azurerm|azapi|azuread|arm|aws|google)_/.test(r.type) && !excluded.has(r.type) && (r.instances.length > 0 || r.countUnknown);
        if (!show) { hidden.push(r.address); }
        return show;
    });
    const shown = new Set(visible.map(r => r.address));
    const targets = (r: Resource) => r.refs.filter(ref => shown.has(ref.to) && ref.to !== r.address);
    const cost = (r: Resource) => estimate?.resources.get(r.address);

    // Small parts go into the thing they belong to.
    const partOf = new Map<string, string>();
    const interfaceUsers = new Map<string, string>();
    for (const r of visible) {
        for (const ref of targets(r)) {
            if (/virtual_machine/.test(r.type) && !GLUE.test(r.type) && all.get(ref.to)!.type === 'azurerm_network_interface') { interfaceUsers.set(ref.to, r.address); }
        }
    }
    for (const r of visible) {
        if (GROUPS.has(r.type) || GLUE.test(r.type) || ALWAYS_DRAWN.test(r.type)) { continue; }
        if (interfaceUsers.has(r.address)) { partOf.set(r.address, interfaceUsers.get(r.address)!); continue; }
        // Parts that only Azure's own languages name go into whatever they were written under.
        const above = r.type.startsWith('arm_part_') ? targets(r).find(ref => ref.via === 'parent' && !GROUPS.has(all.get(ref.to)!.type)) : undefined;
        if (above) { partOf.set(r.address, above.to); continue; }
        if ((cost(r)?.monthly ?? 0) > 0 || cost(r)?.status === 'usage' || !isAzure(r) && cost(r)?.status === 'unpriced') { continue; }
        if (HELPER.test(r.type)) { continue; }
        const parent = targets(r).find(ref => {
            const type = all.get(ref.to)!.type;
            return !GROUPS.has(type) && ref.via !== 'depends_on' && (firstWord(type) === firstWord(r.type) || r.type === 'azurerm_federated_identity_credential' && type === 'azurerm_user_assigned_identity' || /extension$|run_command$/.test(r.type) && /virtual_machine/.test(type)
                || type === 'aws_security_group' && /^aws_vpc_security_group_/.test(r.type));
        });
        if (parent) { partOf.set(r.address, parent.to); }
    }
    const users = new Map<string, Set<string>>();
    for (const r of visible) {
        const ends = targets(r).filter(x => x.via !== 'depends_on').map(x => x.to);
        for (const to of ends.filter(e => HELPER.test(all.get(e)!.type))) {
            const type = all.get(to)!.type, by = GLUE.test(r.type) ? ends.filter(e => e !== to) : [r.address];
            // A rule that lets another group in is traffic, not use. A target group belongs to the balancer that listens for it.
            if (type === 'aws_security_group' && /security_group/.test(r.type) || /target_group$/.test(type) && !/^aws_(lb|alb)_listener/.test(r.type)) { continue; }
            by.forEach(b => users.set(to, (users.get(to) ?? new Set()).add(b)));
        }
    }
    const owner = (address: string): string => {
        const seen = new Set<string>();
        while (partOf.has(address) && !seen.has(address)) { seen.add(address); address = partOf.get(address)!; }
        return address;
    };

    // The things that use a helper can be parts themselves: a role belongs to a profile, and the profile to a machine.
    for (let changed = true; changed;) {
        changed = false;
        for (const [helper, by] of users) {
            const owners = new Set([...by].map(owner));
            if (!partOf.has(helper) && owners.size === 1 && !owners.has(helper) && !GROUPS.has(all.get([...owners][0])!.type)) { partOf.set(helper, [...owners][0]); changed = true; }
        }
    }

    // Boxes: resource group or region, network, subnet.
    const root: Group = { id: '', kind: 'resourceGroup', title: '', groups: [], nodes: [] };
    const boxes = new Map<string, Group>();
    const nameOf = (r: Resource) => {
        const a = r.instances.length === 1 ? r.instances[0].attrs : {};
        const names = isAzure(r) ? [] : r.type.startsWith('google_') ? [a.account_id, a.secret_id, a.dataset_id, a.repository_id, a.instance_id, a.cluster_id] : [a.bucket, a.identifier, a.function_name, a.node_group_name, a.broker_name, a.domain_name, a.replication_group_id, a.cluster_id,
            ...(/_cluster$/.test(r.type) ? [a.cluster_identifier, a.cluster_name] : []), known(a.tags)?.Name];
        return [a.name, ...names].map(v => text(known(v))).find(Boolean) ?? r.name;
    };
    const literalGroups = new Map<string, string>();
    for (const r of visible) {
        const name = r.type === RG ? text(known(r.instances[0]?.attrs.name)) : undefined;
        if (name) { literalGroups.set(name.toLowerCase(), r.address); }
    }
    const direct = (r: Resource, types: Set<string>, skip?: RegExp) => targets(r).find(ref => types.has(all.get(ref.to)!.type) && !(skip?.test(ref.via)))?.to;
    const resourceGroupOf = (r: Resource, seen = new Set<string>()): string | undefined => {
        if (!isAzure(r)) {
            const region = regionOf(r, r.instances[0]?.attrs ?? {}, all);
            return region && `region:${region}`;
        }
        if (seen.has(r.address)) { return undefined; }
        seen.add(r.address);
        const ref = targets(r).find(x => x.via === 'resource_group_name' && all.get(x.to)!.type === RG)?.to;
        if (ref) { return ref; }
        const literal = text(known(r.instances[0]?.attrs.resource_group_name));
        if (literal) { return literalGroups.get(literal.toLowerCase()) ?? `name:${literal}`; }
        for (const x of targets(r)) {
            const target = all.get(x.to)!;
            const found = target.type === RG ? target.address : resourceGroupOf(target, seen);
            if (found) { return found; }
        }
        return undefined;
    };
    const box = (id: string): Group => {
        const existing = boxes.get(id);
        if (existing) { return existing; }
        const r = all.get(id);
        const many = r && (r.instances.length > 1 || r.countUnknown) ? ` ×${r.countUnknown ? '?' : r.instances.length}` : '';
        const group: Group = {
            id, groups: [], nodes: [],
            kind: r && NETWORKS.has(r.type) ? 'network' : r && SUBNETS.has(r.type) ? 'subnet' : 'resourceGroup',
            title: r ? nameOf(r) + many : id.slice(id.indexOf(':') + 1),
            detail: !r ? id.startsWith('region:') ? /-\d$/.test(id) ? 'AWS region' : /-[a-z]+\d+$/.test(id) ? 'Google Cloud region' : 'Google Cloud, several regions' : 'not in this code' : r.type === RG ? text(known(r.instances[0]?.attrs.location)) : [
                // A Google network spans the world, so its subnets say where they are.
                r.type.startsWith('google_') ? regionOf(r, r.instances[0]?.attrs ?? {}, all) : undefined,
                options.showAddresses ? facts(r).find(f => f[0] === 'Addresses')?.[1] : undefined].filter(Boolean).join(', ') || undefined
        };
        boxes.set(id, group);
        const network = r && SUBNETS.has(r.type) ? direct(r, NETWORKS) : undefined;
        const parent = network ?? (r && r.type !== RG ? resourceGroupOf(r) : undefined);
        (parent ? box(parent) : root).groups.push(group);
        return group;
    };
    visible.filter(r => GROUPS.has(r.type)).forEach(r => box(r.address));

    // A security group, route table or NAT gateway used by one subnet stands in that subnet.
    const glue = visible.filter(r => GLUE.test(r.type));
    const subnetsOf = new Map<string, Set<string>>();
    for (const r of glue) {
        const ends = targets(r).map(x => x.to);
        const subnet = ends.find(e => SUBNETS.has(all.get(e)!.type)), other = ends.find(e => !GROUPS.has(all.get(e)!.type));
        if (subnet && other && /^azurerm_subnet_|^aws_route_table_association$/.test(r.type)) { subnetsOf.set(other, (subnetsOf.get(other) ?? new Set()).add(subnet)); }
    }

    const nodes = new Map<string, Node>();
    const perAddress = new Map<string, Finding[]>();
    const limit = options.threshold === 'none' ? -1 : SEVERITIES.indexOf(options.threshold);
    for (const f of findings) {
        if (SEVERITIES.indexOf(f.severity) <= limit) { const at = owner(f.address); perAddress.set(at, [...perAddress.get(at) ?? [], f]); }
    }
    for (const r of visible) {
        if (GROUPS.has(r.type) || GLUE.test(r.type) || owner(r.address) !== r.address) { continue; }
        const own = perAddress.get(r.address) ?? [];
        const change = options.changes?.find(c => c.address === r.address);
        const node: Node = {
            id: r.address, name: nameOf(r), typeLabel: typeLabel(r.type), icon: iconName(r.type),
            count: r.instances.length, countUnknown: r.countUnknown,
            fact: change || options.showSku ? sizeWith(r, change) : undefined,
            monthly: (cost(r)?.monthly ?? 0) - (change?.saving ?? 0), was: change && cost(r)?.monthly, sizeWas: change && sizeOf(resized(r, change)) !== sizeOf(r) ? sizeOf(r) : undefined, status: !options.showCost ? undefined : change?.byUse ? 'usage' : cost(r)?.status,
            severity: SEVERITIES.find(s => own.some(f => f.severity === s)), findingCount: own.length, parts: []
        };
        nodes.set(r.address, node);
    }
    for (const r of visible) { const at = owner(r.address); if (at !== r.address) { nodes.get(at)?.parts.push(r.address); } }
    /** One subnet when it stands in one. When it stands in several, the network around them. */
    const placeOf = (family: Resource[]): string | undefined => {
        const own = family.flatMap(targets), refs = [...own, ...own.map(x => all.get(x.to)!).filter(r => HELPER.test(r.type) || r.type === 'google_container_cluster').flatMap(targets)];
        const subnets = new Set(refs.filter(x => SUBNETS.has(all.get(x.to)!.type) && STANDS_IN.test(x.via)).map(x => x.to));
        const [first] = subnets, among = first && all.get(first)!;
        if (among && subnets.size === 1 && among.instances.length === 1) { return first; }
        return among && direct(among, NETWORKS) || (family[0].type.startsWith('google_') ? refs : own).find(x => NETWORKS.has(all.get(x.to)!.type) && /vpc|network|settings/.test(x.via))?.to;
    };
    for (const node of nodes.values()) {
        const family = [node.id, ...node.parts].map(a => all.get(a)!);
        const linked = subnetsOf.get(node.id);
        const subnet = linked?.size === 1 ? [...linked][0] : !isAzure(family[0]) ? placeOf(family) : family.map(r => direct(r, SUBNETS, NOT_INSIDE)).find(Boolean);
        const group = subnet ?? resourceGroupOf(all.get(node.id)!);
        (group ? box(group) : root).nodes.push(node);
    }
    for (const call of project.modules.filter(m => !m.resolved)) {
        root.nodes.push({ id: call.name, name: call.name.replace(/^.*module\./, ''), typeLabel: 'Module, not read', icon: 'module', count: 1, countUnknown: false, fact: call.source, monthly: 0, findingCount: 0, parts: [] });
    }

    // Lines.
    const edges = new Map<string, Edge>();
    const contains = (outer: string, inner: string): boolean => {
        const find = (g: Group): boolean => g.id === inner || g.nodes.some(n => n.id === inner) || g.groups.some(find);
        return boxes.has(outer) && find(boxes.get(outer)!);
    };
    const connect = (a: string, b: string, label: string) => {
        const from = owner(a), to = owner(b);
        const exists = (id: string) => nodes.has(id) || boxes.has(id);
        if (from === to || !exists(from) || !exists(to) || contains(from, to) || contains(to, from)) { return; }
        if (all.get(to)?.type === RG || all.get(from)?.type === RG) { return; }
        if (!edges.has(`${from} ${to}`) && !edges.has(`${to} ${from}`)) { edges.set(`${from} ${to}`, { from, to, label: label.replace(/_ids?$|_name$/, '').replace(/_/g, ' ') }); }
    };
    if (options.showLines) {
        for (const r of visible) {
            if (GLUE.test(r.type)) {
                const ends = targets(r).filter(x => x.via !== 'depends_on').sort((a, b) => +(b.via === 'principal_id') - +(a.via === 'principal_id')).map(x => x.to).filter(to => all.get(to)!.type !== RG);
                ends.slice(1).forEach(to => connect(ends[0], to, typeLabel(r.type)));
            } else if (!GROUPS.has(r.type)) {
                targets(r).filter(x => x.via !== 'depends_on' && !/^(location|resource_group_name|name|tags)$/.test(x.via) && !(!isAzure(r) && GROUPS.has(all.get(x.to)!.type))).forEach(x => connect(r.address, x.to, x.via));
            }
        }
    }
    return { root, edges: [...edges.values()], hidden };
}
