# Campus Table — Canteen Microservices

A JavaScript microservices demo for ordering campus canteen food. Students can browse and order; canteen administrators can manage menu availability, stock, and order status. Every service is an independent Express application with its own MongoDB database.

> **Local lab setup:** MongoDB authentication is intentionally disabled in the default Compose/Minikube manifests to keep the lab setup beginner-friendly. Services still use distinct database names and per-service Mongo URLs. Do not expose this development configuration to an untrusted network.

## What this project demonstrates

- Five independent Node.js/Express microservices and a separate API Gateway.
- Separate logical databases: `auth_db`, `menu_db`, `inventory_db`, `order_db`, and `notification_db`.
- JWT authentication and role-based gateway authorization.
- Synchronous Order → Menu and Order → Inventory HTTP calls with timeouts; inventory reservations use atomic Mongo updates and cannot make stock negative.
- Asynchronous Order → RabbitMQ → Notification processing. An order-service Mongo outbox retries publishes; durable persistent RabbitMQ messages are acknowledged after persistence, with a retry queue for processing failures.
- React/Vite student and admin UI; Docker Compose; Kubernetes manifests for Minikube.

## Architecture

```mermaid
flowchart LR
  Browser[React + Vite UI] -->|HTTP / JWT| Gateway[API Gateway]
  Gateway --> Auth[Authentication Service]
  Gateway --> Menu[Menu Service]
  Gateway --> Inventory[Inventory Service]
  Gateway --> Order[Order Service]
  Gateway --> Notification[Notification Service]
  Order -->|HTTP: read current menu price| Menu
  Order -->|HTTP: reserve / restore stock| Inventory
  Order -->|durable event outbox| Rabbit[(RabbitMQ)]
  Rabbit -->|OrderPlaced / OrderStatusUpdated| Notification
  Auth --> AuthDB[(auth_db)]
  Menu --> MenuDB[(menu_db)]
  Inventory --> InventoryDB[(inventory_db)]
  Order --> OrderDB[(order_db + outbox)]
  Notification --> NotificationDB[(notification_db)]
  AuthDB -. separate logical DBs .-> Mongo[(MongoDB)]
  MenuDB -. separate logical DBs .-> Mongo
  InventoryDB -. separate logical DBs .-> Mongo
  OrderDB -. separate logical DBs .-> Mongo
  NotificationDB -. separate logical DBs .-> Mongo
```

### Service responsibilities

| Component | Port | Responsibility |
|---|---:|---|
| API Gateway | 3000 | Single browser entry point, JWT validation, admin role checks, service forwarding, timeout/unavailable responses |
| Authentication | 3001 | Student registration, optional administrator bootstrap, bcrypt password hashes, JWT and profile |
| Menu | 3002 | Public menu reads and administrator menu CRUD |
| Inventory | 3003 | Stock updates and atomic internal reserve/restore operations |
| Order | 3004 | Server-priced orders, history, status and cancellation; synchronous menu/inventory calls and durable event outbox |
| Notification | 3005 | RabbitMQ consumer and per-user notification history |
| Frontend | 8080 (Compose) | Responsive React single-page application |

Services do not share database collections or connect to another service's database. Browser requests go only to the API Gateway; in Compose, only the Gateway and frontend are exposed on host ports (RabbitMQ management is also exposed for lab inspection).

## Technology

- Frontend: React 18, Vite, JavaScript, Tailwind CSS, Axios, React Router.
- Backend: Node.js 22, Express, Mongoose, JWT, bcrypt.
- Messaging/data: RabbitMQ durable queues and persistent messages; MongoDB 7.
- Runtime/deployment: Docker, Compose, Kubernetes, Minikube, kubectl.

## Start with Docker Compose

Prerequisites: Docker Desktop (or Docker Engine) with Compose v2.

1. Copy `.env.example` to `.env`. Replace all `CHANGE_ME` values with unique values. Keep the RabbitMQ password alphanumeric so it can be used in the AMQP URL. The administrator credentials in `.env` are used to bootstrap an administrator on auth-service startup.

   ```powershell
   Copy-Item .env.example .env
   notepad .env
   ```

