/**
 * Security findings. A missing argument is judged by what the azurerm, aws or google provider then does,
 * and a value that is not known yet is never reported.
 */
import * as fs from 'fs';
import * as path from 'path';
import { Unknown } from './hcl';
import { Attrs, Project, Resource, cloudOf, known, list } from './terraform';

export type Severity = 'critical' | 'high' | 'medium' | 'low';
export const SEVERITIES: Severity[] = ['critical', 'high', 'medium', 'low'];
export interface Finding { address: string; id: string; severity: Severity; title: string; fix: string }

interface Look {
    a: Attrs;
    /** Major version of the azurerm provider the project asks for, if it says so. */
    provider?: number;
    /** First argument of these that is set (arguments were renamed between provider versions). */
    get(...names: string[]): any;
    pointedAtBy(type: RegExp): boolean;
}
type Report = (id: string, severity: Severity, title: string, fix: string) => void;
type Check = (l: Look, report: Report) => void;

const isUnknown = (v: any): boolean => v instanceof Unknown;
const isTrue = (v: any): boolean => String(v) === 'true';
const isFalse = (v: any): boolean => String(v) === 'false';
/** Not switched on, and not merely unknown. */
const off = (v: any): boolean => !isUnknown(v) && !isTrue(v);
/** Not switched off, and not merely unknown. */
const on = (v: any): boolean => !isUnknown(v) && !isFalse(v);
const at = (v: any, key: string): any => list(v)[0]?.[key];

const oldTls: Check = ({ get }, report) => {
    const v = known(get('min_tls_version', 'minimum_tls_version', 'minimal_tls_version')) ?? known(at(get('site_config'), 'minimum_tls_version')) ?? known(at(get('site_config'), 'min_tls_version'));
    if (v !== undefined && /^(TLS|Tls)?(1[._]?[01]|Enforcement ?Disabled)$/i.test(String(v))) { report('old-tls', 'medium', `Accepts TLS ${String(v).replace(/^tls/i, '').replace('_', '.')}`, 'Set the minimum TLS version to 1.2'); }
};

const publicNetwork = (severity: Severity, restricted: (l: Look) => boolean = () => false): Check => (l, report) => {
    if (on(l.get('public_network_access_enabled')) && !restricted(l)) {
        report('public-network', severity, 'Reachable from the internet', l.pointedAtBy(/^azurerm_private_endpoint$/)
            ? 'It has a private endpoint, so set public_network_access_enabled = false' : 'Set public_network_access_enabled = false and add a private endpoint, or allow only your own networks');
    }
};
const denies = (acl: any): boolean => { const action = at(acl, 'default_action'); return isUnknown(action) || isUnknown(acl) || action === 'Deny'; };

const localAuth = (l: Look, report: Report) => {
    if (on(l.get('local_authentication_enabled', 'local_auth_enabled')) && !isTrue(l.get('local_authentication_disabled'))) {
        report('local-auth', 'low', 'Accepts keys next to Entra ID', 'Turn local authentication off and use managed identities');
    }
};

const webApp: Check = ({ get }, report) => {
    if (off(get('https_only'))) { report('http', 'high', 'Answers over plain HTTP', 'Set https_only = true'); }
    const site = get('site_config');
    if (known(at(site, 'ftps_state')) === 'AllAllowed') { report('ftp', 'medium', 'Allows unencrypted FTP', 'Set ftps_state = "Disabled" in site_config'); }
    if (isTrue(at(site, 'remote_debugging_enabled'))) { report('debugging', 'medium', 'Remote debugging is on', 'Set remote_debugging_enabled = false in site_config'); }
    if (!get('identity')) { report('identity', 'low', 'No managed identity', 'Add an identity block, so the app needs no stored credentials'); }
};

const ANYWHERE = /^(\*|0\.0\.0\.0(\/0)?|::\/0|internet|any)$/i;
const DATABASES: Record<number, string> = { 1433: 'SQL Server', 3306: 'MySQL', 5432: 'PostgreSQL', 6379: 'Redis', 27017: 'MongoDB' };

