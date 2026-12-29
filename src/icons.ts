/** Our own icons, one per kind of thing, the same for every cloud, and the plain name of a resource type. */

/** The colour says the family, the drawing the kind. Lines on a grid of 24 by 24. */
const FAMILIES: Record<string, Record<string, string>> = {
    '#2b6cb0': { // compute
        server: '<path d="M6 5.5h12v5.5H6zM6 13h12v5.5H6z"/><path d="M9 8.3h.01M9 15.8h.01M12 8.3h3M12 15.8h3"/>',
        servers: '<path d="M5.5 9h10v9h-10zM8.5 9V6h10v9h-3"/><path d="M8.5 12.5h4M8.5 15h4"/>',
        container: '<path d="M12 4.8l6.3 3.6v7.2L12 19.2l-6.3-3.6V8.4zM5.7 8.4L12 12l6.3-3.6M12 12v7.2"/>',
        cluster: '<path d="M12 8.5v7M12 12l-4.5 3M12 12l4.5 3"/><circle cx="12" cy="6.6" r="2"/><circle cx="6.3" cy="16" r="2"/><circle cx="17.7" cy="16" r="2"/><circle cx="12" cy="17.5" r="2"/>',
        function: '<path d="M13.3 4.5L7 13h4.7l-1 6.5L17 11h-4.7z"/>',
        plan: '<path d="M5.5 6h13v9h-13zM9 18.5h6M12 15v3.5M8.5 9h7M8.5 12h4"/>',
        image: '<path d="M12 5l7 3.5-7 3.5-7-3.5zM5 12l7 3.5 7-3.5M5 15.5L12 19l7-3.5"/>'
    },
    '#5b4fb3': { // network
        network: '<path d="M9.5 5h5v4h-5zM4.5 15h5v4h-5zM14.5 15h5v4h-5zM12 9v3M7 15v-3h10v3"/>',
        subnet: '<path d="M8.5 7L4.5 12l4 5M15.5 7l4 5-4 5M9.5 12h.01M12 12h.01M14.5 12h.01"/>',
        plug: '<path d="M7 9.5h10V13a5 5 0 0 1-10 0zM9.5 9.5V5.5M14.5 9.5V5.5M12 18v1.5"/>',
        address: '<path d="M12 19.5s-5.5-5-5.5-9.2a5.5 5.5 0 0 1 11 0c0 4.2-5.5 9.2-5.5 9.2z"/><circle cx="12" cy="10.2" r="1.9"/>',
        route: '<path d="M6 18.5V13q0-3 3-3h8.5M14.5 6.8L17.7 10l-3.2 3.2"/>',
        balancer: '<path d="M4.5 12h5M9.5 12l6-5.5M9.5 12h6M9.5 12l6 5.5"/><circle cx="17.4" cy="6.3" r="1.7"/><circle cx="17.4" cy="12" r="1.7"/><circle cx="17.4" cy="17.7" r="1.7"/>',
        gateway: '<path d="M5 9h13M15 6l3 3-3 3M19 15.5H6M9 12.5l-3 3 3 3"/>',
        names: '<path d="M12 4.5v15M6.5 6h9.5l2 2-2 2H6.5zM17.5 12H8.3l-1.8 1.8 1.8 1.8h9.2z"/>',
        web: '<circle cx="12" cy="12" r="7"/><ellipse cx="12" cy="12" rx="3" ry="7"/><path d="M5 12h14"/>',
        api: '<path d="M8.5 6.5q-2 0-2 2v1.7q0 1.8-1.5 1.8 1.5 0 1.5 1.8v1.7q0 2 2 2M15.5 6.5q2 0 2 2v1.7q0 1.8 1.5 1.8-1.5 0-1.5 1.8v1.7q0 2-2 2M10.5 12h3"/>'
    },
    '#1f7a5c': { // data
        database: '<ellipse cx="12" cy="7" rx="6" ry="2.3"/><path d="M6 7v10c0 1.3 2.7 2.3 6 2.3s6-1 6-2.3V7M6 12c0 1.3 2.7 2.3 6 2.3s6-1 6-2.3"/>',
        cache: '<path d="M6 17.5a7.5 7.5 0 1 1 12 0zM12 13.5l3-4"/>',
        table: '<path d="M5 6h14v12H5zM5 10h14M5 14h14M10 6v12"/>',
        bucket: '<ellipse cx="12" cy="7" rx="6.5" ry="2"/><path d="M5.5 7L7.3 18q4.7 2 9.4 0L18.5 7"/>',
        disk: '<path d="M5.5 5h13v14h-13z"/><circle cx="12" cy="10.5" r="3"/><path d="M8.5 16.3h4"/>',
        backup: '<path d="M5.5 6.5V10H9M5.7 10a6.8 6.8 0 1 1-.4 3.5M12 8.7V12.3l2.5 1.5"/>'
    },
    '#a3476b': { // move
        message: '<path d="M4.8 7h14.4v10.5H4.8zM4.8 7.5l7.2 5.5 7.2-5.5"/>',
        stream: '<path d="M5 8c2.3-2.5 4.7 2.5 7 0s4.7 2.5 7 0M5 12.5c2.3-2.5 4.7 2.5 7 0s4.7 2.5 7 0M5 17c2.3-2.5 4.7 2.5 7 0s4.7 2.5 7 0"/>',
        flow: '<path d="M4.5 5.5h5v4h-5zM14.5 10h5v4h-5zM4.5 14.5h5v4h-5zM9.5 7.5H12v9H9.5M12 12h2.5"/>',
        device: '<path d="M8 8h8v8H8zM10 8V5M14 8V5M10 19v-3M14 19v-3M8 10H5M8 14H5M19 10h-3M19 14h-3"/>',
        ai: '<path d="M12 4.5l1.9 5.6 5.6 1.9-5.6 1.9L12 19.5l-1.9-5.6L4.5 12l5.6-1.9z"/>',
        search: '<circle cx="10.7" cy="10.7" r="5"/><path d="M14.5 14.5l4.5 4.5"/>'
    },
    '#a8431f': { // guard
        shield: '<path d="M12 4.5l6.5 2.3v5c0 4-2.8 6.4-6.5 7.7-3.7-1.3-6.5-3.7-6.5-7.7v-5z"/>',
        key: '<circle cx="8.5" cy="12" r="3.5"/><path d="M12 12h7.5v3M16 12v2.5"/>',
        person: '<circle cx="12" cy="8.7" r="3.2"/><path d="M5.8 19c0-3.6 2.8-5.5 6.2-5.5s6.2 1.9 6.2 5.5"/>',
        certificate: '<path d="M5 5.5h14v9H5z"/><circle cx="12" cy="14.5" r="2.3"/><path d="M10.7 16.5V20l1.3-.9 1.3.9v-3.5M8 8.7h8"/>',
        lock: '<path d="M6.5 11h11v8h-11zM9 11V8.3a3 3 0 0 1 6 0V11"/>',
        policy: '<path d="M6.5 5h11v14.5h-11zM9 12.3l2.2 2.2 3.8-4.5"/>'
    },
    '#52616f': { // manage
        chart: '<path d="M5 19h14M8 16v-4M12 16V6.5M16 16v-7"/>',
        bell: '<path d="M7.5 16.5v-5a4.5 4.5 0 0 1 9 0v5M5.8 16.5h12.4M10.5 19.3h3M12 7V5"/>',
        log: '<path d="M6.5 4.8h8l3 3v11.4h-11zM9.3 10.5h5.4M9.3 13.3h5.4M9.3 16h3"/>',
        settings: '<path d="M5 8h7M16 8h3M5 16h3M12 16h7"/><circle cx="14" cy="8" r="2"/><circle cx="10" cy="16" r="2"/>',
        folder: '<path d="M4.8 6h5l1.7 2.3h7.7V18H4.8z"/>',
        module: '<path d="M5.5 5.5h13v13h-13z" stroke-dasharray="3 2"/><path d="M9 12h6M12 9v6"/>',
        other: '<path d="M6 6h12v12H6z"/><path d="M12 12h.01"/>'
    }
};
const DRAWN = new Map(Object.entries(FAMILIES).flatMap(([color, kinds]) => Object.entries(kinds).map(([kind, lines]) => [kind, { color, lines }] as const)));

