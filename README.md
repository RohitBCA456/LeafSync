# LeafSync
 
A role-based backend API for collecting leaf from small tea growers (STG). Drivers pick up batches, deliver them to factories run by managers, and growers and drivers are paid through Razorpay.
 
> **Status:** in development. This repository contains the backend only.
 
## Features
 
- Email OTP registration, JWT access and refresh tokens
- KYC through DigiLocker (growers and drivers) and manual licence review (managers)
- Factory discovery within 10 km using PostGIS
- Nearest-driver assignment and route optimisation with OSRM
- HMAC-signed offline batch sync
- QR-based trip handover, invoicing and automatic payouts
- Live driver tracking over Socket.IO
 
## Tech stack
 
Node.js, TypeScript, Express 5, PostgreSQL with PostGIS, Redis, Socket.IO, Zod, Vitest, AWS S3, Resend, Sandbox (DigiLocker) and Razorpay.
 
## Getting started
 
### Prerequisites
 
- Node.js 20.16+ or 22.3+ (not Node 21)
- PostgreSQL with the PostGIS extension
- Redis
 
### Installation
 
```bash
git clone https://github.com/RohitBCA456/LeafSync.git
cd LeafSync/backend
npm install
cp .env.sample .env        # fill in the values
createdb your_db_name      # must be empty
psql -d your_db_name -c "CREATE EXTENSION IF NOT EXISTS postgis;"   # needs superuser
npm run db:schema
npm run dev
```
 
For a production build, run `npm run build && npm start`.
 
To upgrade an existing database, run `npm run db:migrate` instead of `db:schema`. Existing plucking times are read as UTC.
 
## Environment variables
 
| Variable | Purpose |
|---|---|
| `PORT` | Server port (default `5000`) |
| `NODE_ENV` | Set to `production` for secure cookies |
| `ORIGIN` | Allowed browser origin (default `http://localhost:5500`) |
| `ACCESS_TOKEN_SECRET`, `REFRESH_TOKEN_SECRET`, `COOKIE_SECRET` | Required; the server will not start without them |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | PostgreSQL connection |
| `REDIS_URL` | Redis connection |
| `AWS_REGION`, `BUCKET_NAME`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | S3 storage |
| `RESEND_API` | Resend API key for email |
| `SANDBOX_API_KEY`, `SANDBOX_API_SECRET`, `SANDBOX_API_VERSION`, `SANDBOX_BASE_URL` | DigiLocker through sandbox.co.in |
| `DIGILOCKER_REDIRECT_URI` | DigiLocker callback URL |
| `MANAGER_INVITE_CODE` | Required to register managers; empty disables it |
| `PAYLOAD_SIGNING_SECRET` | Signs offline batches and trip QR codes |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Payments |
| `RAZORPAYX_ACCOUNT_NUMBER` | Payout source account |
| `PLATFORM_FEE_BPS` | Platform fee in basis points (default `150`, or 1.5%) |
| `RAZORPAY_BASE_URL`, `OSRM_BASE_URL` | Optional overrides |
 
Use Razorpay test keys until you have verified a live run.
 
## Scripts
 
| Command | Description |
|---|---|
| `npm run dev` | Start with file watching |
| `npm run build` | Compile TypeScript |
| `npm start` | Run the compiled server |
| `npm run db:schema` | Create the schema and apply migrations |
| `npm run db:migrate` | Apply migrations |
| `npm run verify-manager` | Review factory licences |
| `npm test` | Run unit tests |
 
## Roles
 
| Role | Verification | Responsibilities |
|---|---|---|
| `stg` | Aadhaar or PAN | Joins a factory and logs daily batches |
| `driver` | Driving licence | Joins a factory and collects batches |
| `manager` | Factory licence | Accepts requests, receives trips and pays |
 
There is no admin role. Factory licences are reviewed from the command line:
 
```bash
npm run verify-manager                               # list pending documents
npm run verify-manager -- manager@example.com approve
```
 
## Workflow
 
1. Users register with an email OTP and complete verification.
2. Drivers and growers send a request to a nearby factory.
3. The manager accepts drivers first, then growers, so a driver can be assigned.
4. The grower logs a batch, online or offline.
5. The driver records the weight and marks it `COLLECTED`.
6. The driver creates a trip and shows its QR code.
7. The manager scans it, records the rate, freight and rejections, then pays.
8. Razorpay webhooks confirm the payment and payouts.
 
After a trip is received, the manager must assign the grower a driver again.
 
## API reference
 