function openPorts(rule: Attrs, report: Report): void {
    if (!/^inbound$/i.test(String(known(rule.direction))) || !/^allow$/i.test(String(known(rule.access))) || /^icmp$/i.test(String(known(rule.protocol)))) { return; }
    const sources = [...list(rule.source_address_prefix), ...list(rule.source_address_prefixes)].map(known);
    if (!sources.some(s => ANYWHERE.test(String(s)))) { return; }
    const ranges = [...list(rule.destination_port_range), ...list(rule.destination_port_ranges)].filter(p => !isUnknown(p)).map(String);
    toInternet(ranges, `rule ${known(rule.name) ?? ''}`.trim(), 'Allow only known addresses, or use Azure Bastion', report);
}

function toInternet(ranges: string[], where: string, fix: string, report: Report): void {
    const open = (port: number) => ranges.some(r => { const [from, to = from] = r.split('-').map(Number); return port >= from && port <= to; });
    if (ranges.includes('*') || ranges.includes('0-65535')) { report(`all-ports-${where}`, 'critical', `Every port is open to the internet (${where})`, 'Allow only the ports and addresses that are needed'); return; }
    if (open(3389)) { report(`rdp-${where}`, 'critical', `Remote Desktop is open to the internet (${where})`, fix); }
    if (open(22)) { report(`ssh-${where}`, 'critical', `SSH is open to the internet (${where})`, fix); }
    for (const [port, name] of Object.entries(DATABASES)) { if (open(Number(port))) { report(`db-${port}-${where}`, 'high', `${name} port ${port} is open to the internet (${where})`, 'Allow only the subnets that need the database'); } }
}

const firewallRule: Check = ({ get }, report) => {
    const [from, to] = [known(get('start_ip_address')), known(get('end_ip_address'))];
    if (from === '0.0.0.0' && to === '255.255.255.255') { report('db-open', 'critical', 'The database accepts the whole internet', 'Allow only known addresses, or use a private endpoint'); }
    else if (from === '0.0.0.0' && to === '0.0.0.0') { report('db-azure', 'medium', 'The database accepts all of Azure, other customers included', 'Use a private endpoint or a virtual network rule'); }
};

/** Ingress of an AWS security group: written inside the group, or as a rule of its own in the old or the new form. */
function ingress(rule: Attrs, report: Report): void {
    const from = [...list(rule.cidr_blocks), ...list(rule.ipv6_cidr_blocks), rule.cidr_ipv4, rule.cidr_ipv6].map(known);
    const protocol = String(known(rule.protocol) ?? known(rule.ip_protocol) ?? ''), ports = [known(rule.from_port), known(rule.to_port)];
    if (!from.some(s => ANYWHERE.test(String(s))) || /^icmp/i.test(protocol)) { return; }
    const every = protocol === '-1' || protocol === 'all';
    if (!every && ports.includes(undefined)) { return; }
    const about = known(rule.description);
    toInternet([every ? '*' : ports.join('-')], about ? `rule ${about}` : 'ingress', 'Allow only known addresses, or use Session Manager', report);
}

/** What a policy allows, when it is written in the code as JSON. */
function allows(policy: any): any[] {
    if (typeof policy !== 'string') { return []; }
    try { return list(JSON.parse(policy).Statement).filter(s => s?.Effect === 'Allow'); } catch { return []; }
}
const star = (v: any): boolean => list(v).includes('*');

const publicDatabase: Check = ({ get }, report) => {
    if (isTrue(get('publicly_accessible'))) { report('public-network', 'high', 'Reachable from the internet', 'Set publicly_accessible = false'); }
};
const encrypted = (argument: string, severity: Severity = 'medium'): Check => ({ get }, report) => {
    if (off(get(argument))) { report('encryption', severity, 'Encryption of the stored data is not switched on in the code', `Set ${argument} = true`); }
};
const copied = (l: Look) => !!l.get('replicate_source_db', 'snapshot_identifier', 'replication_source_identifier');

