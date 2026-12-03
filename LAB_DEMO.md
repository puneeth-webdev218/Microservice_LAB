# Campus Table — Lab Demonstration

This runbook demonstrates the five evaluation areas: independent services, synchronous REST, RabbitMQ events, resilience, and Docker/Kubernetes deployment.

## A. Start the Docker Compose application

From the project root, copy `.env.example` to `.env`, replace every `CHANGE_ME` value, and set a known admin email/password:

```powershell
Copy-Item .env.example .env
notepad .env
docker compose up --build -d
docker compose ps
```

Wait until MongoDB, RabbitMQ, and the APIs are healthy. Open `http://localhost:8080`, register a student, and sign in as the configured administrator in another browser session when needed.

## B. Show separate services and databases

```powershell
docker compose ps
docker compose exec mongodb mongosh --quiet --eval "db.adminCommand('listDatabases').databases.map(d => d.name)"
```

Show independent logs and containers:

```powershell
docker compose logs --tail 30 auth menu inventory order notification gateway
```

The service URLs and ports are independently configured; each service connects only to its own logical database (`*_db`).

## C. Show synchronous Order → Inventory REST

In the UI, add a menu item to the bag and place an order. Point out that the Order Service loads the authoritative menu price and then sends `POST /internal/reserve` to Inventory Service before persisting the order.

For a direct request demonstration, set a student JWT after logging in:

```powershell
$login = Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/auth/login -ContentType 'application/json' -Body '{"email":"STUDENT_EMAIL","password":"STUDENT_PASSWORD"}'
$headers = @{ Authorization = "Bearer $($login.token)" }
$menu = Invoke-RestMethod -Uri http://localhost:3000/api/menu
$itemId = $menu[0]._id
$orderBody = @{ items = @(@{ itemId = $itemId; quantity = 1 }) } | ConvertTo-Json -Depth 4
Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/orders -Headers $headers -ContentType 'application/json' -Body $orderBody
```

Try a quantity larger than that item's seeded stock (but no more than 50):

```powershell
$tooMany = @{ items = @(@{ itemId = $itemId; quantity = 50 }) } | ConvertTo-Json -Depth 4
try { Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/orders -Headers $headers -ContentType 'application/json' -Body $tooMany } catch { $_.Exception.Response.StatusCode }
```

The result is HTTP `409`; the order is not confirmed and stock cannot become negative. An unauthenticated `GET /api/orders` returns `401`.

## D. Show RabbitMQ events and notification consumption

After an order, view the `order.events` queue in RabbitMQ management (`http://localhost:15672`) and then the student Notifications page. An `OrderPlaced` event is persisted asynchronously. In the admin Orders view, update a status and show the corresponding `OrderStatusUpdated` notification.

Check broker connectivity from the API Gateway and inspect the durable queue:

```powershell
Invoke-RestMethod -Uri http://localhost:3000/api/health/rabbitmq
wsl.exe -d Ubuntu-22.04 -u root -- rabbitmqctl list_queues name messages_ready messages_unacknowledged
```

The health summary reports publisher/consumer connection state and event counters without exposing credentials. The Order and Notification services also expose `/health/rabbitmq` directly.

The integration test republishes the same event twice and confirms it still creates one notification, then sends a malformed event and confirms it reaches the durable dead-letter queue after bounded retries:

```powershell
npm test
wsl.exe -d Ubuntu-22.04 -u root -- rabbitmqctl list_queues name messages_ready messages_unacknowledged
```

For a manual poison-message demonstration, publish an invalid event (without `userId`):

```powershell
node -e 'const a=require("amqplib");(async()=>{const c=await a.connect(process.env.RABBITMQ_TEST_URL||"amqp://guest:guest@localhost:5672");const ch=await c.createConfirmChannel();ch.sendToQueue("order.events",Buffer.from(JSON.stringify({eventId:"dead-letter-demo",type:"OrderPlaced",orderId:"demo"})),{persistent:true},async e=>{if(e)throw e;await ch.close();await c.close()})})().catch(e=>{console.error(e);process.exit(1)})'
```

After approximately 15 seconds with the default 5-second retry delay and 3 retries, `order.events.dead-letter` should contain it.

## E. Demonstrate notification-service outage and recovery

Use the same logged-in student's `$headers` and `$itemId` from section C. Stop only the notification container:

```powershell
docker compose stop notification
```

