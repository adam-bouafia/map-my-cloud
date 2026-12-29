<p align="center">
  <img src="media/icon.png" width="128" alt="Map My Cloud icon: a white cloud with a map pin in it">
</p>

<h1 align="center">Map My Cloud: Cost Calculator</h1>

<p align="center"><i>See what your infrastructure code builds, and what it costs.</i></p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="License: MIT"></a>
  <img src="https://img.shields.io/badge/VS%20Code-1.90%2B-007acc?style=flat-square" alt="VS Code 1.90 or newer">
  <img src="https://img.shields.io/badge/Terraform-Azure%2C%20AWS%20and%20Google%20Cloud-7b42bc?style=flat-square" alt="Terraform for Azure, AWS and Google Cloud">
  <img src="https://img.shields.io/badge/Bicep%20and%20ARM-templates-0078d4?style=flat-square" alt="Bicep and ARM templates">
  <img src="https://img.shields.io/badge/currencies-21-2ea44f?style=flat-square" alt="21 currencies">
</p>

<p align="center">
  <b>A map of your Azure, AWS and Google Cloud infrastructure, drawn from the Terraform, Bicep or ARM
  files in your editor:</b> networks, resources, the monthly list price of each one, and what is open to the
  internet. No cloud login, no deployment, no telemetry.
</p>

## Privacy: what it sends and what it writes

- **Where it goes**: only to Microsoft's public price service, `https://prices.azure.com`, run by Microsoft Corporation in the
  United States. Its servers can be in other countries.
- **When**: **by itself**, in the background, when you open or save a Terraform, Bicep or ARM file, when you open the map
  and when you change a setting. The same price is asked at most once in seven days.
- **What is in it**: the name of an Azure service, a region, a currency, and sometimes the name of a product or a
  machine size, such as `Standard_D4s_v5`. **No** code, file names, resource names, budget, account or passwords.
