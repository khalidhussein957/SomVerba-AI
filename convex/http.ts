import { httpRouter } from "convex/server";
import { auth } from "./auth";
import { chatStream } from "./ai/chatStream";
import { rewriteStream } from "./ai/stream";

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

export default http;