Submit a valid order while Notification Service is stopped:

```powershell
$resilientBody = @{ items = @(@{ itemId = $itemId; quantity = 1 }) } | ConvertTo-Json -Depth 4
$placed = Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/orders -Headers $headers -ContentType 'application/json' -Body $resilientBody
$placed.status
Invoke-RestMethod -Uri http://localhost:3000/api/menu | Select-Object -First 1 name
```

The order succeeds and menu remains available. The notification API may return `503` while its service is down; order creation is independent and the order event remains pending in RabbitMQ. Restart the consumer:

```powershell
docker compose start notification
Start-Sleep -Seconds 8
Invoke-RestMethod -Uri http://localhost:3000/api/notifications -Headers $headers
```

Verify the new order notification appears. The publisher's durable outbox and RabbitMQ's durable queue/messages allow asynchronous recovery; the order request does not wait for notification processing.

With locally-run services instead of Compose, stop the terminal running Notification Service with `Ctrl+C`, leave Order Service and RabbitMQ running, place an order, and confirm `messages_ready` increases for `order.events`. Restart the service with its existing environment:

```powershell
$env:PORT = '3005'
$env:MONGO_URL = 'mongodb://localhost:27017/notification_db'
$env:RABBITMQ_URL = 'amqp://guest:guest@localhost:5672'
$env:RABBITMQ_QUEUE = 'order.events'
npm run start --workspace services/notification
```

Wait for `GET http://localhost:3005/health/rabbitmq` to report `connected: true`, then retrieve notifications through the Gateway. The queued message should be acknowledged only after it has been stored.

## F. Show admin authorization and menu/inventory operations

Sign in using the configured admin account, open the Admin page, add/edit availability, adjust stock, and update an order status. Also verify the role boundary:

```powershell
Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/menu -Headers $headers -ContentType 'application/json' -Body '{"name":"Not allowed","price":10}'
```

For a student token, the protected administrator endpoint responds `403`.

## G. Deploy to Minikube

Follow the image-build and secret setup in the Kubernetes section of [README.md](./README.md). WSL's installed MongoDB, RabbitMQ, Docker Engine, and `/var/lib/docker` are not mounted into this cluster; the two Kubernetes database/broker Pods use their own PVCs. The Windows Docker CLI currently reaches the `desktop-linux` Engine; verify it responds before starting Minikube:

```powershell
docker info --format 'Engine={{.Name}} OS={{.OperatingSystem}} CPUs={{.NCPU}} MemoryBytes={{.MemTotal}}'

docker build -t campus-auth:latest .\services\auth
docker build -t campus-menu:latest .\services\menu
docker build -t campus-inventory:latest .\services\inventory
docker build -t campus-order:latest .\services\order
docker build -t campus-notification:latest .\services\notification
docker build -t campus-gateway:latest .\gateway
docker build -t campus-frontend:latest .\frontend

minikube start --profile=campus-canteen --driver=docker --cpus=4 --memory=3072
minikube status --profile=campus-canteen
# For an existing profile, update its CPU limit without deleting the profile:
docker update --cpus=4 --memory=3221225472 campus-canteen
$images = @('campus-auth:latest', 'campus-menu:latest', 'campus-inventory:latest', 'campus-order:latest', 'campus-notification:latest', 'campus-gateway:latest', 'campus-frontend:latest')
foreach ($image in $images) {
  minikube image load $image --profile=campus-canteen
  if ($LASTEXITCODE -ne 0) { throw "Failed to load $image into Minikube" }
}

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

Replace all secret placeholders before applying; keep the RabbitMQ password alphanumeric and do not commit `k8s/secrets.yaml`. Wait until all nine Deployments are available and both PVCs show `Bound`. Test the actual frontend URL:

```powershell
$frontendUrl = minikube service frontend --url --profile=campus-canteen
$frontendUrl
(Invoke-WebRequest -Uri $frontendUrl).StatusCode
(Invoke-RestMethod -Uri "$frontendUrl/api/menu").Count
```

The frontend must return HTTP `200`, and the proxied menu API must return the seeded menu. Keep the terminal running if `minikube service --url` starts a local tunnel. Internal services use ClusterIP DNS, only the frontend has NodePort `30080`, and the manifests configure health probes/resources and persistent MongoDB/RabbitMQ PVCs. Do not report the deployment as successful until the Pods are Ready and both URL checks pass.