const AWS_CHECKS: [RegExp, Check[]][] = [
    [/^(default_)?security_group$/, [(l, report) => list(l.a.ingress).forEach(rule => ingress(rule ?? {}, report))]],
    [/^security_group_rule$/, [(l, report) => { if (known(l.a.type) === 'ingress') { ingress(l.a, report); } }]],
    [/^vpc_security_group_ingress_rule$/, [(l, report) => ingress(l.a, report)]],
    [/^s3_bucket(_acl)?$/, [({ get }, report) => {
        if (/^public-/.test(String(known(get('acl')) ?? ''))) { report('public-bucket', 'critical', 'Everyone on the internet can read this bucket', 'Set acl = "private"'); }
    }]],
    [/^s3_bucket_public_access_block$/, [({ get }, report) => {
        const open = ['block_public_acls', 'block_public_policy', 'ignore_public_acls', 'restrict_public_buckets'].filter(k => off(get(k)));
        if (open.length) { report('public-block', 'medium', 'The bucket may be made public', `Set ${open.join(', ')} = true`); }
    }]],
    [/^s3_bucket_policy$/, [({ get }, report) => {
        if (allows(get('policy')).some(s => !s.Condition && (star(s.Principal) || star(s.Principal?.AWS)))) { report('public-policy', 'high', 'The policy lets everyone in', 'Name the accounts or roles that need the bucket'); }
    }]],
    [/^db_instance$/, [publicDatabase, (l, report) => {
        if (copied(l)) { return; }
        encrypted('storage_encrypted')(l, report);
        const days = l.get('backup_retention_period');
        if (!isUnknown(days) && !Number(days ?? 0)) { report('backup', 'medium', 'No automatic backups', 'Set backup_retention_period to 7 or more'); }
        if (off(l.get('deletion_protection'))) { report('deletion', 'low', 'Can be deleted by accident', 'Set deletion_protection = true'); }
    }]],
    [/^(rds|docdb|neptune)_cluster$/, [(l, report) => { if (!copied(l)) { encrypted('storage_encrypted')(l, report); } }]],
    [/^(rds|docdb|neptune)_cluster_instance$/, [publicDatabase]],
    [/^redshift_cluster$/, [publicDatabase]],
    [/^ebs_volume$/, [encrypted('encrypted', 'low')]],
    [/^efs_file_system$/, [encrypted('encrypted')]],
    [/^elasticache_replication_group$/, [({ get }, report) => {
        if (/^valkey$/i.test(String(known(get('engine')) ?? ''))) { return; }
        if (off(get('transit_encryption_enabled'))) { report('transit', 'medium', 'Traffic is not encrypted', 'Set transit_encryption_enabled = true'); }
        if (off(get('at_rest_encryption_enabled'))) { report('encryption', 'low', 'Encryption of the stored data is not switched on in the code', 'Set at_rest_encryption_enabled = true'); }
    }]],
    [/^(opensearch|elasticsearch)_domain$/, [({ get }, report) => {
        if (off(at(get('encrypt_at_rest'), 'enabled'))) { report('encryption', 'medium', 'Encryption of the stored data is not switched on in the code', 'Add encrypt_at_rest { enabled = true }'); }
        if (isFalse(at(get('domain_endpoint_options'), 'enforce_https'))) { report('http', 'high', 'Answers over plain HTTP', 'Set enforce_https = true'); }
    }]],
    [/^msk_cluster$/, [({ get }, report) => {
        if (/PLAINTEXT/.test(String(known(at(at(get('encryption_info'), 'encryption_in_transit'), 'client_broker')) ?? ''))) { report('transit', 'medium', 'Accepts traffic that is not encrypted', 'Set client_broker = "TLS"'); }
    }]],
    [/^(instance|launch_template)$/, [({ get }, report) => {
        const tokens = at(get('metadata_options'), 'http_tokens');
        if (tokens === 'optional') { report('imdsv1', 'medium', 'Accepts the old metadata service, which a hacked web app can read keys from', 'Set http_tokens = "required" in metadata_options'); }
        else if (!isUnknown(tokens) && !tokens) { report('imdsv1', 'low', 'Does not ask for the safe metadata service (IMDSv2)', 'Add metadata_options { http_tokens = "required" }'); }
    }]],
    [/^eks_cluster$/, [({ get }, report) => {
        const net = get('vpc_config'), from = at(net, 'public_access_cidrs');
        if (on(at(net, 'endpoint_public_access')) && !isUnknown(from) && (!from || list(from).some(s => ANYWHERE.test(String(known(s)))))) { report('api-server', 'medium', 'The Kubernetes API is reachable from the internet', 'Set endpoint_public_access = false, or list public_access_cidrs'); }
    }]],
    [/^iam_(\w+_)?policy_attachment$/, [({ get }, report) => {
        if (/\/AdministratorAccess$/.test(String(known(get('policy_arn')) ?? ''))) { report('admin', 'high', 'Gives full control of the account', 'Attach a policy with only the actions it needs'); }
    }]],
    [/^iam_(\w+_)?policy$/, [({ get }, report) => {
        if (allows(get('policy')).some(s => star(s.Action) && star(s.Resource))) { report('admin', 'high', 'Allows every action on everything', 'List only the actions and resources it needs'); }
    }]],
    [/^iam_access_key$/, [(_, report) => report('access-key', 'medium', 'A key that never expires, kept in the state file', 'Use a role instead')]],
    [/^(lb|alb)_listener$/, [({ get }, report) => {
        const action = at(get('default_action'), 'type');
        if (known(get('protocol')) === 'HTTP' && !isUnknown(action) && action !== 'redirect') { report('http', 'medium', 'Answers over plain HTTP', 'Redirect to an HTTPS listener'); }
        if (/2016-08|TLS-1-[01]-/.test(String(known(get('ssl_policy')) ?? ''))) { report('old-tls', 'medium', 'Accepts TLS 1.0 and 1.1', 'Use a policy such as ELBSecurityPolicy-TLS13-1-2-2021-06'); }
    }]],
    [/^cloudfront_distribution$/, [({ get }, report) => {
        if (at(get('default_cache_behavior'), 'viewer_protocol_policy') === 'allow-all') { report('http', 'medium', 'Answers over plain HTTP', 'Set viewer_protocol_policy = "redirect-to-https"'); }
        if (/^(SSLv3|TLSv1(_2016|\.1_2016)?)$/.test(String(known(at(get('viewer_certificate'), 'minimum_protocol_version')) ?? ''))) { report('old-tls', 'medium', 'Accepts old TLS versions', 'Set minimum_protocol_version = "TLSv1.2_2021"'); }
    }]],
    [/^lambda_function_url$/, [({ get }, report) => {
        if (known(get('authorization_type')) === 'NONE') { report('open-url', 'medium', 'Anyone who has the address can call the function', 'Set authorization_type = "AWS_IAM", or check callers in the function'); }
    }]],
    [/^kms_key$/, [({ get }, report) => {
        if (off(get('enable_key_rotation')) && /^(SYMMETRIC_DEFAULT)?$/.test(String(known(get('customer_master_key_spec')) ?? ''))) { report('rotation', 'low', 'The key is never renewed', 'Set enable_key_rotation = true'); }
    }]],
];