/** Kinds by the start of the resource type, without its provider. The longest start wins, so `mssql_managed_` beats `mssql_`. */
const KINDS: Record<string, string> = {
    server: 'virtual_machine linux_virtual_machine windows_virtual_machine dedicated_host virtual_desktop_host_pool virtual_desktop_workspace virtual_desktop_ '
        + 'vmware_ dev_test_ dev_center stack_hci_ arc_machine mssql_virtual_machine',
    servers: 'virtual_machine_scale_set linux_virtual_machine_scale_set windows_virtual_machine_scale_set orchestrated_virtual_machine_scale_set availability_set '
        + 'proximity_placement_group dedicated_host_group capacity_reservation batch_ service_fabric_ hdinsight_',
    container: 'container_group container_app',
    cluster: 'kubernetes_ kubernetes_fleet_ arc_kubernetes_ redhat_openshift_cluster container_app_environment',
    function: 'function_app linux_function_app windows_function_app',
    plan: 'service_plan app_service_plan app_service_environment',
    image: 'image shared_image gallery_application virtual_desktop_application_group container_registry resource_group_template_deployment',
    network: 'virtual_network virtual_network_gateway_connection virtual_network_peering virtual_wan virtual_hub network_manager',
    subnet: 'subnet',
    plug: 'network_interface private_endpoint private_link_',
    address: 'public_ip public_ip_prefix ip_group',
    route: 'route',
    balancer: 'lb application_gateway application_load_balancer traffic_manager_',
    gateway: 'bastion_host nat_gateway virtual_network_gateway local_network_gateway express_route_ vpn_ point_to_site_',
    names: 'dns_ private_dns_ private_dns_resolver',
    web: 'app_service linux_web_app windows_web_app static_web_app static_site spring_cloud_ maps_ frontdoor cdn_ cdn_frontdoor_',
    api: 'api_management healthcare_',
    database: 'sql_server sql_ mssql_ mssql_server mssql_elasticpool sql_elasticpool mssql_managed_ sql_managed_ mysql_ mariadb_ postgresql_ cosmosdb_ mongo_cluster '
        + 'oracle_ kusto_ confidential_ledger',
    cache: 'redis_ managed_redis',
    table: 'storage_table analysis_services_ powerbi_embedded',
    bucket: 'storage_ storage_container',
    disk: 'managed_disk snapshot disk_pool storage_share storage_sync netapp_ elastic_san hpc_cache data_share',
    backup: 'recovery_services_ backup_ site_recovery_ data_protection_',
    message: 'notification_hub signalr_ web_pubsub communication_service storage_queue servicebus_ eventgrid_ eventgrid_domain eventgrid_event_subscription '
        + 'eventgrid_system_topic relay_',
    stream: 'stream_analytics_ eventhub eventhub_cluster',
    flow: 'data_factory databricks_ synapse_ logic_app_',
    device: 'iothub iothub_dps iotcentral_ digital_twins_',
    ai: 'cognitive_ bot_ machine_learning_ ai_',
    search: 'search_ purview_account',
    shield: 'network_security_group network_security_rule application_security_group web_application_firewall_policy firewall firewall_policy '
        + 'network_ddos_protection_plan network_security_perimeter security_center_ sentinel_ attestation_provider',
    key: 'disk_encryption_set ssh_public_key key_vault dedicated_hardware_security_module',
    person: 'user_assigned_identity federated_identity_credential role_ active_directory_domain_service aadb2c_directory',
    certificate: 'app_service_certificate',
    lock: 'management_lock',
    policy: 'policy_',
    chart: 'network_watcher application_insights monitor_ monitor_diagnostic_setting dashboard_grafana portal_dashboard consumption_budget_ chaos_studio_ '
        + 'load_test',
    bell: 'monitor_action_group monitor_metric_alert monitor_scheduled_query_rules_ monitor_activity_log_alert',
    log: 'log_analytics_',
    settings: 'maintenance_ app_configuration monitor_autoscale_setting monitor_data_collection_ automation_',
    folder: 'resource_group management_group subscription lighthouse_'
};
const AWS_KINDS: Record<string, string> = {
    server: 'instance spot_instance_request ec2_host lightsail_ workspaces_',
    servers: 'autoscaling_ launch_ placement_group batch_ emr_ elastic_beanstalk_',
    container: 'ecs_service ecs_task_definition apprunner_',
    cluster: 'ecs_ eks_',
    function: 'lambda_',
    image: 'ami ecr_ ecrpublic_ imagebuilder_ cloudformation_',
    network: 'vpc default_vpc ec2_transit_gateway vpc_peering_connection',
    subnet: 'subnet default_subnet',
    plug: 'network_interface vpc_endpoint',
    address: 'eip',
    route: 'route route_table default_route_table main_route_table_association',
    balancer: 'lb alb elb lb_target_group alb_target_group globalaccelerator_',
    gateway: 'internet_gateway egress_only_internet_gateway nat_gateway vpn_ customer_gateway ec2_client_vpn_ dx_',
    names: 'route53_ service_discovery_',
    web: 'cloudfront_ amplify_',
    api: 'api_gateway_ apigatewayv2_ appsync_',
    database: 'db_ rds_ docdb_ neptune_ redshift_ redshiftserverless_',
    cache: 'elasticache_ dax_ memorydb_',
    table: 'dynamodb_ keyspaces_ athena_ timestreamwrite_',
    bucket: 's3_ s3tables_ s3vectors_',
    disk: 'ebs_ efs_ fsx_ volume_attachment',
    backup: 'backup_ glacier_ dlm_',
    message: 'sqs_ sns_ ses_ sesv2_ mq_ cloudwatch_event_ scheduler_',
    stream: 'kinesis_ msk_ mskconnect_',
    flow: 'sfn_ glue_ pipes_ codepipeline codebuild_ codedeploy_ mwaa_',
    device: 'iot_',
    ai: 'bedrock_ bedrockagent_ sagemaker_ comprehend_ lex_ lexv2models_',
    search: 'opensearch_ opensearchserverless_ elasticsearch_ kendra_',
    shield: 'security_group default_security_group vpc_security_group_ network_acl default_network_acl networkfirewall_ wafv2_ waf_ wafregional_ shield_ guardduty_ securityhub_ inspector2_ accessanalyzer_',
    key: 'kms_ key_pair secretsmanager_ cloudhsm_v2_',
    person: 'iam_ cognito_ identitystore_ ssoadmin_ ram_',
    certificate: 'acm_ acmpca_',
    policy: 'config_ organizations_ controltower_',
    chart: 'cloudwatch_ budgets_ grafana_ prometheus_ xray_',
    bell: 'cloudwatch_metric_alarm cloudwatch_composite_alarm',
    log: 'cloudwatch_log_ cloudtrail flow_log',
    settings: 'ssm_ appconfig_ appautoscaling_ db_parameter_group db_option_group elasticache_parameter_group rds_cluster_parameter_group',
    folder: 'resourcegroups_ servicecatalog_ account_'
};
const GOOGLE_KINDS: Record<string, string> = {
    server: 'compute_instance workstations_ notebooks_ workbench_',
    servers: 'compute_instance_template compute_instance_group compute_region_instance_group compute_instance_group_manager compute_region_instance_group_manager compute_node_ compute_autoscaler dataproc_ batch_',
    container: 'cloud_run_ container_node_pool',
    cluster: 'container_ gke_ edgecontainer_',
    function: 'cloudfunctions_ cloudfunctions2_',
    plan: 'app_engine_',
    image: 'compute_image compute_machine_image artifact_registry_ container_registry container_analysis_',
    network: 'compute_network compute_shared_vpc network_connectivity_ compute_network_peering',
    subnet: 'compute_subnetwork',
    plug: 'compute_service_attachment compute_network_attachment compute_network_endpoint compute_network_endpoint_group vpc_access_ service_networking_ compute_interconnect',
    address: 'compute_address compute_global_address',
    route: 'compute_route compute_router',
    balancer: 'compute_forwarding_rule compute_global_forwarding_rule compute_backend_ compute_url_map compute_target_ compute_health_check compute_region_backend_ compute_region_url_map compute_region_target_ compute_region_health_check',
    gateway: 'compute_router_nat compute_vpn_ compute_ha_vpn_ compute_external_vpn_',
    names: 'dns_ service_directory_',
    api: 'api_gateway_ apigee_ endpoints_',
    database: 'sql_ spanner_ alloydb_ oracle_',
    cache: 'redis_ memcache_ memorystore_',
    table: 'bigquery_ bigtable_ firestore_ datastore_ firebase_',
    bucket: 'storage_',
    disk: 'compute_disk compute_region_disk compute_attached_disk filestore_ netapp_',
    backup: 'compute_snapshot compute_resource_policy backup_dr_ gke_backup_',
    message: 'pubsub_ cloud_tasks_ cloud_scheduler_ eventarc_',
    stream: 'dataflow_ datastream_ managed_kafka_',
    flow: 'workflows_ composer_ cloudbuild_ clouddeploy_ data_fusion_ dataform_',
    ai: 'vertex_ai_ dialogflow_ discovery_engine_ document_ai_',
    search: 'data_catalog_ dataplex_',
    shield: 'compute_firewall compute_security_policy compute_region_security_policy compute_network_firewall_ network_security_ scc_ binary_authorization_ access_context_manager_ recaptcha_',
    key: 'kms_ secret_manager_ apikeys_',
    person: 'service_account iam_ iap_ identity_platform_ cloud_identity_',
    certificate: 'compute_ssl_ compute_managed_ssl_ certificate_manager_ privateca_',
    policy: 'org_policy_ organization_policy tags_',
    chart: 'monitoring_ billing_ looker_',
    bell: 'monitoring_alert_policy monitoring_notification_channel',
    log: 'logging_',
    settings: 'project_service os_config_ parameter_manager_',
    folder: 'project folder organization'
};
const prefixes = (kinds: Record<string, string>) => Object.entries(kinds).flatMap(([kind, starts]) => starts.split(' ').map(start => [start, kind] as [string, string])).sort(([a], [b]) => b.length - a.length);
const PREFIXES: Record<string, [string, string][]> = { azurerm: prefixes(KINDS), aws: prefixes(AWS_KINDS), google: prefixes(GOOGLE_KINDS) };