2. Build and start the application:

   ```powershell
   docker compose up --build -d
   docker compose ps
   ```

3. Open `http://localhost:8080`. Register a student account or sign in with `ADMIN_EMAIL` / `ADMIN_PASSWORD` from `.env`. RabbitMQ management UI is at `http://localhost:15672` using the configured RabbitMQ user and password.

Menu and inventory seed data are inserted idempotently when their Compose containers start. Each service receives a distinct `MONGO_URL` ending in its own database name. MongoDB and RabbitMQ data persist in named volumes.

Useful commands:

```powershell
docker compose logs -f gateway order notification
docker compose stop notification
docker compose start notification
docker compose down
```

`docker compose down` preserves named database volumes. To remove lab data too, run `docker compose down -v`.

### Run the frontend/backend outside Docker

Start MongoDB and RabbitMQ, then open a separate terminal per process. Install workspace packages once with `npm install` from the project root. Set each service's environment (`MONGO_URL`, and for the relevant services JWT/internal/RabbitMQ settings) before `npm run start --workspace <workspace>`. For example:

```powershell
$env:MONGO_URL = 'mongodb://localhost:27017/order_db'
$env:RABBITMQ_URL = 'amqp://guest:guest@localhost:5672'
$env:RABBITMQ_QUEUE = 'order.events'
npm run start --workspace services/order
```

Set the same `RABBITMQ_URL`, `RABBITMQ_QUEUE`, and retry settings when starting `services/notification`. Set the correct service-specific `MONGO_URL` and ports for each process. Seed the menu and inventory independently with `npm run seed --workspace services/menu` and `npm run seed --workspace services/inventory`. The frontend runs with `npm run dev --workspace frontend`; Vite proxies `/api` to `http://localhost:3000`.

#### Install RabbitMQ locally without Docker

On Windows, WSL2 with Ubuntu is a straightforward no-Docker option. In an Ubuntu WSL terminal:

```bash
sudo apt-get update
sudo apt-get install -y rabbitmq-server
sudo service rabbitmq-server start
sudo rabbitmqctl status
```