/** Who a Google role is given to, written one by one or as a list. */
const everyone = ({ get }: Look): boolean => [...list(get('member')), ...list(get('members')), ...list(get('role_entity')), ...list(get('predefined_acl'))].some(m => /all(Authenticated)?Users|^public|^authenticatedRead/i.test(String(known(m) ?? '')));

const GOOGLE_CHECKS: [RegExp, Check[]][] = [
    [/^compute_firewall$/, [({ a }, report) => {
        const from = list(known(a.source_ranges)).map(known);
        if (known(a.direction) === 'EGRESS' || isTrue(a.disabled) || !from.some(s => ANYWHERE.test(String(s)))) { return; }
        for (const rule of list(a.allow)) {
            const protocol = String(known(rule?.protocol) ?? ''), ports = rule?.ports;
            if (!/^(all|tcp|udp|6|17)$/i.test(protocol) || isUnknown(ports)) { continue; }
            toInternet(list(ports).length ? list(ports).filter(p => !isUnknown(p)).map(String) : ['*'], protocol.toLowerCase(), 'Allow only known addresses, or use Identity-Aware Proxy (35.235.240.0/20)', report);
        }
    }]],
    [/^compute_(instance|(region_)?instance_template)$/, [({ get }, report) => {
        const account = get('service_account'), scopes = list(known(at(account, 'scopes'))).map(s => String(known(s) ?? ''));
        if (account && !isUnknown(account) && !at(account, 'email') && scopes.some(s => /cloud-platform$/.test(s))) { report('default-account', 'medium', 'Runs as the default service account, with access to the whole project', 'Give it a service account of its own'); }
        if (/^(true|1)$/i.test(String(known(known(get('metadata'))?.['serial-port-enable']) ?? ''))) { report('serial-port', 'medium', 'The serial port accepts connections from the internet', 'Remove serial-port-enable from metadata'); }
    }]],
    [/^storage_bucket$/, [({ get }, report) => {
        if (off(get('uniform_bucket_level_access'))) { report('per-object', 'low', 'Single files can be shared next to the rules of the bucket', 'Set uniform_bucket_level_access = true'); }
    }]],
    [/^storage_(bucket|default_object|object)_(acl|access_control)$/, [(l, report) => { if (everyone(l)) { report('public-bucket', 'critical', 'Everyone on the internet can read this bucket', 'Remove the public access'); } }]],
    [/_iam_(member|binding)$/, [(l, report) => {
        if (/^(roles\/(owner|editor))$/.test(String(known(l.get('role')) ?? ''))) { report('admin', 'high', 'Gives control of everything in it', 'Give only the roles that are needed'); }
    }]],
    [/^(?!cloud_run|cloudfunctions).*_iam_(member|binding)$/, [(l, report) => { if (everyone(l)) { report('public-policy', 'high', 'Everyone on the internet has this role', 'Name the accounts that need it'); } }]],
    [/^(cloud_run|cloudfunctions)\w*_iam_(member|binding)$/, [(l, report) => { if (everyone(l)) { report('open-url', 'medium', 'Anyone who has the address can call it', 'Name the accounts that may call it, or check callers in the service'); } }]],
    [/^service_account_key$/, [(_, report) => report('access-key', 'medium', 'A key that never expires, kept in the state file', 'Use Workload Identity, or attach the service account')]],
    [/^sql_database_instance$/, [({ get }, report) => {
        const settings = get('settings');
        if (isUnknown(settings)) { return; }
        const net = at(settings, 'ip_configuration'), copy = get('master_instance_name');
        if (list(known(at(net, 'authorized_networks'))).some(n => ANYWHERE.test(String(known(n?.value) ?? '')))) { report('db-open', 'critical', 'The database accepts the whole internet', 'Allow only known addresses, or use private_network'); }
        else if (on(at(net, 'ipv4_enabled'))) { report('public-network', 'medium', 'Has an address on the internet', 'Set ipv4_enabled = false and private_network in ip_configuration'); }
        const mode = at(net, 'ssl_mode');
        if (!isUnknown(mode) && !/^(ENCRYPTED_ONLY|TRUSTED_CLIENT_CERTIFICATE_REQUIRED)$/.test(String(mode)) && off(at(net, 'require_ssl'))) { report('transit', 'medium', 'Accepts connections that are not encrypted', 'Set ssl_mode = "ENCRYPTED_ONLY" in ip_configuration'); }
        if (!copy && off(at(at(settings, 'backup_configuration'), 'enabled'))) { report('backup', 'medium', 'No automatic backups', 'Add backup_configuration { enabled = true }'); }
        if (isFalse(get('deletion_protection'))) { report('deletion', 'low', 'Can be deleted by accident', 'Remove deletion_protection = false'); }
    }]],
    [/^container_cluster$/, [({ get }, report) => {
        const hidden = at(get('private_cluster_config'), 'enable_private_endpoint');
        if (!get('master_authorized_networks_config') && off(hidden) && !isFalse(at(at(get('control_plane_endpoints_config'), 'ip_endpoints_config'), 'enabled'))) { report('api-server', 'medium', 'The Kubernetes API is reachable from the internet', 'Add master_authorized_networks_config, or set enable_private_endpoint = true'); }
        if (isTrue(get('enable_legacy_abac'))) { report('rbac', 'high', 'Uses the old access rules, which give too much', 'Remove enable_legacy_abac'); }
        if (!get('workload_identity_config') && off(get('enable_autopilot'))) { report('workload-identity', 'low', 'Pods share the account of their node', 'Add workload_identity_config'); }
    }]],
    [/^redis_instance$/, [({ get }, report) => {
        const mode = get('transit_encryption_mode');
        if (!isUnknown(mode) && mode !== 'SERVER_AUTHENTICATION') { report('transit', 'medium', 'Traffic is not encrypted', 'Set transit_encryption_mode = "SERVER_AUTHENTICATION"'); }
        if (off(get('auth_enabled'))) { report('auth', 'low', 'Asks for no password', 'Set auth_enabled = true'); }
    }]],
    [/^compute_(region_)?ssl_policy$/, [({ get }, report) => {
        const least = get('min_tls_version');
        if (!isUnknown(least) && !/^TLS_1_[23]$/.test(String(least))) { report('old-tls', 'medium', 'Accepts TLS 1.0 and 1.1', 'Set min_tls_version = "TLS_1_2"'); }
    }]],
    [/^kms_crypto_key$/, [({ get }, report) => {
        if (!get('rotation_period') && /^(ENCRYPT_DECRYPT)?$/.test(String(known(get('purpose')) ?? ''))) { report('rotation', 'low', 'The key is never renewed', 'Set rotation_period = "7776000s"'); }
    }]],
    [/^compute_network$/, [({ get }, report) => {
        if (on(get('auto_create_subnetworks'))) { report('auto-subnets', 'low', 'Makes a subnet in every region of the world', 'Set auto_create_subnetworks = false'); }
    }]],
];

