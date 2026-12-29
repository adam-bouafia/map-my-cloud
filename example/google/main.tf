# The same kind of small web shop on Google Cloud, to try the extension.
terraform {
  required_version = ">= 1.9"
  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 7.0"
    }
  }
}

provider "google" {
  project = "shop-test"
  region  = "europe-west4"
  zone    = "europe-west4-a"
  default_labels = {
    environment = "test"
    owner       = "platform"
  }
}

# Network

resource "google_compute_network" "main" {
  name                    = "shop"
  auto_create_subnetworks = false
}

resource "google_compute_subnetwork" "nodes" {
  name          = "nodes"
  network       = google_compute_network.main.id
  ip_cidr_range = "10.0.0.0/20"
}

resource "google_compute_subnetwork" "tools" {
  name          = "tools"
  network       = google_compute_network.main.id
  ip_cidr_range = "10.0.16.0/24"
}

resource "google_compute_router" "main" {
  name    = "shop"
  network = google_compute_network.main.id
}

resource "google_compute_router_nat" "main" {
  name                               = "shop-nat"
  router                             = google_compute_router.main.name
  nat_ip_allocate_option             = "AUTO_ONLY"
  source_subnetwork_ip_ranges_to_nat = "ALL_SUBNETWORKS_ALL_IP_RANGES"
}

# Deliberately open to the whole internet: this is one of the findings.
resource "google_compute_firewall" "ssh" {
  name          = "allow-ssh"
  network       = google_compute_network.main.id
  source_ranges = ["0.0.0.0/0"]
  allow {
    protocol = "tcp"
    ports    = ["22"]
  }
}

# Web shop

resource "google_service_account" "nodes" {
  account_id = "shop-nodes"
}

resource "google_container_cluster" "main" {
  name                     = "shop"
  location                 = "europe-west4-a"
  network                  = google_compute_network.main.id
  subnetwork               = google_compute_subnetwork.nodes.id
  remove_default_node_pool = true
  initial_node_count       = 1
  private_cluster_config {
    enable_private_nodes = true
  }
  workload_identity_config {
    workload_pool = "shop-test.svc.id.goog"
  }
}

resource "google_container_node_pool" "web" {
  name       = "web"
  cluster    = google_container_cluster.main.id
  node_count = 2
  node_config {
    machine_type    = "e2-standard-2"
    disk_size_gb    = 50
    service_account = google_service_account.nodes.email
  }
}

resource "google_compute_instance" "tools" {
  name         = "tools"
  machine_type = "n2-standard-2"
  boot_disk {
    initialize_params {
      image = "debian-cloud/debian-13"
      size  = 20
      type  = "pd-balanced"
    }
  }
  network_interface {
    subnetwork = google_compute_subnetwork.tools.id
  }
}

resource "google_pubsub_topic" "orders" {
  name = "orders"
}

resource "google_cloud_run_v2_service" "mail" {
  name     = "send-mail"
  location = "europe-west4"
  template {
    containers {
      image = "europe-docker.pkg.dev/shop-test/shop/mail"
    }
  }
}

resource "google_pubsub_subscription" "mail" {
  name  = "mail"
  topic = google_pubsub_topic.orders.id
  push_config {
    push_endpoint = google_cloud_run_v2_service.mail.uri
  }
}

# Data

# The open price list has no Cloud SQL prices, so this one shows up without an amount.
resource "google_sql_database_instance" "main" {
  name             = "shop-db"
  database_version = "POSTGRES_17"
  settings {
    tier = "db-custom-2-8192"
    ip_configuration {
      ipv4_enabled    = false
      private_network = google_compute_network.main.id
      ssl_mode        = "ENCRYPTED_ONLY"
    }
    backup_configuration {
      enabled = true
    }
  }
}

resource "google_storage_bucket" "images" {
  name                        = "shop-images"
  location                    = "EU"
  uniform_bucket_level_access = true
}
