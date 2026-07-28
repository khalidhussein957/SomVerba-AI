import { httpRouter } from "convex/server";
import { auth } from "./auth";
import { chatStream } from "./ai/chatStream";
import { rewriteStream } from "./ai/stream";
import { receive as snapWebhook } from "./billing/webhook";

const http = httpRouter();

auth.addHttpRoutes(http);

http.route({
  path: "/ai/rewrite/stream",
  method: "POST",
  handler: rewriteStream,
});
http.route({
  path: "/ai/rewrite/stream",
  method: "OPTIONS",
  handler: rewriteStream,
});

http.route({
  path: "/ai/chat/stream",
  method: "POST",
  handler: chatStream,
});
http.route({
  path: "/ai/chat/stream",
  method: "OPTIONS",
  handler: chatStream,
});

// SNAP payments webhook. Register this URL in the SNAP dashboard:
//   {convex-site-url}/billing/snap/webhook
// SNAP posts JSON with an `X-SNAP-Signature` HMAC header; the handler
// verifies + dispatches per event type.
http.route({
  path: "/billing/snap/webhook",
  method: "POST",
  handler: snapWebhook,
});

export default http;