const CHECKS: [RegExp, Check[]][] = [
    [/^storage_account$/, [oldTls, (l, report) => {
        const open = l.get('allow_nested_items_to_be_public', 'allow_blob_public_access');
        // Public by default until provider version 5.
        if (isTrue(open) || ((open === undefined || open === null) && l.provider !== undefined && l.provider < 5)) { report('public-blobs', 'high', 'Containers may be made public', 'Set allow_nested_items_to_be_public = false'); }
        if (isFalse(l.get('https_traffic_only_enabled', 'enable_https_traffic_only'))) { report('http', 'high', 'Answers over plain HTTP', 'Set https_traffic_only_enabled = true'); }
        if (on(l.get('shared_access_key_enabled'))) { report('shared-key', 'low', 'Accepts account keys next to Entra ID', 'Set shared_access_key_enabled = false'); }
    }, publicNetwork('medium', l => denies(l.get('network_rules')) || l.pointedAtBy(/^azurerm_storage_account_network_rules$/))]],
    [/^key_vault$/, [(l, report) => {
        if (off(l.get('purge_protection_enabled'))) { report('purge', 'medium', 'Deleted secrets can be purged at once', 'Set purge_protection_enabled = true'); }
        if (off(l.get('rbac_authorization_enabled', 'enable_rbac_authorization'))) { report('rbac', 'low', 'Uses access policies instead of Azure RBAC', 'Set rbac_authorization_enabled = true'); }
    }, publicNetwork('medium', l => denies(l.get('network_acls')))]],
    [/^kubernetes_cluster$/, [(l, report) => {
        const ranges = l.get('api_server_access_profile');
        if (off(l.get('private_cluster_enabled')) && !ranges && !l.get('api_server_authorized_ip_ranges')) { report('api-server', 'medium', 'The Kubernetes API is reachable from the internet', 'Set private_cluster_enabled = true, or list authorized_ip_ranges'); }
        if (isFalse(l.get('role_based_access_control_enabled'))) { report('rbac', 'high', 'Kubernetes RBAC is off', 'Remove role_based_access_control_enabled = false'); }
        if (off(l.get('local_account_disabled'))) { report('local-accounts', 'low', 'Local admin accounts are on', 'Use Entra ID and set local_account_disabled = true'); }
        const policy = at(l.get('network_profile'), 'network_policy');
        if (!isUnknown(policy) && !policy) { report('network-policy', 'medium', 'Pods can all reach each other', 'Set network_policy in network_profile'); }
    }]],
    [/^(linux|windows)_(web|function)_app$|^app_service$|^function_app$/, [oldTls, webApp]],
    [/^(linux|windows)_virtual_machine(_scale_set)?$/, [(l, report) => {
        if (isFalse(l.get('disable_password_authentication'))) { report('password-login', 'high', 'Allows logging in with a password', 'Use SSH keys and remove disable_password_authentication = false'); }
        if (off(l.get('encryption_at_host_enabled'))) { report('host-encryption', 'low', 'Temporary disks and caches are not encrypted at the host', 'Set encryption_at_host_enabled = true'); }
    }]],
    [/^container_registry$/, [(l, report) => {
        if (isTrue(l.get('admin_enabled'))) { report('admin', 'medium', 'The admin account is on', 'Set admin_enabled = false and use managed identities'); }
        if (isTrue(l.get('anonymous_pull_enabled'))) { report('anonymous', 'medium', 'Anyone can pull images', 'Set anonymous_pull_enabled = false'); }
    }]],
    [/^cosmosdb_account$/, [oldTls, localAuth, publicNetwork('medium', l => !!l.get('ip_range_filter') || !!l.get('virtual_network_rule'))]],
    [/^redis_cache$/, [oldTls, publicNetwork('medium', l => !!l.get('subnet_id')), (l, report) => {
        if (isTrue(l.get('non_ssl_port_enabled', 'enable_non_ssl_port'))) { report('plain-port', 'high', 'The unencrypted port is open', 'Set non_ssl_port_enabled = false'); }
    }]],
    [/^(mssql_server|sql_server)$/, [oldTls, publicNetwork('medium'), (l, report) => {
        if (!l.get('azuread_administrator') && !l.pointedAtBy(/active_directory_administrator$/)) { report('entra-admin', 'medium', 'No Entra ID administrator', 'Add an azuread_administrator block'); }
    }]],
    [/^(postgresql|mysql)_flexible_server$/, [publicNetwork('medium', l => !!l.get('delegated_subnet_id') || l.get('public_network_access') === 'Disabled')]],
    [/^(mssql|sql|postgresql|mysql)(_flexible_server)?_firewall_rule$/, [firewallRule]],
    [/^(servicebus|eventhub)_namespace$|^cognitive_account$/, [oldTls, localAuth, publicNetwork('low', l => denies(l.get('network_rule_set', 'network_rulesets', 'network_acls')))]],
    [/^network_security_group$/, [(l, report) => list(l.get('security_rule')).forEach(rule => openPorts(rule, report))]],
    [/^network_security_rule$/, [(l, report) => openPorts(l.a, report)]],
    [/^application_gateway$/, [(l, report) => {
        const tier = known(at(l.get('sku'), 'tier')) ?? known(at(l.get('sku'), 'name'));
        if (tier && !/^WAF/i.test(String(tier))) { report('waf', 'medium', 'No web application firewall', 'Use the WAF_v2 tier'); }
    }]],
    [/^subnet$/, [(l, report) => {
        const name = String(known(l.a.name) ?? '');
        if (!/^(Gateway|AzureFirewall|AzureFirewallManagement|AzureBastion|RouteServer)Subnet$/.test(name) && !l.a.delegation
            && !l.pointedAtBy(/^azurerm_subnet_network_security_group_association$/)) { report('no-nsg', 'low', 'No network security group', 'Attach one with azurerm_subnet_network_security_group_association'); }
    }]],
];

