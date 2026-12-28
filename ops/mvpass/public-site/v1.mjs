// Archive of the public release at b85fd0c. Keep the original canonical
// addresses and use the public worker's noindex, origin-free preview mode.
import site from "./worker.mjs";

export default {
  fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname !== "v1.mvpass.kr") return new Response(null, { status: 404 });
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
    }
    if (/^\/(admin|apply)(\/|$)/.test(url.pathname)) {
      url.protocol = "https:";
      url.hostname = "mvpass.kr";
      return Response.redirect(url.href, 302);
    }
    if (url.protocol === "http:") {
      url.protocol = "https:";
      return Response.redirect(url.href, 308);
    }
    return site.fetch(request, env);
  },
};
