import { createStart, createCsrfMiddleware, createMiddleware } from "@tanstack/react-start";

import { CSP_NONCE_HEADER } from "./lib/csp";
import { renderErrorPage } from "./lib/error-page";

// The router puts this nonce on the page's own inline scripts. server.ts moves it from the
// response header into the Content-Security-Policy, so no other inline script can run.
const nonceMiddleware = createMiddleware().server(async ({ next }) => {
  const cspNonce = crypto.randomUUID().replaceAll("-", "");
  const result = await next({ context: { cspNonce } });
  result.response.headers.set(CSP_NONCE_HEADER, cspNonce);
  return result;
});

const errorMiddleware = createMiddleware().server(async ({ next }) => {
  try {
    return await next();
  } catch (error) {
    if (error != null && typeof error === "object" && "statusCode" in error) {
      throw error;
    }
    console.error(error);
    return new Response(renderErrorPage(), {
      status: 500,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }
});

// Start installs this automatically when src/start.ts is absent; defining the
// file opts out, so re-add it explicitly to keep server functions protected
// from cross-site requests.
const csrfMiddleware = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === "serverFn",
});

export const startInstance = createStart(() => ({
  requestMiddleware: [nonceMiddleware, errorMiddleware, csrfMiddleware],
}));