/** The advice speaks Terraform; these are the same settings in Bicep and ARM. */
const ARM_NAMES: [string, string][] = [
    ['public_network_access_enabled = false', "publicNetworkAccess to 'Disabled'"], ['ftps_state = "Disabled" in site_config', "ftpsState to 'Disabled' in siteConfig"],
    ['remote_debugging_enabled = false in site_config', 'remoteDebuggingEnabled to false in siteConfig'], ['https_traffic_only_enabled = true', 'supportsHttpsTrafficOnly to true'],
    ['https_only = true', 'httpsOnly to true'], ['allow_nested_items_to_be_public = false', 'allowBlobPublicAccess to false'], ['shared_access_key_enabled = false', 'allowSharedKeyAccess to false'],
    ['purge_protection_enabled = true', 'enablePurgeProtection to true'], ['rbac_authorization_enabled = true', 'enableRbacAuthorization to true'], ['private_cluster_enabled = true', 'enablePrivateCluster to true'],
    ['list authorized_ip_ranges', 'list authorizedIPRanges'], ['Remove role_based_access_control_enabled = false', 'Set enableRBAC to true'], ['local_account_disabled = true', 'disableLocalAccounts to true'],
    ['network_policy in network_profile', 'networkPolicy in networkProfile'], ['remove disable_password_authentication = false', 'set disablePasswordAuthentication to true'], ['encryption_at_host_enabled = true', 'encryptionAtHost to true'],
    ['admin_enabled = false', 'adminUserEnabled to false'], ['anonymous_pull_enabled = false', 'anonymousPullEnabled to false'], ['non_ssl_port_enabled = false', 'enableNonSslPort to false'],
    ['Add an azuread_administrator block', 'Set administrators on the server'], ['Attach one with azurerm_subnet_network_security_group_association', 'Set networkSecurityGroup on the subnet'],
    ['Add an identity block', 'Set identity'], ['a sensitive variable without a default', 'a @secure() parameter without a default'],
];
const inArmNames = (fix: string) => ARM_NAMES.reduce((text, [from, to]) => text.replace(from, to), fix);

