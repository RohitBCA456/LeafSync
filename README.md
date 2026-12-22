# LeafSync Backend API (in development)

A role-based backend for collecting produce from small tower growers (STG), using drivers who deliver to factories run by managers.

## Setup

Needs Node.js 20+, PostgreSQL with PostGIS, and Redis.

```bash
cd backend
npm install
cp .env.sample .env        # fill in the values
createdb your_db_name      # must be empty
npm run db:schema
npm run dev                # or: npm run build && npm start
```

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
6. Payload status moves `IN_TRANSIT` → `COLLECTED` → `DELIVERED`.

## Live tracking (Socket.IO)

Connect with `auth: { token: accessToken }`. A trip ID is the driver's `driver_id`.

- `join:trip` `{ tripId }`: the driver, their manager, or a grower with an active assignment.
- `driver:update_location` `{ latitude, longitude }`: drivers only.
- Server events: `trip:joined`, `trip:error`, `driver:location_updated`.
