# LeafSync Backend API (in development)

A role-based backend for collecting produce from small tower growers (STG), using drivers who deliver to factories run by managers.

## Setup

Needs Node.js 20.16+ or 22.3+ (not Node 21), PostgreSQL with PostGIS, and Redis.

```bash
cd backend
npm install
cp .env.sample .env        # fill in the values
createdb your_db_name      # must be empty
npm run db:schema
npm run dev                # or: npm run build && npm start
```

For an existing database, run `npm run db:migrate` instead of `db:schema` to add the trip and payout tables. Existing plucking times are read as UTC.

The server will not start without `ACCESS_TOKEN_SECRET`, `REFRESH_TOKEN_SECRET` and `COOKIE_SECRET`.

## Roles

- **stg**: verifies with Aadhaar or PAN, joins a factory, logs daily payloads.
- **driver**: verifies with a driving licence, joins a factory, collects payloads.
- **manager**: registers with `MANAGER_INVITE_CODE`, uploads a factory licence, accepts requests.

There is no admin role. Factory licences are reviewed from the command line:

```bash
npm run verify-manager                              # list documents waiting
npm run verify-manager -- manager@example.com approve
```

## Flow

1. `POST /api/v1/users/send-otp`, then `POST /api/v1/users/register`.
2. Drivers and growers verify at `GET /api/v1/verification/digilocker/auth?selectedDocType=...`. Managers use `POST /api/v1/manager/verification/verify-manager`.
3. `GET /api/v1/request/list-nearby-factories`, then `POST /api/v1/request/create` with `{ "managerId": 1 }`.
4. The manager answers with `POST /api/v1/request/update-request-status`. Accept drivers first, so that growers can be assigned to one.
5. `POST /api/v1/request/assign-driver` with `{ "stgUserId": 1 }` assigns a driver again after a pickup.
6. The driver records gross and net weights with `PATCH /api/v1/payload/confirm-payload-weight/:payloadId`, then sets the payload to `COLLECTED`.
7. The driver runs `POST /api/v1/trips` and shows the returned `qr` string as a QR code.
8. The manager calls `POST /api/v1/trips/scan`, then `/trips/:tripId/receive` (rate, freight, rejections), which marks the batches `DELIVERED`, then `/trips/:tripId/pay`.
9. Razorpay calls `POST /api/v1/payments/webhook`; growers and the driver are paid to the account saved with `PUT /api/v1/payments/account`.

## Offline batches

The grower's app fetches its key once from `GET /api/v1/payload/signing-key`, signs each batch with HMAC-SHA256 and later uploads them to `POST /api/v1/payload/sync`. The signed text is:

```
clientBatchId|stgUserId|tagCode|gross(2dp)|net(2dp)|qualityGrade|pluckedAt
```

A signature shows the record was not altered after signing. It does not prove the weight is true; the driver's scale reading decides payment.

## Money

Leaf value = accepted weight × quality multiplier × rate. Growers share it in proportion, less `PLATFORM_FEE_BPS`. Freight goes to the driver. In the Razorpay dashboard, point a webhook at `/api/v1/payments/webhook` for `payment.captured`, `payout.processed`, `payout.failed`, `payout.reversed` and `payout.rejected`.

## Tests

`npm test` for unit tests. For the end-to-end Postman run see [postman/README.md](postman/README.md).

State-changing requests from browsers must send an `Origin` matching `ORIGIN`. Clients that send neither `Origin` nor cookies (mobile apps) are accepted.

## Live tracking (Socket.IO)

Connect with `auth: { token: accessToken }`. A trip ID is the driver's `driver_id`.

- `join:trip` `{ tripId }`: the driver, their manager, or a grower with an active assignment.
- `driver:update_location` `{ latitude, longitude }`: drivers only.
- Server events: `trip:joined`, `trip:error`, `driver:location_updated`.