export function iconName(type: string): string {
    if (type === 'module') { return 'module'; }
    const [cloud] = type.split('_', 1), bare = type.slice(cloud.length + 1);
    const hit = PREFIXES[cloud]?.find(([p]) => bare === p || bare.startsWith(p.endsWith('_') ? p : p + '_'));
    return hit ? hit[1] : 'other';
}

export function iconSvg(name: string): string {
    const { color, lines } = DRAWN.get(name)!;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="5" fill="${color}"/>`
        + `<g fill="none" stroke="#fff" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${lines}</g></svg>`;
}
const WORDS: Record<string, string> = {
    aks: 'AKS', api: 'API', app: 'app', cdn: 'CDN', cosmosdb: 'Cosmos DB', ddos: 'DDoS', dns: 'DNS', eventgrid: 'Event Grid', eventhub: 'Event Hubs', frontdoor: 'Front Door',
    hdinsight: 'HDInsight', iothub: 'IoT Hub', ip: 'IP', kusto: 'Data Explorer', lb: 'Load balancer', mssql: 'SQL', mysql: 'MySQL', mariadb: 'MariaDB', nat: 'NAT', netapp: 'NetApp',
    postgresql: 'PostgreSQL', servicebus: 'Service Bus', signalr: 'SignalR', sql: 'SQL', ssh: 'SSH', vm: 'VM', vpn: 'VPN', wan: 'WAN', elasticpool: 'elastic pool',
    linux: 'Linux', windows: 'Windows', kubernetes: 'Kubernetes', redis: 'Redis', databricks: 'Databricks',
    acm: 'ACM', apigatewayv2: 'API Gateway', cloudfront: 'CloudFront', cloudwatch: 'CloudWatch', docdb: 'DocumentDB', dynamodb: 'DynamoDB', ebs: 'EBS', ec2: 'EC2', ecr: 'ECR', ecs: 'ECS', efs: 'EFS',
    eip: 'Elastic IP', eks: 'EKS', elasticache: 'ElastiCache', elb: 'Classic load balancer', iam: 'IAM', kms: 'KMS', mq: 'MQ', msk: 'MSK', opensearch: 'OpenSearch', rds: 'RDS', route53: 'Route 53',
    s3: 'S3', secretsmanager: 'Secrets Manager', sfn: 'Step Functions', sns: 'SNS', sqs: 'SQS', ssm: 'SSM', vpc: 'VPC', wafv2: 'WAF',
    alloydb: 'AlloyDB', bigquery: 'BigQuery', bigtable: 'Bigtable', cloudbuild: 'Cloud Build', cloudfunctions: 'Cloud Functions', cloudfunctions2: 'Cloud Functions', gke: 'GKE', filestore: 'Filestore', firestore: 'Firestore', ha: 'HA', memcache: 'Memcached',
    http: 'HTTP', https: 'HTTPS', pubsub: 'Pub/Sub', ssl: 'SSL', tcp: 'TCP', url: 'URL', v2: '', run: 'Run', subnetwork: 'subnet'
};

const LABELS: Record<string, string> = { aws_instance: 'EC2 instance', aws_db_instance: 'RDS database', aws_db_subnet_group: 'RDS subnet group', aws_alb: 'Load balancer',
    google_container_cluster: 'GKE cluster', google_container_node_pool: 'GKE node pool', google_compute_instance: 'VM instance', google_sql_database_instance: 'Cloud SQL database', google_compute_router_nat: 'Cloud NAT' };

/** azurerm_linux_virtual_machine becomes "Linux virtual machine". */
export function typeLabel(type: string): string {
    if (LABELS[type]) { return LABELS[type]; }
    const text = type.replace(/^azurerm_|^aws_|^google_compute_(?=.)|^google_|^arm_(part_)?/, '').split('_').map(w => WORDS[w] ?? w).filter(Boolean).join(' ');
    return text.charAt(0).toUpperCase() + text.slice(1);
}
