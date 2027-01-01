# Postman collection

`LeafSync.postman_collection.json` runs the whole flow in order. It runs against a **mock** of Resend, Sandbox/DigiLocker, OSRM, S3 and Razorpay, so no real keys or money are involved.

Use an empty test database with PostGIS, and Redis.

```bash
cd backend
cp tests/mock/test.env .env      # back up your own .env first; adjust DB_* values
npm install && npm run db:schema
npx tsx tests/mock/server.ts     # terminal 1
npm run dev                      # terminal 2
npx newman run ../postman/LeafSync.postman_collection.json --working-dir ../postman --delay-request 100   # terminal 3
npx tsx tests/integration/extras.ts   # reconciliation and Socket.IO checks
```

In the Postman app: import the file, attach `sample-license.pdf` and `sample-avatar.png` where asked, allow cookie access for `localhost`, and use the Collection Runner with a 100 ms delay.

OTP sending is limited to 20 per IP in 15 minutes (5 per run). Run `redis-cli flushdb` on your test Redis if you hit it.

Against real services, clear `mockUrl`, and enter OTPs, DigiLocker consent and manager approval by hand.
