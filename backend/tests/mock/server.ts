// Stand-in for Resend, Sandbox/DigiLocker, OSRM, S3 and Razorpay. For local testing only.
import http from "http";
import { execFileSync } from "child_process";
import crypto from "crypto";

const PORT = Number(process.env.MOCK_PORT) || 4000;
const otps: Record<string, string> = {};
const orders: Record<string, { amount: number; paid: boolean }> = {};
const payouts: Record<string, any> = {};
let documentName = "";
let failNextPayout = false;
const newId = (prefix: string) => `${prefix}_${crypto.randomBytes(7).toString("hex")}`;

http
  .createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const url = new URL(req.url!, `http://localhost:${PORT}`);
      const path = url.pathname;
      const raw = Buffer.concat(chunks).toString();
      const body = () => (raw ? JSON.parse(raw) : {});
      const send = (data: unknown, status = 200) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(data));
      };

      // test helpers
      if (path === "/__test/otp") return send({ otp: otps[url.searchParams.get("email")!.toLowerCase()] });
      if (path === "/__test/digilocker-name") return (documentName = body().name), send({});
      if (path === "/__test/fail-next-payout") return (failNextPayout = true), send({});
      if (path === "/__test/payouts") return send(Object.values(payouts));
      if (path === "/__test/pay-order") return (orders[body().orderId]!.paid = true), send({});
      if (path === "/__test/approve-manager") {
        try {
          execFileSync("npm", ["run", "-s", "verify-manager", "--", body().email, "approve"]);
          return send({});
        } catch {
          return send({ error: "no uploaded document for that manager" }, 400);
        }
      }

      // Resend
      if (path === "/emails") {
        const mail = body();
        const code = /\b\d{6}\b/.exec((mail.html ?? "").replace(/#[0-9a-f]{6}/gi, ""));
        if (code) otps[mail.to[0]] = code[0];
        return send({ id: newId("email") });
      }
      // Sandbox / DigiLocker
      if (path === "/authenticate") return send({ data: { access_token: "mock-token" } });
      if (path === "/kyc/digilocker/sessions/init") {
        const id = newId("sess");
        return send({ data: { session_id: id, authorization_url: `http://localhost:${PORT}/authorize?session_id=${id}` } });
      }
      if (path.endsWith("/status")) return send({ data: { status: "succeeded" } });
      if (/\/documents\//.test(path)) {
        return send({ data: { files: [{ url: `http://localhost:${PORT}/doc.xml`, metadata: { ContentType: "application/xml" } }] } });
      }
      if (path === "/doc.xml") return res.end(`<Certificate><Person name="${documentName}"/></Certificate>`);
      // OSRM
      if (path.startsWith("/trip/v1/")) {
        const points = decodeURIComponent(path.split("/").pop()!).split(";").map((p) => p.split(",").map(Number));
        return send({
          code: "Ok",
          trips: [{ geometry: { type: "LineString", coordinates: points }, duration: 600, distance: 5000 }],
          waypoints: points.map((_, i) => ({ waypoint_index: i, trips_index: 0 })),
        });
      }
      if (path.startsWith("/s3/")) return res.writeHead(200, { ETag: '"mock"' }).end();

      // Razorpay
      if (path.startsWith("/v1/") && !req.headers.authorization) return send({ error: "auth" }, 401);
      if (path === "/v1/orders") {
        const id = newId("order");
        orders[id] = { amount: body().amount, paid: false };
        return send({ id });
      }
      const payments = /^\/v1\/orders\/([^/]+)\/payments$/.exec(path);
      if (payments) {
        const o = orders[payments[1]!];
        return send({ items: o?.paid ? [{ id: `pay_${payments[1]}`, status: "captured", amount: o.amount, currency: "INR" }] : [] });
      }
      if (path === "/v1/contacts") return send({ id: newId("cont") });
      if (path === "/v1/fund_accounts") return send({ id: newId("fa") });
      if (path === "/v1/payouts") {
        const key = String(req.headers["x-payout-idempotency"] ?? "");
        if (!key) return send({ error: "idempotency key missing" }, 400);
        if (failNextPayout) return (failNextPayout = false), send({ error: "rejected by mock" }, 400);
        payouts[key] ??= { id: newId("pout"), status: "processing", amount: body().amount, reference_id: body().reference_id };
        return send(payouts[key]);
      }
      const one = /^\/v1\/payouts\/(.+)$/.exec(path);
      if (one) return send({ ...Object.values(payouts).find((p: any) => p.id === one[1]), status: "processed" });

      send({ error: "unknown route" }, 404);
    });
  })
  .listen(PORT, () => console.log(`Mock services on ${PORT}`));
