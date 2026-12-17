// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { provisionCandidates } from "@/server/central-provisioning";

const candidateId = "11111111-1111-4111-8111-111111111111";
const actorAuthUserId = "22222222-2222-4222-8222-222222222222";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("central candidate provisioning", () => {
  it("keeps live invitations disabled unless explicitly enabled server-side", async () => {
    await expect(
      provisionCandidates({
        candidateIds: [candidateId],
        dryRun: false,
        actorAuthUserId,
      }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("does not invite a candidate until Loom access is explicitly approved", async () => {
    vi.stubEnv("CENTRAL_AUTH_ENABLED", "true");
    vi.stubEnv("SUPABASE_URL", "https://central-auth.example");
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "publishable-test-key");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "server-only-test-key");
    vi.stubEnv("CENTRAL_AUTH_PROVISIONING_ENABLED", "true");

    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/rest/v1/student_contacts?")) {
        return new Response(
          JSON.stringify([
            {
              id: candidateId,
              full_name: "Test Candidate",
              email: "candidate@example.com",
              mobile_number: "9876543210",
              date_of_birth: "2000-01-01",
              auth_user_id: null,
              account_status: "pending",
              provisioning_status: "not_started",
              provisioning_attempts: 0,
            },
          ]),
          { status: 200 },
        );
      }
      if (url.includes("/rest/v1/candidate_app_access?")) {
        return new Response("[]", { status: 200 });
      }
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const report = await provisionCandidates({
      candidateIds: [candidateId],
      dryRun: false,
      actorAuthUserId,
    });

    expect(report.results).toEqual([
      {
        candidateId,
        email: "candidate@example.com",
        status: "invalid",
        errorCode: "loom_access_not_approved",
      },
    ]);
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes("/auth/v1/invite"))).toBe(
      false,
    );
  });
});