- **Why**: to get today's Azure prices and the exchange rate of your currency, also for a project without Azure.
- **Personal data**: Microsoft sees your IP address, as every website does. This extension does not anonymise it. How long Microsoft
  keeps it and with whom it is shared is in [its privacy statement](https://privacy.microsoft.com/privacystatement).
- **What is kept**: the prices that come back, in the storage folder that VS Code gives this extension. They are used for seven
  days and then asked again. The author of this extension receives nothing, and nothing is shared with anyone else.
- **How to stop it**: turn off "Use today's prices" and there are no requests at all. Prices for AWS and Google
  Cloud always come from the lists inside the extension.
- **What it writes in your project**: nothing by itself. "Put the changes in my files", "Save PNG", "Save SVG" and an amount
  per month that you fill in do, when you use them. If you turn on "Picture on save", it also writes `architecture.png` each time
  you save, over a file with that name.
- **Your budget** and the plan made for it are never part of a request.
- **Secret values** never reach the panel or the pictures. Finding a password in the code shows where it is, not what it is.

<p align="center">
  <img src="docs/images/aws.png" width="820" alt="The map of a small web shop on AWS, with the price per month under each resource">
</p>

<p align="center">
  <img src="docs/images/azure.png" width="820" alt="The map of a small web shop on Azure, with the price per month under each resource">
</p>

<p align="center">
  <img src="docs/images/google.png" width="820" alt="The map of a small web shop on Google Cloud, with the price per month under each resource">
</p>

How prices are checked: [Prices](#prices).

---

## Install

Open the Extensions view in VS Code, search for "Map My Cloud" and press Install. To build it yourself, see [Build](#build).

Then open a folder with Terraform, Bicep or ARM files and use one of these:

| Where | What |
| --- | --- |
| **The cloud icon in the left bar** | Pick a project, open its map, and change every setting |
| **Map My Cloud in the status bar** | Hover or click it: open or save the map, pick the theme and the currency, switch options on or off. Both this and the icon above open files can be hidden under "Icons" |
| **The same icon above an open file** | Open the map of the project that file belongs to: `.tf`, `.tfvars`, `.bicep`, `.bicepparam` or an ARM template |
| **Right-click on a file or folder** | "Show on the map" |
| **Command palette** | "Map My Cloud: Show map", "Save map as PNG", "Save map as SVG" |

No project at hand? Open [`example/aws`](example/aws/), [`example/azure`](example/azure/) or [`example/google`](example/google/), the shops in
the pictures.

---

## What it does

- **Map**: regions or resource groups, networks and subnets as boxes, with the resources inside them.
  The icons are our own, one per kind of thing. Small parts such as network cards, rules and secrets are folded into
  the resource they belong to. Lines run around the resources, not through them.
- **Prices**: every resource shows its price per month and its share of the total. Click it to see
  each line, for example `3 × €0.2097 per hour × 730 hours`.
- **Currency**: 21 currencies, in the panel and in the side view. All three clouds have their prices in US dollars, turned into
  yours at the rate Microsoft uses in its own price list.
- **Budget** (Azure): fill in what you want to spend per month and choose between setups, from what you have
  now to the cheapest. The map shows the one you pick, and you get it as Terraform or Bicep. See [Budget](#budget).
- **Prices in the code**: above each resource in the editor. Click one to see it on the map. Switch
  it off under "Prices".
- **Reserved prices** (Azure): what the same setup costs when you commit to it for 1 or 3 years.
- **Things billed by use**: storage, logs and requests are listed apart and stay out of the total
  until you fill in an amount per month.
- **Findings**: databases and SSH open to the internet, passwords in the code, public storage, old
  TLS, missing tags and more. It knows the defaults of the provider, and it does not report a value
  it cannot know.
- **Real Terraform**: variables, locals, `.tfvars` (also as JSON), override files, `count`, `for_each`,
  functions, dynamic blocks and local modules are worked out. Compare `prod` and `test` by picking another `.tfvars` file.
- **Real Bicep and ARM**: parameters, parameter files, variables, loops, conditions, functions,
  nested templates and local modules. Modules from a registry are read too, once Bicep has
  downloaded them (`bicep restore`).
- **Live**: save a file and the map and the total follow. Open a file of another project and an
  open map goes along. Double-click a resource to open its code.
- **Light or dark**: the panel follows VS Code, and the Light/Dark button on the toolbar switches it.
- **Pictures**: PNG or SVG, in the colours you see. Turn on "Picture on save" to get a new `architecture.png` each time you
  save.

## Prices

**Azure**: from Microsoft's public
[Azure Retail Prices API](https://learn.microsoft.com/rest/api/cost-management/retail-prices/azure-retail-prices),
for the region in your code. They are kept for seven days. Without a connection the extension uses
its own list of 17,004 prices for East US and West Europe, and says so.

**AWS**: from the public [AWS Price List](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/price-changes.html).
Its files are hundreds of MB, so the extension brings a list of its own, made from them on 29 December 2026: 77,760 prices of
26 services in 13 regions. The date is on every map. AWS gives these prices for information only; what you pay is on
its [pricing pages](https://aws.amazon.com/pricing/). The regions are `us-east-1`, `us-east-2`, `us-west-2`, `ca-central-1`,
`eu-west-1`, `eu-west-2`, `eu-west-3`, `eu-central-1`, `eu-north-1`, `ap-south-1`, `ap-southeast-1`, `ap-southeast-2` and
`ap-northeast-1`. Any other region is priced as `us-east-1`, with a note.

**Google Cloud**: from the open [Google Cloud Pricing Cost Calculator](https://github.com/Cyclenerd/google-cloud-pricing-cost-calculator)
by Nils Knieling (Apache-2.0), because Google's own price service asks every user for a key. The extension brings a list
made from his file of 17 December 2026: 24,070 prices in 43 regions, for machines, disks, Windows licences, external addresses, NAT, VPN
and storage. The fee per Kubernetes cluster comes from Google's own page. What was changed is in
[`data/prices-google.LICENSE.txt`](data/prices-google.LICENSE.txt). It is not a price list of Google; what you pay is on
its [pricing pages](https://cloud.google.com/pricing/list). Google's discount for machines that run all month (sustained
use) is in the prices.

**What the total is**: pay-as-you-go list prices for a month of 730 hours, for everything that costs
money by existing.

**Reservations** are shown next to it, never in it: per resource, and for everything together. They
are Azure prices from the same API, so they need the live prices. Azure Cache for Redis can be reserved, but is not
in them yet. Reserved Instances and Savings Plans of AWS and the committed use discounts
of Google Cloud are not there yet.

**What it is not**: your invoice. Savings plans, Azure Hybrid Benefit on your
contract, free credits, taxes and negotiated prices are not in it. Neither is anything billed by use
until you fill it in.

**No guessing**: when a size, a region's price or a rule is missing, the resource says "price
unknown" and why. It is never counted as zero without telling you.

**How it was checked, AWS**: 44 resources were worked out by hand from AWS's own files and are compared in the tests. 591 prices
of 12 services were read a second time from AWS and were all the same. The 100 example projects of the public
[terraform-aws-modules](https://github.com/terraform-aws-modules) are read without an error.

**How it was checked, Google Cloud**: the total of the example, $263.08, was worked out by hand. The hourly prices of 493 machine sizes in
`us-central1` were compared with Google's own pages: 485 were the same, five `c3d-highcpu` sizes are 0.4% too low in the list, and three small
`g4-standard` sizes were 13% too low, so those three are left out and say "price unknown". 1,004 folders of public
Google Cloud projects are read without an error.

**How it was checked, Azure**: the seven priced resources of the example were calculated a second time by a
separate script, with its own queries to the live API. All seven and the total of €1,852.23 were the
same to the cent (25 December 2026, West Europe).

For Bicep, Microsoft's quickstart templates were read twice: once from the `.bicep` file and once from
the ARM template that Microsoft's compiler made of it. In 734 of 736 pairs the resources and the
total were the same. In the other two, the repository's own two files describe different resources.

**Region**: many Bicep files take the region from the resource group they are deployed to, which is
not in the code. Set it under "Prices"; until then it is priced as East US, with a note.

The built-in list has East US and West Europe. Other regions need the live prices; offline they are
priced as East US, with a note.

## Budget

For Azure resources. Those of AWS and Google Cloud keep their size and their price in every setup.

Open the **Budget** tab and fill in an amount per month. You get a list of setups to choose from, each with
its price and whether it fits. The one you pick opens and shows its sizes and what you lose:

- what you have now
- the same sizes, reserved for 1 or 3 years
- the same capacity for less
- smaller sizes only
- the best for your budget
- the best for your budget with reservations of 1 or 3 years, which often leaves room for bigger sizes
- the cheapest one found

Pick one and the map shows it, with the old and the new size, the new price in green and the old price
struck through. **Back to what you have now** brings your own infrastructure back. **Save PNG** and
**Save SVG** save the setup on the map; the picture made when you save a file is always your own code.

Below the list is what each change saves and what it costs you in return, then the code of that setup as
Terraform or Bicep: every resource that costs money, with only the lines that decide its price, the new
values in colour and the old ones behind them. The best for your budget is found in two steps:

1. **Sizes only.** Of all combinations that fit, the one that cuts the least capacity, and never below a
   quarter of what you wrote. Sizes with the same capacity for less money come along.
2. **Giving something up.** Only when sizes do not reach the budget: smaller still, burstable or Basic
   tiers, fewer copies, no standby server. Each of these says in colour what you lose.

If nothing fits, it shows the cheapest setup it found and what still costs the most.

- **What it can change**: virtual machines, scale sets, Kubernetes, App Service plans, container apps and
  instances, PostgreSQL, MySQL, SQL databases and managed instances, Redis, Cosmos DB, Service Bus, Event
  Hubs, container registries, Application Gateway and the type of Premium disks. SQL databases can
  move from vCores to DTUs, by Microsoft's rule that 100 DTUs are about one vCore.
- **What it never cuts**: firewalls, the web application firewall and the space for your data.
- **Must stay up**: tick it and standby servers, extra copies and uptime guarantees are never cut either.
- **Keep as it is** leaves a resource alone, and the rest is worked out again.
- **Put the changes in my files** (Terraform and Bicep) fills the new values in and shows the old and the new code.
  Save to keep them, or undo them. Where a size comes from a variable, a parameter or a module call, the new
  value goes there: in the `.tfvars` or parameter file, or in the default. When something else uses the same
  value, it shows you what, and you choose. What the code works out or does not allow stays as it is, and it
  says why. A default also counts for your other `.tfvars` files. **ARM templates** get the plan as a list
  of changes, without code.
- **Reservations** are bought in the Azure portal, so they change nothing in your files. Their prices are
  Microsoft's prices of today, and are not there when live prices are off. Deploy the new sizes first, then
  reserve them.
- **A warning when you save**, once, when a change takes the project over its budget.
- **It only suggests.** Nothing in your files changes until you press that button. The code does not say how
  busy a resource is, so look at its CPU and memory use before you make it smaller.
- **It stays on your computer.** The plan is made with the built-in price list. Prices of reservations are asked
  for a whole service at once, so no request says which size the plan picked, and your budget is in none. The budget
  is kept in the local storage of VS Code, not in the settings, so it is not synced and not committed.
  Each `.tfvars` or parameter file has its own.

## Limits

- Azure, AWS and Google Cloud. Terraform is read for the `azurerm`, `aws`, `google` and `google-beta` providers.
  CloudFormation, CDK, Deployment Manager and `.tf.json` files are not read.
- AWS: no prices for Spot machines, dedicated machines, Multi-AZ database clusters and paid Linux versions yet.
- Google Cloud: the open list has no prices for Cloud SQL, load balancers, Memorystore, custom machine sizes and some
  smaller services. They are on the map as "price unknown" and are not in the total.
- Terraform modules from the registry or from git are drawn as one block, because their code is not in your
  folder. What they create is not in the total.
- Not every resource type has a price rule yet, dedicated hosts for example. Those without one are listed as such.
- It shows what the code says, not what is running.

## Settings

All of them are in the side view behind the cloud icon, and under "Map My Cloud" in the VS Code
settings. One is easier to write by hand, amounts per month for things billed by use:

```json
"mapMyCloud.cost.usage": {
  "azurerm_storage_account.images": { "storage_gb": 500 },
  "aws_s3_bucket": { "storage_gb": 200 }
}
```

Use an address for one resource (in Bicep its symbolic name, with the module in front: `app.cache`), or a type for all of that type.

## Build

```bash
npm ci
npm run compile        # compiles the TypeScript
npm run prices:azure   # renews the built-in Azure prices
npm run prices:aws     # renews the AWS prices, downloads several GB
npm run prices:google  # renews the Google Cloud prices
npm run package        # makes the .vsix file
```

Press F5 in VS Code to try your changes in a second window.

| File | Job |
| --- | --- |
| `src/hcl.ts`, `src/terraform.ts` | Read the code and work out its values |
| `src/bicep.ts`, `src/armjson.ts`, `src/deployment.ts` | The same for Bicep and ARM |
| `src/armtypes.ts` | Which Bicep and ARM types match which Terraform types |
| `src/pricing/` | Price rules, the price list, the sums, the budget |
| `src/edit.ts`, `src/lens.ts` | The changes in your files, the prices in the code |
| `src/security.ts` | Findings and tags |
| `src/graph.ts`, `src/layout.ts`, `src/render.ts` | What is on the map, where, and how it is drawn |
| `src/extension.ts`, `media/` | VS Code, the panel and the side view |

To add a price, add a rule to `src/pricing/azure.ts`, `src/pricing/aws.ts` or `src/pricing/google.ts`.

## Support Map My Cloud

It is free and open source. If it saved you a surprise on the bill, a voluntary donation keeps it
moving: **[paypal.me/AdamBouafia](https://paypal.me/AdamBouafia)**. A donation unlocks nothing.

## Links

- [Changelog](CHANGELOG.md) · [Example projects](example/) · [Questions and problems](https://github.com/adam-bouafia/map-my-cloud/issues)
- Author: [Adam Bouafia](https://adam-bouafia.github.io) ·
  [GitHub](https://github.com/adam-bouafia) ·
  [LinkedIn](https://www.linkedin.com/in/adam-bouafia/)

## License

MIT. See [`LICENSE`](LICENSE). The Google Cloud price list is made from the work of Nils Knieling
([Apache-2.0](data/prices-google.LICENSE.txt)). The Barlow
typeface is under the [SIL Open Font License](media/fonts/OFL.txt). PNG files are made with
[resvg](https://github.com/linebender/resvg) (MPL-2.0), unchanged.

Azure is a trademark of Microsoft, AWS of Amazon, Google Cloud of Google, Terraform of HashiCorp. This project is not made, checked or
supported by any of them.

<p align="center"><i>The cheapest resource is the one you noticed before apply.</i></p>
