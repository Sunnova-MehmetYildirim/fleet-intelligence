# Fleet Intelligence deployment plan

The build reference is the running triage service at `https://pvs-triage-service.dev.mysunstrong.com/`. Fleet Intelligence uses that service's platform path: a Helm chart in the application repository, its own ECR images, and the image tag recorded in [SunStrong-Management/platform-helm](https://github.com/SunStrong-Management/platform-helm) at `fleet-intelligence/dev/config.json`. The key is `base.tag`, the first 8 characters of the commit. The readable repository is `SunStrong-Management/platform-helm`. Its reusable workflow `full-deploy.yaml` still checks out `sunpower/platform-helm` with a GitHub App and opens an automerge pull request. This application's workflow does not call that job and does not push images. Trevor Monk asked for that path. Karun documented it on [FM-785](https://sunstrong.atlassian.net/browse/FM-785).

The reference service is one Python container, image `pvs-triage-service`, command `python api.py`, container port `8002`, with a Docker health check. Its Kubernetes Deployment name is `pvs-agent-mcp-triage-service` in account `390981561391`, `us-west-2`. The ArgoCD application recorded for that workload is `pvs-agent`. The development hostname is the service name under `dev.mysunstrong.com`.

Checked 2026-12-02 from this machine: `pvs-triage-service.dev.mysunstrong.com` resolves to `172.26.182.235` and `172.26.180.239`. Those are private addresses, so the development ingress is internal. TCP 443 to that name timed out from this laptop, and the page did not load. Fleet Intelligence development ingress uses the same internal ingress. It does not get a public load balancer.

Development host: `fleetintelligence.dev.sunstrongmonitoring.com`. The previous development ingress host was `fleet-intelligence.dev.mysunstrong.com`.

Nothing in this repository has been applied to a cluster. The chart, Dockerfiles, and workflow are local until Karun creates the namespace, ECR repositories, ingress class, ArgoCD Application, and secrets.

Checked 2026-12-03 from this machine. `fleetintelligence.dev.sunstrongmonitoring.com` is NXDOMAIN at `8.8.8.8`. No DNS record was created. Profile `pdr-prod` (`804744593277`, `Developer-ReadOnly`) can call STS and does not contain a hosted zone named `sunstrongmonitoring.com`. `edp-dev`, `pdr-qa`, and `cognito-qa` were not usable because the SSO session was expired. There is no profile for the triage account `390981561391` or the DNS account `535002870244`. The earlier `get-hosted-zone` denial for `Z04966211FTBE6YVM1LCR` was not repeated. The only kube context is `dev-nightvision` in account `371486581282`, not pvsmgmt-dev, and kubectl could not obtain credentials. No namespace, ECR repository, ArgoCD application, or certificate was created.

Preferred names are now `fleetintelligence.dev.sunstrongmonitoring.com` for development and `fleetintelligence.sunstrongmonitoring.com` for production. `fleetintelligence.sunstrongmanagement.com` was an earlier preferred public name. It is not the development ingress. On 2026-11-30 that earlier name was NXDOMAIN. That check stays in "Domain readiness".

The SiteWorx ECS notes below are the earlier proposal. They are not the path for this deployment.

## Earlier SiteWorx proposal

Planning only. This section does not apply Terraform, change DNS, or change AWS.

Earlier target hostname: `fleetintelligence.sunstrongmanagement.com`.

## Domain readiness (checked 2026-11-30, evening US Central)

Neither hostname resolves. Public resolvers `8.8.8.8` and `1.1.1.1` returned NXDOMAIN for `fleetintelligence.sunstrongmanagement.com` and for `fleetintelligence-dev.sunstrongmanagement.com`. `Resolve-DnsName` against `8.8.8.8` returned `DNS_ERROR_RCODE_NAME_ERROR` for both. The corporate resolver `SSAZ3P-DC01.sunstrong.local` (`10.200.32.4`) timed out and did not return an answer. No CNAME and no address were published.

No Route 53 record was created. No ACM certificate was requested. There is still no Fleet Intelligence load balancer DNS name to use as a target, and this machine cannot write the zone.

Records considered that evening for the earlier `sunstrongmanagement.com` names, and only after a real Fleet Intelligence load balancer exists. They were not created. Do not point either earlier name at `commercial-om-prod-alb-761870818.us-west-2.elb.amazonaws.com`, at a laptop, or at a guessed address. Preferred names are now `fleetintelligence.dev.sunstrongmonitoring.com` and `fleetintelligence.sunstrongmonitoring.com`. Those names are not records in the `sunstrongmanagement.com` zone below.

| Name | Type | Hosted zone | Target |
| --- | --- | --- | --- |
| `fleetintelligence.sunstrongmanagement.com` | CNAME, or a Route 53 alias | `Z04966211FTBE6YVM1LCR` in account `535002870244` | The production Fleet Intelligence ALB DNS name. It was not found from this machine. |
| `fleetintelligence-dev.sunstrongmanagement.com` | CNAME, or a Route 53 alias | same zone | The non-production Fleet Intelligence ALB DNS name, and only if that load balancer exists. It was not found from this machine. |

The zone id and the zone account are still the values read earlier from the SiteWorx repo. This check could not call `list-hosted-zones` in account `535002870244`, so the live zone was not re-confirmed.

Blocker:

- The existing SSO session for `https://identitycenter.amazonaws.com/ssoins-7907a8a4d982f1c4` was refreshed with profile `pdr-prod`. Login succeeded. There is still no `edp-prod` profile and no profile for account `223040898314` or account `535002870244`.
- After that login, `sts get-caller-identity` worked for `pdr-qa` (`689955392108`), `edp-dev` (`371486581282`), `cognito-qa` (`673684579856`), and `pdr-prod` (`804744593277`). `fm-qa` returned `ForbiddenException` / `No access`. `default` returned `InvalidClientTokenId`. `qa` has no credentials.
- `route53 get-hosted-zone` for `Z04966211FTBE6YVM1LCR` returned `AccessDenied` on every working profile. `list-hosted-zones-by-name` did not return `sunstrongmanagement.com` in those accounts.
- `elbv2 describe-load-balancers` in `us-west-2`, `us-east-1`, and `us-east-2` on those four profiles returned no load balancer whose name or DNS name contains `fleet`. Account `223040898314` was not queried.
- ACM `list-certificates` in the same three regions found no certificate whose domain contains `fleetintelligence` on `pdr-qa`, `edp-dev`, and `cognito-qa`. `pdr-prod` cannot call `acm:ListCertificates`. A certificate was not requested in another account, because the plan's app account is `223040898314` / `us-west-2` and the validation CNAME would still need the zone account.

`gh` is still not installed.

## Earlier recommendation

This section is the previous ECS proposal. The current path is the EKS chart in `deploy/helm/fleet-intelligence`.

Host Fleet Intelligence the way SiteWorx is hosted: a new, isolated ECS Fargate service behind its own Application Load Balancer and its own ACM certificate, in private subnets, with Microsoft Entra ID for the people using the app and a separate Snowflake key-pair user for data.

Copy the shape of [SunStrong-Management/siteworx](https://github.com/SunStrong-Management/siteworx) `deploy/aws/` and the checklist on [Internal Web Apps on AWS: Security Reference Architecture](https://sunstrong.atlassian.net/wiki/spaces/SS1/pages/1785167898/Internal+Web+Apps+on+AWS+Security+Reference+Architecture). That page is marked **PROPOSED** and names SiteWorx, in production since October 2026, as the reference implementation. It tells new internal apps to copy SiteWorx CloudFormation and auth rather than invent a second pattern.

Give Fleet Intelligence its own stack, certificate, task role, Entra app registration, and Snowflake service user. SiteWorx keeps the resources named in its params file. The VPC, NAT gateways, and public DNS zone are the shared pieces to ask Infrastructure to reuse.

`fleetintelligence.sunstrongmanagement.com` matches the production names that are a single application label under `sunstrongmanagement.com`. That sentence describes the earlier name. Preferred names are now `fleetintelligence.sunstrongmonitoring.com` and `fleetintelligence.dev.sunstrongmonitoring.com`.

## What exists today

### This repo

Fleet Intelligence is a local Vite React app and a FastAPI process. `README.md` states that it does not deploy anywhere. There is no `Dockerfile`, no Terraform, and no `.github/workflows` in this repo. The workspace has no `.git` directory, so it has no GitHub remote and no GitHub environments.

Application sign-in and Snowflake are already separate:

- `.env.example` selects `FLEET_AUTH_MODE` of `local` (email and password on this machine) or `entra`. It says production must set `entra`. Entra settings are `ENTRA_TENANT_ID`, `ENTRA_CLIENT_ID`, `ENTRA_REDIRECT_URI`, optional `ENTRA_API_SCOPE`, and optional `ENTRA_POST_LOGOUT_REDIRECT_URI`. The README describes a browser PKCE flow: the browser obtains tokens and the API stores an httpOnly session cookie. `FLEET_AUTH_DISABLED=1` is pytest-only.
- `backend/app/main.py` allows CORS from `http://127.0.0.1:5173` and `http://localhost:5173` only. `frontend/vite.config.ts` proxies `/api` to port 8787.
- `GET /api/health` exists. `backend/tests/test_auth.py` expects that path to return 401 when Entra auth is on and the bypass is not exactly `1`.
- Snowflake defaults in `.env.example` and `backend/app/snowflake_provider.py`: account `sunstrong-sunstrongwest`, authenticator `externalbrowser` unless `SNOWFLAKE_PRIVATE_KEY_PATH` is set, in which case the authenticator becomes `SNOWFLAKE_JWT` and the process reads a PEM from that path. Optional passphrase variable: `SNOWFLAKE_PRIVATE_KEY_PASSPHRASE`. Local role and warehouse defaults are `SUNPOWER_ANALYST` and `SUNPOWER_HUMAN_USAGE`, database `SUNPOWER_DATAWAREHOUSE`. The same file says this file-path JWT switch is how Daylight runs on Fargate. That claim is in this repo only; a Daylight cluster was not found.
- `SNOWFLAKE_LIVE` defaults to false. `SNOWFLAKE_REFRESH_SECONDS` defaults to `0`. `backend/app/main.py` starts a daemon thread, and that thread skips work while the interval is 0 or live mode is off. A non-zero interval is clamped to at least 300 seconds inside `snowflake_provider.py`.
- `README.md` says the app must not be pointed at production Snowflake and must not create Snowflake objects.

Auth code, login pages, and live query modules were left unchanged. Another change is already describing the local password mode in `.env.example`.

### SiteWorx (source that was readable)

`git ls-remote` against `https://github.com/SunStrong-Management/siteworx.git` succeeded. HEAD at the time of this reading was `ec87394cc9b0b64cb71630ce2d800e4919c574da`. `gh` is not installed on this machine. Git could see this repository.

Public URL, from [SiteWorx Access](https://sunstrong.atlassian.net/wiki/spaces/BT1/pages/1672708252/SiteWorx+Access) and from `deploy/aws/params/app.params.json`:

- Canonical: `https://siteworx.sunstrongmanagement.com`
- Superseded name, 301 only: `commercial.sunstrongmanagement.com`

From `deploy/aws/README.md` and `deploy/aws/certificate.md`:

| Item | Value found in the SiteWorx repo |
| --- | --- |
| AWS account | `223040898314` (`sunstrong-edp-prod`) |
| Region | `us-west-2` |
| SSO profile named in the repo | `edp-prod` |
| Name prefix | `commercial-om-prod` |
| Stacks | `commercial-om-prod-foundation`, `commercial-om-prod-app`, optional `commercial-om-prod-weekly-analysis` and `siteworx-prod-ci-runner` |
| VPC (referenced, not created) | `vpc-939f81f6` (`prod-vpc` in the template description) |
| ALB subnets | `subnet-81ad4fe5`, `subnet-f4282f83` |
| Task subnets | `subnet-02eba3ec36cb8dd7f`, `subnet-073a9fa8aa7a336db` |
| Cluster name the template assigns | `${NamePrefix}-cluster`, so `commercial-om-prod-cluster` with the committed prefix |
| ALB DNS name recorded as the CNAME target | `commercial-om-prod-alb-761870818.us-west-2.elb.amazonaws.com` |
| ACM certificate | `arn:aws:acm:us-west-2:223040898314:certificate/d1e69976-beba-4763-8632-45339f3339c3` |
| TLS policy | `ELBSecurityPolicy-TLS13-1-2-2021-06` |
| Container port | `8000` |
| Task size in the committed params | 1024 CPU, 4096 MiB, minimum 2 tasks, maximum 4 |
| Public hosted zone for `sunstrongmanagement.com` | `Z04966211FTBE6YVM1LCR` in account `535002870244` |
| NAT egress IPs printed for a Snowflake allowlist | `54.188.234.94`, `52.34.197.132` (`NatEgressIpsForSnowflakeAllowlist` in `deploy/aws/cloudformation/app.yaml`) |

The SiteWorx README says EDP-PROD has no hosted zone for `sunstrongmanagement.com`. DNS is a manual step in the account that owns the zone. CloudFormation there is guarded so a change set that contains a Route 53 record or an ACM certificate request is rejected. The certificate is requested separately and then passed in as `CertificateArn`. The stack output `ManualDnsStep` is a CNAME from the canonical host to the ALB DNS name.

`AppEnvironment` allows `dev` and `prod` only. The committed params set `prod`. GitHub Actions (`.github/workflows/deploy.yml` and the README) use two environments: `dev` (branch `main`, no reviewer in the written steps) and `production` (required reviewers, branch `main`). A push to `main` verifies, builds an image, and updates dev databases. Production ECS release waits for the `production` environment approval. Image deploys pin a digest. The workflow runs on a self-hosted runner labeled `siteworx-vpc` inside the EDP-PROD VPC. The README says not to add static AWS keys.

`Dockerfile` is a three-stage linux/amd64 build: Node builds the SPA, a venv holds Python dependencies, and the runtime image runs as uid/gid `10001`, exposes port 8000, and starts uvicorn with `--proxy-headers`. The FastAPI process serves the built SPA and owns Entra. The ALB terminates TLS. Health check in the image is `http://127.0.0.1:8000/internal/health`. The security architecture page says WAF blocks health, `/docs`, `/redoc`, and `/openapi.json` from the internet.

Snowflake on SiteWorx, from `app.params.json` and the task definition, is key-pair JWT and is independent of the Entra session:

- Account `sunstrong-sunstrongwest`
- Service user `SERVICE_DATAMART_COMMERCIAL_OM_PROD`
- Role `DATAMART_COMMERCIAL_OM_WRITER`
- Warehouse `DATAMART_COMMERCIAL_OM_WH`
- Database `SUNPOWER_DATAWAREHOUSE`, schema `SITEWORX`
- Authenticator fixed to `snowflake_jwt`
- Dev objects use suffix `_DEV`. The template says `dev` refuses the prod database name.
- The private key is injected as `SNOWFLAKE_PRIVATE_KEY_PEM` from Secrets Manager. A passphrase secret is injected only when `InjectKeyPassphrase` is true. The task definition comment says the app rejects also setting `SNOWFLAKE_PRIVATE_KEY_PATH`.
- `ENTRA_CLIENT_SECRET` is a separate secret. Entra redirect URI is `${AppPublicUrl}/api/auth/callback`.

The Entra directory (tenant) GUID in that params file is `c5b6606b-5608-4c5c-9240-315f9ea193a9`. The template describes the tenant id and the client id as not secret. Fleet Intelligence still needs its own app registration. The SiteWorx client id stays in the SiteWorx params file.

SiteWorx Entra groups on the access page are `SiteWorx - Administrator`, `SiteWorx - Manager`, `SiteWorx - Editor`, `SiteWorx - Viewer`, and `SiteWorx - Viewer-Goodfinch`.

These identifiers were read from the Git repository and from Confluence. This investigation did not call the EDP-PROD APIs, so it did not confirm that the live cluster, load balancer, and certificate still match the committed files.

### Daylight

No Daylight or SiteWorx source tree exists under `c:\Users\myildirim\Working Area` except the SiteWorx clone used for this read. These GitHub names were not found: `SunStrong-Management/daylight`, `SunStrong-Management/Daylight`, `SunStrong-Management/data-quality-daylight`, `SunStrong-Management/fleet-daylight`, `SunStrong-Management/ssm-daylight`, and `Sunnova/daylight`. A Confluence search for a Daylight page that also mentions `github.com` returned nothing.

What was found about Daylight:

- [2026-10 Offsite: Data Quality and Daylight](https://sunstrong.atlassian.net/wiki/spaces/DP1/pages/1714618409/2026-10+Offsite+Data+Quality+and+Daylight) describes Daylight as a data-quality dashboard: Snowflake records missing from Salesforce, built as a custom interface on the Snowflake connector API. Jira [IN-75](https://sunstrong.atlassian.net/browse/IN-75) is the related completeness dashboard and does not name a host, cluster, or repository.
- This repo's `backend/app/snowflake_provider.py` and `.env.example` say laptop Daylight uses Snowflake `externalbrowser` (Microsoft SSO) and that a private-key path is the Fargate pattern. No Daylight hostname, ECS cluster, account, or certificate was found to verify that Fargate sentence.

Daylight is the local Snowflake sign-in example. SiteWorx is the hosting example.

### Other hostnames on this domain

These showed up while searching. They are context for naming, and they are not the Fleet Intelligence target.

| Name | Where it was found | What it is |
| --- | --- | --- |
| `siteworx.sunstrongmanagement.com` | SiteWorx repo and Confluence | Production app label, no environment suffix |
| `commercial.sunstrongmanagement.com` | SiteWorx repo | Old name, redirect only |
| `connect.sunstrongmanagement.com` and `connect-dev.sunstrongmanagement.com` | Jira COA-642 | SunStrong Portal production and QA |
| `spear.sunstrongmanagement.com` | `Enphase/FM-288-QA/pdr_fm288_http_paths.py` | SPEAR |
| `systems.tech.sunstrongmanagement.com` | [SunStrong Software Architecture](https://sunstrong.atlassian.net/wiki/spaces/SS1/pages/1109196802/SunStrong+Software+Architecture) | Architecture site, GitHub Pages |
| `pdr-dev.sunstrongmanagement.com` | `gs-apps` docs | Database host, not a web app |
| `pdr-green.sunstrongmanagement.com` | `Enphase/FM-1367-QA/pdr_fm1367_prod_probe.py` | PDR host |
| `claude-customer-mcp.sunstrongmanagement.com` | Confluence page "6. Deployment, Operations, and Known Limits" | An internal HTTPS service with ACM on an ALB |

`gs-apps` (Git remote `https://github.com/Sunnova/gs-apps.git`) deploys with SAM/Lambda and `AppEnvironment` values `DEV`, `TEST`, and `PROD`. That is a different runtime from SiteWorx. QA there is deployed as `TEST`. It is not the pattern to copy for this web app.

Data Platform docs use the word UAT for dbt and Airflow (merge to main deploys UAT; production is manual). No `*-uat.sunstrongmanagement.com` name was found.

### AWS credentials on this machine

`~\.aws\config` has profiles `default`, `qa`, `pdr-qa`, `fm-qa`, `edp-dev`, `cognito-qa`, and `pdr-prod`. There is no `edp-prod` profile. Account ids in that file:

| Profile | Account | Role in the config | Region |
| --- | --- | --- | --- |
| `pdr-qa` | `689955392108` | `Developer-No-EC2` | `us-east-1` |
| `fm-qa` and `edp-dev` | `371486581282` | `Developer-No-EC2` and `SunStrong-PowerUser` | `us-east-2` |
| `cognito-qa` | `673684579856` | `SunStrong-PowerUser` | `us-east-2` |
| `pdr-prod` | `804744593277` | `Developer-ReadOnly` | `us-east-1` |

On 2026-11-30 the shared SSO session was expired (`expiresAt` `2026-12-01T00:35:45Z`). `aws sso login --profile pdr-prod` was run against the existing profile and succeeded. See "Domain readiness" above for which profiles could then call STS, and for the Route 53, load balancer, and ACM results. None of these profiles is the zone account `535002870244` or the SiteWorx account `223040898314`. `fm-qa` returned `No access` on `GetRoleCredentials` after the login.

[SUNSTRONG Snowflake Accounts](https://sunstrong.atlassian.net/wiki/spaces/DP1/pages/1827897353/SUNSTRONG+Snowflake+Accounts) (as of 2026-11-24) names `SUNSTRONGWEST`, locator `RYB99197`, region `AWS_US_WEST_2`, as the primary platform and lists Fleet and SiteWorx among its workloads. That matches the account name `sunstrong-sunstrongwest` already in `.env.example`.

## Target hostname

Preferred names are now `fleetintelligence.sunstrongmonitoring.com` for production and `fleetintelligence.dev.sunstrongmonitoring.com` for development.

`fleetintelligence.sunstrongmanagement.com` was an earlier preferred public name. On 2026-11-30 it was NXDOMAIN, and so was `fleetintelligence-dev.sunstrongmanagement.com`. That check stays in "Domain readiness". Those earlier names are not the hosts to provision.

The development host is the chart ingress on the existing internal ingress. It does not get a public load balancer. The chart is still deployed through `SunStrong-Management/platform-helm` `base.tag`, in the same namespace, with the same ArgoCD application. This repo has no values-prod file and no second cluster. Production redirect URLs are documentation only.

DNS for the preferred names is not created from this machine. Do not point either name at `commercial-om-prod-alb-761870818.us-west-2.elb.amazonaws.com`. The zone id `Z04966211FTBE6YVM1LCR` is the `sunstrongmanagement.com` zone from the SiteWorx notes. It is not a zone id for `sunstrongmonitoring.com`.

## Environment plan

| Environment | Where it runs | Hostname | Auth | Snowflake | Refresh |
| --- | --- | --- | --- | --- | --- |
| Development | This machine, as today | `http://127.0.0.1:5173` | `FLEET_AUTH_MODE=local` while that mode is being finished. Entra against localhost is optional. | `SNOWFLAKE_LIVE=false` unless someone is explicitly probing. Laptop probe uses `externalbrowser`, not a private key. | `SNOWFLAKE_REFRESH_SECONDS=0` |
| Hosted non-production | Existing pvsmgmt-dev path. Internal ingress, no public load balancer. Chart tag from `platform-helm` `base.tag`. Namespace and ArgoCD application unchanged. | `fleetintelligence.dev.sunstrongmonitoring.com` | Entra, same tenant `c5b6606b-5608-4c5c-9240-315f9ea193a9`, its own app registration and redirect URI. Local passwords stay off. | Read-only service user and key-pair. A dev warehouse or a dev role, following SiteWorx's rule that dev does not use the production writer. Database remains the one Data Platform assigns. | Off (`0`) until a hosting decision says otherwise |
| Production | Preferred name only. This repo has no values-prod file and no second cluster. | `fleetintelligence.sunstrongmonitoring.com` | Entra only. `FLEET_AUTH_MODE=entra`. `FLEET_AUTH_DISABLED` unset. | A dedicated read-only service user. The SiteWorx writer `DATAMART_COMMERCIAL_OM_WRITER` and the human role `SUNPOWER_ANALYST` stay unused by this task. | Off (`0`) until operations accepts a schedule |

No UAT hostname was found in SiteWorx or in DNS examples. If the business requires the label UAT in the name, Infrastructure would be choosing a new label. The preferred non-production host is `fleetintelligence.dev.sunstrongmonitoring.com`. The earlier name `fleetintelligence-dev.sunstrongmanagement.com` is not the preferred host.

GitHub, once this project has a repository, should follow SiteWorx: environment `dev` and environment `production`, with required reviewers on `production` and both limited to the release branch. Do not create those environments as part of this plan.

## Snowflake and Entra stay separate

Signing in with Entra does not grant Snowflake, and a Snowflake key does not sign a person into the app. SiteWorx implements that split with two Secrets Manager entries: `ENTRA_CLIENT_SECRET` and `SNOWFLAKE_PRIVATE_KEY_PEM`.

For Fleet Intelligence on Fargate:

- People use Entra. The container does not use `externalbrowser` and does not use `FLEET_AUTH_MODE=local`.
- The task uses `SNOWFLAKE_JWT`. The key is a Secrets Manager secret that the task role can read, mounted or written to the path in `SNOWFLAKE_PRIVATE_KEY_PATH` at start. The current code reads a file path. SiteWorx injects `SNOWFLAKE_PRIVATE_KEY_PEM` and refuses the path variable. Fleet Intelligence should keep one of those two mechanisms, not both, and the key must not be baked into the image.
- The service user is new and read-only. SiteWorx's user `SERVICE_DATAMART_COMMERCIAL_OM_PROD` is a writer for the SiteWorx datamart. Fleet Intelligence's README forbids creating Snowflake objects and forbids pointing the app at production Snowflake until that decision is explicit. A hosted production task is that decision, and it still wants a reader, not the SiteWorx writer.
- If the task runs in the SiteWorx private subnets, egress is the NAT pair `54.188.234.94` and `52.34.197.132`. Data Platform allowlists those addresses for the new service user. A different VPC needs its own NAT addresses allowlisted.
- Account to request: `sunstrong-sunstrongwest` (`SUNSTRONGWEST` / `RYB99197`), which the inventory already associates with Fleet and SiteWorx.

## Automatic refresh stays off

Leave `SNOWFLAKE_REFRESH_SECONDS=0` in every environment until Infrastructure and Data Platform have agreed where the app runs and which warehouse it may use. The process already treats 0 as off. A hosted task definition should set the variable to `0` explicitly so a future image does not inherit a non-zero default. Manual probe and manual refresh can remain behind the signed-in settings API.

## Work that can stay in this repo

Do these only after the auth and portfolio edits settle, and keep them unapplied until a reviewer wants them. This plan does not add the files.

1. A Dockerfile modeled on SiteWorx: build the Vite app, install `backend/requirements.txt` into a venv, run as a non-root user, copy the built `frontend/dist` into the image, and start uvicorn on one port behind the load balancer. Build for `linux/amd64`. Delete any `*.pem`, `*.p8`, and `*.key` in the image build, as the SiteWorx Dockerfile does.
2. Serve the built SPA from FastAPI in hosted mode, and allow the production and dev origins in CORS. Today CORS is localhost only.
3. An unauthenticated health path for the target group, with WAF blocking that path from the internet. Today `/api/health` returns 401 when Entra is on, so an ALB health check would fail closed.
4. Wire `SNOWFLAKE_PRIVATE_KEY_PATH` to a file populated from Secrets Manager at start, and keep `SNOWFLAKE_REFRESH_SECONDS=0` and `SNOWFLAKE_LIVE` under an explicit flag. Mock stays the default until the service user exists.
5. A GitHub Actions workflow proposal, not an active workflow, that builds an image, pushes a digest to ECR, and stops before any CloudFormation execute. Production deploy waits on a `production` environment approval. Add the workflow file only when the GitHub repository and the OIDC or runner role exist. A workflow on `push` in a live repo would be able to run.
6. Document the Entra redirect and logout URLs to register: `https://fleetintelligence.sunstrongmonitoring.com` and `https://fleetintelligence.sunstrongmonitoring.com/login` for production, `https://fleetintelligence.dev.sunstrongmonitoring.com` and `https://fleetintelligence.dev.sunstrongmonitoring.com/login` for development, plus the localhost URI that already exists. Production redirect URIs are documentation only. There is no values-prod file. The exact callback path depends on the auth design. SiteWorx uses `/api/auth/callback` on the server. This app's README currently registers the SPA origin. The chart registers the development origin and `.../login` for logout.

Auth alignment with the security standard is a product decision for the auth work, not a change to make in the hosting plan. The standard says a confidential client, server-side sessions, Entra app roles, and no application passwords. This repo currently documents a SPA PKCE flow plus a local password mode. Hosted environments use Entra. Local passwords stay on the developer machine.

## Work for IT, Infrastructure, and Data Platform

Ask them to do this. Do not do it from this workspace.

1. Confirm the account and VPC. The request is EDP-PROD `223040898314`, region `us-west-2`, existing VPC `vpc-939f81f6`, existing NAT gateways, new security groups, a new ALB, a new WAF web ACL, and a new ECS cluster and service. The SiteWorx README's rule is that existing load balancers, WAF ACLs, and clusters are referenced and not modified. A new prefix such as `fleet-intelligence-prod` fits the `${NamePrefix}-cluster` pattern. Infrastructure may choose another account; the same checklist still applies.
2. Request a new ACM certificate in that account for `fleetintelligence.sunstrongmonitoring.com` and, for the non-production stack, `fleetintelligence.dev.sunstrongmonitoring.com`. Leave the SiteWorx certificate `arn:aws:acm:us-west-2:223040898314:certificate/d1e69976-beba-4763-8632-45339f3339c3` on the SiteWorx listener.
3. In account `535002870244`, zone `Z04966211FTBE6YVM1LCR`, add the ACM validation CNAMEs and the application CNAMEs to the new ALBs. SiteWorx records this as a manual step because the app account does not own the zone.
4. Create the task execution role and the task role. The task role can read only this app's secrets. Secrets: Entra client secret (if the hosted auth design needs one) and the Snowflake private key. One customer-managed KMS key, private ECR with scan on push, logs, and alarms, as the security page lists.
5. Entra app registration in tenant `c5b6606b-5608-4c5c-9240-315f9ea193a9`, with the production, dev, and localhost redirect URIs, and groups or app roles for who may open the app. This is a different registration from SiteWorx.
6. Data Platform: a Snowflake service user on `SUNSTRONGWEST` with a key pair, a read-only role and a warehouse sized for this dashboard, and a network policy that allows the NAT IPs above if the task uses that VPC. Store the private key in Secrets Manager. Do not put it in git, in `.env`, or in the image.
7. Cybersecurity and Infrastructure review against the launch checklist on the security architecture page before the production hostname is served. That page asks for that review. Its status is still PROPOSED.
8. GitHub: a repository under the SunStrong-Management org, then `dev` and `production` environments with reviewers on `production`. This plan does not create them.

Someone with the `edp-prod` SSO profile has to perform the AWS steps. The profiles configured on this machine do not include that account.

## Access gaps

- `gh` is not installed, so GitHub org search was limited to `git ls-remote` of named repositories.
- Daylight source, hostname, AWS account, cluster, and certificate were not found. The Fargate sentence in `snowflake_provider.py` is unverified.
- Live Route 53 in account `535002870244` is still unread. The 2026-11-30 SSO login refreshed the existing profiles only. Those profiles are not the zone account and are not account `223040898314`, and `get-hosted-zone` for `Z04966211FTBE6YVM1LCR` was `AccessDenied`. No Fleet Intelligence load balancer was visible in the accounts this machine can query. See "Domain readiness".
- The zone id `Z04966211FTBE6YVM1LCR` and account `535002870244` come from `deploy/aws/certificate.md` in the SiteWorx repo, not from a live `list-hosted-zones` call in that account.
- The software-architecture repo (`SunStrong-Management/software-architecture`) was not cloned. Its Confluence page did not add a Daylight or Fleet Intelligence host.

## What this plan refuses to do

No Terraform apply, no ECS service, no GitHub environment, no push, and no commit. Snowflake objects are not created from this repo. Automatic refresh stays at 0. On 2026-11-30 a Route 53 record and an ACM request for `fleetintelligence.sunstrongmanagement.com` were allowed for this hostname only. Neither was done: the zone account and the EDP-PROD account are not in the local AWS profiles, and no Fleet Intelligence load balancer DNS name was found to use as a target. That earlier name was NXDOMAIN. The record considered that day stays in "Domain readiness". Preferred names are now `fleetintelligence.dev.sunstrongmonitoring.com` and `fleetintelligence.sunstrongmonitoring.com`.