All routes start with `/api/v1`. Protected routes accept `Authorization: Bearer <token>` or the signed cookie.
 
| Method | Endpoint | Description |
|---|---|---|
| POST | `/users/send-otp` | Send a registration OTP |
| POST | `/users/register` | Register |
| POST | `/users/login` | Log in |
| POST | `/users/refresh-token` | Get a new access token |
| POST | `/users/logout` | Log out |
| GET | `/users/current-user` | Current profile |
| PATCH | `/users/reset-password` | Change password |
| POST | `/users/upload` | Get an avatar upload URL |
| POST | `/users/update-avatar` | Save the avatar URL |
| GET | `/verification/digilocker/auth?selectedDocType=` | Start DigiLocker verification |
| GET | `/verification/digilocker/callback` | DigiLocker callback |
| POST | `/manager/verification/verify-manager` | Upload a factory licence (PDF, field `doc`) |
| GET | `/request/list-nearby-factories` | Factories within 10 km |
| POST | `/request/create` | Ask to join a factory |
| GET | `/request/pending` | List pending requests |
| POST | `/request/update-request-status` | Accept or reject |
| POST | `/request/assign-driver` | Assign a driver to a grower |
| GET | `/payload` | List your batches |
| GET | `/payload/signing-key` | Get the offline signing key |
| POST | `/payload/sync` | Upload signed batches (up to 100) |
| POST | `/payload/create-daily-payload` | Log a batch online |
| PATCH | `/payload/confirm-payload-weight/:payloadId` | Record driver weights |
| PATCH | `/payload/update-payload-status/:payloadId` | Mark as collected |
| GET | `/logistic/get-optimized-route` | Driver's pickup route |
| GET | `/logistic/get-unified-docs` | Factory's collected-batch summary |
| PATCH | `/logistic/update-dsa-status/:stgId` | Close or cancel an assignment |
| PATCH | `/logistic/vehicle-capacity` | Set vehicle capacity |
| POST | `/trips` | Create a trip |
| POST | `/trips/scan` | Scan a trip QR |
| GET | `/trips/:tripId` | Trip details |
| POST | `/trips/:tripId/receive` | Receive and invoice |
| POST | `/trips/:tripId/pay` | Create a payment order |
| POST | `/trips/:tripId/retry-payouts` | Retry failed payouts |
| PUT | `/payments/account` | Save a UPI or bank account |
| GET | `/payments/me` | Your payouts |
| POST | `/payments/webhook` | Razorpay webhook |
 
## Offline batches
 
The grower's app fetches its key once from `/payload/signing-key`, signs each batch with HMAC-SHA256 and uploads it later to `/payload/sync`. The signed text is:
 
```
clientBatchId|stgUserId|tagCode|gross(2dp)|net(2dp)|qualityGrade|pluckedAt
```
 
A signature shows the record was not altered after signing. It does not prove the weight is true; the driver's scale reading decides payment.
 
## Payments
 
Leaf value is accepted weight × quality multiplier × rate. Growers share it in proportion, less the platform fee. Freight goes to the driver.
 
In the Razorpay dashboard, point a webhook at `/api/v1/payments/webhook` for `payment.captured`, `payout.processed`, `payout.failed`, `payout.reversed` and `payout.rejected`.
 
## Live tracking
 
Connect with `auth: { token: accessToken }`. The `tripId` here is the driver's `driver_id`, not the ID of a settlement trip.
 
| Event | Direction | Payload |
|---|---|---|
| `join:trip` | Client to server | `{ tripId }` |
| `driver:update_location` | Client to server (drivers) | `{ latitude, longitude }` |
| `trip:joined`, `trip:error` | Server to client | Join result |
| `driver:location_updated` | Server to client | `{ driverId, latitude, longitude, timestamp }` |
 
## Testing
 
```bash
npm test
```
 
The tests need `ACCESS_TOKEN_SECRET`, `REFRESH_TOKEN_SECRET`, `COOKIE_SECRET` and `RESEND_API` to be set, in `.env` or the shell. Dummy values are enough. Current tests cover registration, OTP and avatar upload.
 
## Security notes
 
Browser requests that change data must send an `Origin` matching `ORIGIN`. Clients that send neither `Origin` nor cookies, such as mobile apps, are accepted.
 
## Known limitations
 
- Initial and manual driver assignment do not check vehicle capacity.
- Offline batches are rejected if the grower has no active assignment when syncing.
- The default OSRM server is a public demo and is not meant for production.
 