Ubuntu's standard package repository can lag behind supported RabbitMQ releases. For a current supported RabbitMQ/Erlang combination, follow RabbitMQ's [official Debian/Ubuntu installation instructions](https://www.rabbitmq.com/docs/install-debian). RabbitMQ requires Erlang/OTP; the official instructions configure both packages.

The `guest` account is restricted to local development use. If a non-loopback client needs credentials, create a dedicated account from WSL:

```bash
sudo rabbitmqctl add_user campus 'CHOOSE_A_LOCAL_PASSWORD'
sudo rabbitmqctl set_permissions -p / campus ".*" ".*" ".*"
```

From PowerShell, point both services at the WSL localhost-forwarded AMQP port; URL-encode special characters in credentials:

```powershell
$env:RABBITMQ_URL = 'amqp://guest:guest@localhost:5672'
# Or use the dedicated username/password you created above.
```

## Kubernetes / Minikube

The manifests are in `k8s/`. The five microservices, API Gateway, frontend, MongoDB, and RabbitMQ each run as a Kubernetes Deployment behind a Service; the frontend is exposed through NodePort `30080`. MongoDB and RabbitMQ each have a persistent-volume claim. Application workloads have resource requests/limits and readiness/liveness probes. Set credentials in a Kubernetes Secret, not in the checked-in example.

The MongoDB and RabbitMQ Pods deployed in Kubernetes are separate from services installed directly in WSL. They use Minikube PVCs and do not mount or modify WSL's MongoDB, RabbitMQ, or `/var/lib/docker` data.

On this machine, Docker Engine is already installed and running in Ubuntu 22.04 WSL (systemd service `docker`), and its `/var/lib/docker` contains data. Do not reinstall it, remove `/var/lib/docker`, or run `docker system prune` as part of this deployment. The Windows Docker CLI also currently reaches the `desktop-linux` engine even if the Docker Desktop UI is unavailable. Minikube launched from PowerShell needs a Docker engine reachable through that CLI. Verify the engine first:

   ```powershell
   docker info --format 'Engine={{.Name}} OS={{.OperatingSystem}} CPUs={{.NCPU}} MemoryBytes={{.MemTotal}}'
   ```

1. Build all seven images using the Windows Docker CLI, start the separate `campus-canteen` Minikube profile with resources that fit the available engine (4 CPUs, 3072 MiB), and load the images into Minikube's containerd runtime. This leaves the older `minikube` profile and its data untouched. Do not use `minikube docker-env` with this profile.

   ```powershell
   docker build -t campus-auth:latest .\services\auth
   docker build -t campus-menu:latest .\services\menu
   docker build -t campus-inventory:latest .\services\inventory
   docker build -t campus-order:latest .\services\order
   docker build -t campus-notification:latest .\services\notification
   docker build -t campus-gateway:latest .\gateway
   docker build -t campus-frontend:latest .\frontend

   minikube start --profile=campus-canteen --driver=docker --cpus=4 --memory=3072
   minikube status --profile=campus-canteen
   # For an existing profile, Minikube does not change its CPU limit; update the node container without deleting the profile:
   docker update --cpus=4 --memory=3221225472 campus-canteen

   $images = @(
     'campus-auth:latest', 'campus-menu:latest', 'campus-inventory:latest',
     'campus-order:latest', 'campus-notification:latest', 'campus-gateway:latest',
     'campus-frontend:latest'
   )
   foreach ($image in $images) {
     minikube image load $image --profile=campus-canteen
     if ($LASTEXITCODE -ne 0) { throw "Failed to load $image into Minikube" }
   }
   ```

2. Copy `k8s/secrets.yaml.example` to `k8s/secrets.yaml`, replace every `REPLACE_...` value with strong, unique credentials, and choose the initial `ADMIN_EMAIL` and `ADMIN_PASSWORD`. Keep the RabbitMQ password alphanumeric because it is embedded in the AMQP URL. Do not commit the resulting file; `.gitignore` excludes it.

   ```powershell
   Copy-Item .\k8s\secrets.yaml.example .\k8s\secrets.yaml
   notepad .\k8s\secrets.yaml
   kubectl apply -f .\k8s\secrets.yaml
   kubectl apply -f .\k8s\configmap.yaml
   kubectl apply -f .\k8s\all.yaml
   $deployments = @('mongodb', 'rabbitmq', 'auth', 'menu', 'inventory', 'order', 'notification', 'gateway', 'frontend')
   foreach ($deployment in $deployments) {
     kubectl rollout status "deployment/$deployment" --timeout=10m
     if ($LASTEXITCODE -ne 0) { throw "Deployment $deployment did not complete" }
   }
   kubectl get deployments,pods,services,pvc
   ```

3. Check that Deployments are ready and PVCs are `Bound`, then test the frontend through Minikube:

   ```powershell
   $frontendUrl = minikube service frontend --url --profile=campus-canteen
   $frontendUrl
   (Invoke-WebRequest -Uri $frontendUrl).StatusCode
   (Invoke-RestMethod -Uri "$frontendUrl/api/menu").Count
   ```

The frontend test should return HTTP `200`, and `/api/menu` should return the seeded menu. Keep the terminal running if `minikube service --url` starts a local tunnel. Menu and inventory services seed idempotently after MongoDB connects, and remain unready until initialization finishes. Internal DNS names (`auth`, `menu`, `inventory`, `order`, `notification`, `mongodb`, `rabbitmq`, and `gateway`) resolve through Kubernetes Services. Apply the Secret and ConfigMap before `all.yaml`; Pods reference them at startup. If any Pod is not `Running`/`Ready` or either PVC is not `Bound`, inspect `kubectl describe pod <pod>` and `kubectl logs <pod>` before treating the deployment as successful.

## API reference

Base URL: `http://localhost:3000/api` in Compose. JSON request/response bodies are used. Protected endpoints require `Authorization: Bearer <JWT>`.

| Method and path | Access | Purpose |
|---|---|---|
| `POST /auth/register` | Public | `{ "name", "email", "password" }`; creates a STUDENT |
| `POST /auth/login` | Public | `{ "email", "password" }`; returns `{ token, user }` |
| `GET /auth/me` | Signed in | Retrieve the current profile |
| `GET /menu`, `GET /menu/:id` | Public | Browse food and details |
| `POST /menu`, `PATCH /menu/:id`, `DELETE /menu/:id` | ADMIN | Manage food and availability |
| `GET /inventory`, `PUT /inventory/:itemId` | ADMIN | View stock; set `{ "quantity": 12 }` |
| `POST /orders` | Signed in | `{ "items": [{ "itemId", "quantity" }] }`; prices are read from Menu Service |
| `GET /orders`, `GET /orders/:id` | Signed in | Own history/details; administrator sees all orders |
| `POST /orders/:id/cancel` | Owner, PLACED only | Cancel an eligible order and restore reserved stock |
| `PATCH /orders/:id/status` | ADMIN | Set `PREPARING`, `READY`, `COMPLETED`, or `CANCELLED` |
| `GET /notifications` | Signed in | Retrieve current user's notification history |
| `PATCH /notifications/:id/read` | Owner | Mark a notification read |

Service health endpoints are `GET /health` on each service. The internal stock reservation and restoration endpoints are not routed through the Gateway and require the shared `INTERNAL_SERVICE_TOKEN`.

### Communication and resilience notes

Order creation first retrieves current menu records and prices, then calls Inventory Service with a bounded HTTP timeout. Inventory uses a conditional atomic decrement (`quantity >= requested`); a failure returns a conflict rather than confirming the order. The order service restores reservations if order persistence fails.

An order/status change creates an outbox record in the order database. A background publisher sends durable persistent events to `order.events` using publisher confirms; it marks an outbox event sent only after RabbitMQ confirms it. Publishing failures stay pending in the outbox and are retried with backoff. Notification Service uses manual acknowledgements and acknowledges only after its idempotent database write. Processing failures go to a durable retry queue with a delay; after the configured retry count they are parked in the durable `order.events.dead-letter` queue. The retry and dead-letter routes share the durable `order.events.dead` exchange. Repeated deliveries use the unique `eventId` index and `$setOnInsert`, so a redelivery cannot create a duplicate notification.

Queue settings are configured with `RABBITMQ_URL`, `RABBITMQ_QUEUE`, `RABBITMQ_RECONNECT_INTERVAL_MS`, `RABBITMQ_RETRY_DELAY_MS`, `RABBITMQ_MAX_RETRIES`, and `RABBITMQ_CONFIRM_TIMEOUT_MS`. The Compose broker has a persistent volume and broker healthcheck. Its liveness is intentionally separate from Order Service health: a broker or Notification Service outage does not block saving an order and its outbox event. Order and Notification expose `GET /health/rabbitmq`; the gateway combines their status at `GET /api/health/rabbitmq`.

## Tests

With the Compose stack running and seeded, execute from the project root:

```powershell
npm test
```

The integration test registers/logs in a student, checks authorization, places a stock-backed order, waits for an `OrderPlaced` notification, republishes a duplicate event to verify idempotency, and sends a malformed message to verify retry and dead-letter handling. A notification-service outage/recovery walkthrough is in [LAB_DEMO.md](./LAB_DEMO.md). Run it with the API stack, broker, and seeded data active; with Docker Compose, ensure the shell running `npm test` has the same `RABBITMQ_USER` and `RABBITMQ_PASSWORD` values as `.env`.

## Security and production scope

Passwords are hashed with bcrypt; JWTs expire; the Gateway checks role claims before administrator operations; service calls and inventory operations have timeouts and validation. Secrets are environment-driven and excluded from Docker build context/version control. The supplied local MongoDB manifests run without authentication for ease of lab demonstration and are not production hardened. For real deployments, enable Mongo authentication/TLS, use per-service least-privilege database users, rotate credentials, add rate limiting/audit controls, and use managed persistent messaging and databases.

## Screenshots

Add your own captures from the running app here before submitting the lab report:

- Student menu and cart.
- Order tracking and notifications.
- Administrator menu/inventory dashboard.
- Kubernetes Pods/Services and RabbitMQ queue.