const SECRETS = /^(administrator_login_password|administrator_password|admin_password|password|master_password|master_user_password|auth_token|root_password)$/;

export function findings(project: Project): Finding[] {
    const out = new Map<string, Finding>();
    const pointers = new Map<string, Set<string>>();
    for (const r of project.resources) { for (const { to } of r.refs) { (pointers.get(to) ?? pointers.set(to, new Set()).get(to)!).add(r.type); } }
    const provider = Number(/\d+/.exec(project.providers.find(p => p.name === 'azurerm')?.version ?? '')?.[0] ?? NaN);

    for (const r of project.resources) {
        const cloud = cloudOf(r.type), type = r.type.replace(/^(azurerm|aws|google)_/, '');
        for (const { attrs: a } of r.instances) {
            const look: Look = {
                a, provider: Number.isNaN(provider) ? undefined : provider,
                get: (...names) => a[names.find(n => a[n] !== undefined && a[n] !== null) ?? names[0]],
                pointedAtBy: re => [...pointers.get(r.address) ?? []].some(t => re.test(t)),
            };
            const report: Report = (id, severity, title, fix) => { out.set(`${r.address}|${id}`, { address: r.address, id, severity, title, fix }); };
            for (const [re, checks] of { azure: CHECKS, aws: AWS_CHECKS, google: GOOGLE_CHECKS }[cloud]) { if (re.test(type)) { checks.forEach(check => check(look, report)); } }
            for (const [k, v] of Object.entries(a)) {
                if (SECRETS.test(k) && typeof v === 'string' && v) { report('secret', 'high', `${k.charAt(0).toUpperCase()}${k.slice(1).replace(/_/g, ' ')} is readable in the code`, `Take it from ${{ azure: 'a Key Vault', aws: 'Secrets Manager', google: 'Secret Manager' }[cloud]} or from a sensitive variable without a default`); }
            }
        }
    }
    if (project.language !== 'terraform') { out.forEach(f => { f.fix = inArmNames(f.fix); }); }
    return [...out.values()].sort((x, y) => SEVERITIES.indexOf(x.severity) - SEVERITIES.indexOf(y.severity) || x.address.localeCompare(y.address));
}

