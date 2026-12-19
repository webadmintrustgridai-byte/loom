import { QueryClient } from "@tanstack/react-query";
import { createRouter, rootRouteId } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";

import { routeTree } from "@/routeTree.gen";

// Match routes without running loaders or rendering: loaders may need a server or
// network the test run lacks, and jsdom never loads the stylesheets React waits on.
describe("App routing", () => {
  it("matches dedicated student 5-video pages and CMS routes without falling back to not found", () => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });

    expect(router.matchRoutes("/students/student-123").at(-1)?.routeId).not.toBe(rootRouteId);
    expect(router.matchRoutes("/admin/students/student-123").at(-1)?.routeId).not.toBe(rootRouteId);
    expect(router.matchRoutes("/admin/cms-pages").at(-1)?.routeId).not.toBe(rootRouteId);
    expect(router.matchRoutes("/cms").at(-1)?.routeId).not.toBe(rootRouteId);
  });
});
