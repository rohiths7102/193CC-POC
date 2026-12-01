// A local stand-in for the parts of Stripe this project calls, so the payment
// journey can be tested end to end without Stripe keys or network access.
// Start: `node e2e/fake-stripe.mjs` (port 4242), then run the app with
//   STRIPE_SECRET_KEY=sk_test_fake STRIPE_API_BASE=http://localhost:4242 STRIPE_WEBHOOK_SECRET=whsec_test
// It is NOT Stripe: a real test-mode payment must still be made before go-live.
import http from "node:http";

const sessions = new Map();
let n = 0;
const json = (res, code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost:4242");
  let body = "";
  for await (const chunk of req) body += chunk;

  if (req.method === "POST" && url.pathname === "/v1/checkout/sessions") {
    const f = new URLSearchParams(body);
    const id = `cs_test_${++n}_${Date.now()}`;
    const s = {
      id, object: "checkout.session", status: "open", payment_status: "unpaid", payment_intent: null,
      amount_total: Number(f.get("line_items[0][price_data][unit_amount]")),
      currency: f.get("line_items[0][price_data][currency]"),
      client_reference_id: f.get("client_reference_id"), customer_email: f.get("customer_email"),
      success_url: f.get("success_url"), cancel_url: f.get("cancel_url"),
      metadata: { membershipId: f.get("metadata[membershipId]") },
      url: `http://localhost:4242/checkout/${id}`,
    };
    sessions.set(id, s);
    return json(res, 200, s);
  }
  const get = url.pathname.match(/^\/v1\/checkout\/sessions\/([^/]+)$/);
  if (req.method === "GET" && get) {
    const s = sessions.get(get[1]);
    return s ? json(res, 200, s) : json(res, 404, { error: { message: "No such session" } });
  }
  const pi = url.pathname.match(/^\/v1\/payment_intents\/([^/]+)$/);
  if (req.method === "GET" && pi) {
    return json(res, 200, { id: pi[1], object: "payment_intent", latest_charge: { id: `ch_${pi[1]}`, object: "charge", receipt_url: `http://localhost:4242/receipt/${pi[1]}` } });
  }

  // The "hosted checkout page" a browser lands on.
  const page = url.pathname.match(/^\/checkout\/([^/]+)$/);
  if (page) {
    const s = sessions.get(page[1]);
    res.writeHead(200, { "content-type": "text/html" });
    return res.end(`<h1>Fake Stripe checkout</h1><p id="amount">${s.amount_total} ${s.currency}</p>
      <a id="pay" href="/complete/${s.id}">Pay</a> <a id="cancel" href="${s.cancel_url}">Cancel</a>`);
  }
  const done = url.pathname.match(/^\/complete\/([^/]+)$/);
  if (done) {
    const s = sessions.get(done[1]);
    Object.assign(s, { status: "complete", payment_status: "paid", payment_intent: `pi_${s.id}` });
    res.writeHead(302, { location: s.success_url });
    return res.end();
  }
  // Test controls: pay without a browser; change what "Stripe" reports.
  const ctl = url.pathname.match(/^\/__(pay|tamper)\/([^/]+)$/);
  if (ctl) {
    const s = sessions.get(ctl[2]);
    Object.assign(s, { status: "complete", payment_status: "paid", payment_intent: `pi_${s.id}` });
    if (ctl[1] === "tamper") s.amount_total = 100;
    return json(res, 200, s);
  }
  if (url.pathname.startsWith("/receipt/")) { res.writeHead(200, { "content-type": "text/plain" }); return res.end("receipt"); }
  json(res, 404, { error: { message: `fake-stripe: unhandled ${req.method} ${url.pathname}` } });
}).listen(4242, () => console.log("fake stripe on :4242"));