/** Types that take tags, from the azurerm provider documentation. */
const TAGGABLE = new Set<string>((JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'taggable-azure.json'), 'utf8')) as string[]).map(t => `azurerm_${t}`));

/** The AWS types that are worth a tag: what shows up on a bill, and what others need to find an owner for. */
const AWS_TAGGABLE = /^aws_(instance|ebs_volume|autoscaling_group|launch_template|eks_cluster|eks_node_group|ecs_cluster|ecs_service|lambda_function|ecr_repository|vpc|subnet|security_group|nat_gateway|internet_gateway|eip|lb|alb|elb|lb_target_group|vpc_endpoint|vpn_connection|route53_zone|wafv2_web_acl|cloudfront_distribution|s3_bucket|efs_file_system|db_instance|(rds|docdb|neptune|redshift|msk)_cluster|(rds|docdb|neptune)_cluster_instance|elasticache_cluster|elasticache_replication_group|dynamodb_table|(opensearch|elasticsearch)_domain|mq_broker|kinesis_stream|sqs_queue|sns_topic|sfn_state_machine|kms_key|secretsmanager_secret|cloudwatch_log_group|cloudwatch_metric_alarm|iam_role)$/;

/** The same for Google, which calls its tags labels. */
const GOOGLE_TAGGABLE = /^google_(compute_(instance|disk|region_disk|address|global_address|snapshot|image|vpn_tunnel|(global_)?forwarding_rule)|container_cluster|storage_bucket|sql_database_instance|redis_instance|cloud_run_v2_(service|job)|cloudfunctions2?_function|pubsub_(topic|subscription)|bigquery_dataset|spanner_instance|filestore_instance|secret_manager_secret|kms_crypto_key|artifact_registry_repository|dns_managed_zone|dataproc_cluster)$/;
const labels = (attrs: Attrs) => attrs.labels ?? attrs.resource_labels ?? at(attrs.settings, 'user_labels');

/** Required tags a resource lacks. No cloud is asked for the right case: Azure ignores it, and in AWS a tag in another case is a typing mistake. */
export function missingTags(r: Resource, required: string[]): string[] {
    const google = GOOGLE_TAGGABLE.test(r.type);
    if (!TAGGABLE.has(r.type) && !AWS_TAGGABLE.test(r.type) && !google) { return []; }
    const always = known(google ? r.provider?.default_labels : at(r.provider?.default_tags, 'tags'));
    return required.filter(tag => r.instances.some(({ attrs }) => {
        const tags = google ? labels(attrs) : attrs.tags;
        return !isUnknown(tags) && !Object.keys({ ...always, ...tags }).some(k => k.toLowerCase() === tag.toLowerCase());
    }));
}
