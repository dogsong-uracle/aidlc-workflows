import { FAMILIES, LIVE_MATRICES, liveMatrix, VERIFICATION_FAMILIES, type LiveMatrixKind, type VerificationFamily } from "./ci-live-filter.ts";

export const FULL_SUITE_JOBS = [
  "plan", "live_credentials", "native_terminal", "native_reconcile", "deterministic", "scope_runs", "production_guards",
  "live_prepare_linux", "live_prepare_macos", "live_prepare_windows", "live_linux",
  "live_macos", "live_windows", "release_contract_windows",
] as const;

// Stable promotion requires the current bounded-shard job and omission contract.
export const FULL_SUITE_COVERAGE_POLICY = "required-hosted-live-shards-v4";
export const RELEASE_OMITTED_JOBS = ["deterministic", "production_guards"] as const;
export const LIVE_VERIFICATION_OMITTED_JOBS = [
  "native_terminal", "native_reconcile", "deterministic", "scope_runs", "production_guards",
] as const;
// Full verification may select an unmerged head, so it never reaches a job that
// receives OIDC or AWS credentials; live coverage of a candidate uses
// live-verification's separately authorized boundary. Its deterministic job
// already runs the scope runs and the guard matrix, so it omits scope_runs.
export const FULL_VERIFICATION_OMITTED_JOBS = [
  "scope_runs", "live_credentials", "live_prepare_linux", "live_prepare_macos", "live_prepare_windows", "live_linux", "live_macos", "live_windows",
] as const;
export type SuitePurpose = "release" | "live-verification" | "full-verification";

function isSuitePurpose(value: string): value is SuitePurpose {
  return value === "release" || value === "live-verification" || value === "full-verification";
}

type JobResult = "success" | "failure" | "cancelled" | "skipped";
export type SuiteNeeds = Record<string, { result: JobResult }>;
export interface SuiteIdentity {
  sha: string;
  runId: string;
  runAttempt: string;
}
export interface FullSuiteResult extends SuiteIdentity {
  purpose: SuitePurpose;
  executionStatus: "success" | "partial-accepted" | "failure";
  verificationFamily: VerificationFamily;
  liveCredentialsMode: string;
  verificationTest?: string;
  verificationPlatforms?: NodeJS.Platform[];
  coveragePolicy: typeof FULL_SUITE_COVERAGE_POLICY;
  passed: boolean;
  complete: boolean;
  legs: Record<string, JobResult | "missing">;
  excluded: string[];
  disabledLegs: string[];
  omittedLegs: string[];
}

export function unmetLegs(legs: Record<string, string>, omittedLegs: readonly string[]): Array<[string, string]> {
  return Object.entries(legs).filter(([job, status]) => status !== (omittedLegs.includes(job) ? "skipped" : "success"));
}

export function fullSuiteResult(
  needs: SuiteNeeds,
  identity: SuiteIdentity,
  purpose: SuitePurpose = "release",
  verificationFamily: VerificationFamily = "all",
  verificationTest = "",
  liveCredentialsMode = "available",
  disabledLegs: string[] = [],
  repository = "",
): FullSuiteResult {
  const legs = Object.fromEntries([...new Set([...FULL_SUITE_JOBS, ...Object.keys(needs)])]
    .map((job) => [job, needs[job]?.result ?? "missing"]));
  const excluded = Object.entries(FAMILIES).filter(([, family]) => family.hosting === "excluded")
    .map(([name]) => name).sort();
  const omittedLegs: string[] = purpose === "live-verification" ? [...LIVE_VERIFICATION_OMITTED_JOBS]
    : purpose === "full-verification" ? [...FULL_VERIFICATION_OMITTED_JOBS] : [...RELEASE_OMITTED_JOBS];
  if (purpose === "live-verification" && verificationFamily !== "all") omittedLegs.push("release_contract_windows");
  let validTestSelection = !verificationTest;
  let verificationPlatforms: NodeJS.Platform[] | undefined;
  if (verificationTest && purpose === "live-verification" && verificationFamily !== "all") {
    try {
      const matrices = (Object.keys(LIVE_MATRICES) as LiveMatrixKind[])
        .map((kind) => [kind, liveMatrix(kind, verificationFamily, verificationTest).include] as const);
      verificationPlatforms = [...new Set(matrices.flatMap(([, rows]) => rows.map(row => row.platform)))];
      validTestSelection = verificationPlatforms.length > 0;
      for (const [kind, rows] of matrices) {
        if (rows.length === 0) omittedLegs.push(`live_${kind}`, `live_prepare_${kind}`);
      }
    } catch { /* Unknown or mismatched selections never qualify. */ }
  }
  const validLiveCredentialsMode = ["available", "optional-skip", "required"].includes(liveCredentialsMode);
  const validDisabledLegs = disabledLegs.length > 0 && new Set(disabledLegs).size === disabledLegs.length && disabledLegs.every((leg) =>
    /^live_(linux|macos|windows):[a-z0-9-]+:[1-9][0-9]*\/[1-9][0-9]*$/.test(leg));
  const optionalForkSkip = purpose === "release" && liveCredentialsMode === "optional-skip" &&
    validDisabledLegs && repository === "dogsong-uracle/aidlc-workflows";
  const optionalSkippedJobs = optionalForkSkip ? new Set(["live_windows", "live_prepare_windows"]) : new Set<string>();
  const unmet = unmetLegs(legs, omittedLegs).filter(([job, status]) =>
    !(status === "skipped" && optionalSkippedJobs.has(job)));
  const partial = disabledLegs.length > 0 || (purpose === "release" && liveCredentialsMode === "optional-skip");
  const passed = /^[a-f0-9]{40}$/.test(identity.sha) &&
    isSuitePurpose(purpose) &&
    validTestSelection &&
    validLiveCredentialsMode &&
    VERIFICATION_FAMILIES.includes(verificationFamily) &&
    (purpose === "live-verification" || verificationFamily === "all") &&
    unmet.length === 0 && !partial;
  return {
    ...identity,
    executionStatus: passed ? "success" : "failure",
    purpose,
    verificationFamily,
    liveCredentialsMode,
    ...(verificationTest ? { verificationTest } : {}),
    ...(verificationPlatforms ? { verificationPlatforms } : {}),
    coveragePolicy: FULL_SUITE_COVERAGE_POLICY,
    passed,
    complete: purpose === "release" && passed && excluded.length === 0 && disabledLegs.length === 0,
    legs,
    excluded,
    disabledLegs,
    omittedLegs,
  };
}

export function isSuccessfulAthenaForkPartial(
  result: FullSuiteResult,
  needs: SuiteNeeds,
  repository: string,
  expectedSha: string,
  expectedRunId: string,
  expectedRunAttempt: string,
): boolean {
  if (typeof result !== "object" || result === null ||
    !Array.isArray(result.disabledLegs) || !Array.isArray(result.omittedLegs) || !Array.isArray(result.excluded) ||
    typeof result.legs !== "object" || result.legs === null || Array.isArray(result.legs) ||
    repository !== "dogsong-uracle/aidlc-workflows" || repository !== process.env.GITHUB_REPOSITORY ||
    result.sha !== expectedSha || result.runId !== expectedRunId || result.runAttempt !== expectedRunAttempt ||
    result.purpose !== "release" || result.verificationFamily !== "all" || result.verificationTest !== undefined ||
    result.coveragePolicy !== FULL_SUITE_COVERAGE_POLICY || result.liveCredentialsMode !== "optional-skip" ||
    result.executionStatus !== "partial-accepted" || !/^[a-f0-9]{40}$/.test(result.sha) ||
    !/^[1-9][0-9]*$/.test(result.runId) || !/^[1-9][0-9]*$/.test(result.runAttempt) ||
    result.passed !== false || result.complete !== false ||
    JSON.stringify(result.omittedLegs) !== JSON.stringify([...RELEASE_OMITTED_JOBS])) return false;

  const expectedDisabled = (Object.keys(LIVE_MATRICES) as LiveMatrixKind[]).flatMap((kind) =>
    liveMatrix(kind).include.filter((row) => row.family !== "release-contract")
      .map((row) => `live_${kind}:${row.family}:${row.shard}`)).sort();
  const actualDisabled = [...result.disabledLegs].sort();
  if (expectedDisabled.length === 0 || actualDisabled.length !== expectedDisabled.length ||
    actualDisabled.some((leg, index) => leg !== expectedDisabled[index])) return false;

  const expectedJobIds = [...new Set(["plan", ...FULL_SUITE_JOBS])].sort();
  if (JSON.stringify(Object.keys(result.legs).sort()) !== JSON.stringify(expectedJobIds) ||
    JSON.stringify(Object.keys(needs).sort()) !== JSON.stringify(expectedJobIds)) return false;
  const expectedExcluded = Object.entries(FAMILIES).filter(([, family]) => family.hosting === "excluded")
    .map(([name]) => name).sort();
  if (JSON.stringify(result.excluded) !== JSON.stringify(expectedExcluded)) return false;
  const allowedSkippedJobs = new Set(["live_windows", "live_prepare_windows"]);
  const declaredJobs = new Set<string>(FULL_SUITE_JOBS);
  for (const job of declaredJobs) {
    const expected: string = needs[job]?.result ?? "missing";
    const actual: string = result.legs[job] ?? "missing";
    if (actual !== expected || actual === "failure" || actual === "cancelled" || actual === "missing") return false;
    if (actual === "skipped" && !allowedSkippedJobs.has(job) &&
      !(RELEASE_OMITTED_JOBS as readonly string[]).includes(job)) return false;
  }
  const extraLegs = Object.keys(result.legs).filter((job) => !declaredJobs.has(job));
  if (extraLegs.length > 0) return false;
  if (needs.plan?.result !== "success" || needs.live_credentials?.result !== "success" || needs.live_linux?.result !== "success" ||
    needs.live_macos?.result !== "success" || needs.live_windows?.result !== "skipped" ||
    needs.live_prepare_linux?.result !== "success" || needs.live_prepare_macos?.result !== "success" ||
    needs.live_prepare_windows?.result !== "skipped") return false;

  const unmet = unmetLegs(result.legs, result.omittedLegs);
  return unmet.length === 2 && unmet.every(([job, status]) => allowedSkippedJobs.has(job) && status === "skipped") &&
    Object.entries(result.legs).every(([job, status]) =>
      allowedSkippedJobs.has(job) ? status === "skipped" : (result.omittedLegs.includes(job) ? status === "skipped" : status === "success"));
}

export type FullSuiteOutcome = "success" | "partial" | "failure";

export function classifyFullSuiteArtifact(
  value: unknown,
  repository: string,
  expectedSha: string,
  expectedRunId: string,
  expectedRunAttempt: string,
): FullSuiteOutcome {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "failure";
  const result = value as FullSuiteResult;
  const rawLegs = result.legs as unknown;
  if (typeof rawLegs !== "object" || rawLegs === null || Array.isArray(rawLegs) ||
    !Array.isArray(result.disabledLegs) || !Array.isArray(result.omittedLegs) || !Array.isArray(result.excluded) ||
    typeof result.sha !== "string" || typeof result.runId !== "string" || typeof result.runAttempt !== "string") return "failure";
  const entries = Object.entries(rawLegs as Record<string, unknown>);
  if (entries.some(([, status]) => !["success", "failure", "cancelled", "skipped"].includes(String(status)))) return "failure";
  const needs = Object.fromEntries(entries.map(([job, status]) => [job, { result: status as JobResult }])) as SuiteNeeds;

  if (result.executionStatus === "partial-accepted" &&
    isSuccessfulAthenaForkPartial(result, needs, repository, expectedSha, expectedRunId, expectedRunAttempt)) return "partial";

  if (result.executionStatus !== "success" || result.sha !== expectedSha || result.runId !== expectedRunId ||
    result.runAttempt !== expectedRunAttempt || !/^[a-f0-9]{40}$/.test(result.sha) ||
    !/^[1-9][0-9]*$/.test(result.runId) || !/^[1-9][0-9]*$/.test(result.runAttempt) ||
    result.purpose !== "release" || result.verificationFamily !== "all" ||
    result.verificationTest !== undefined || result.coveragePolicy !== FULL_SUITE_COVERAGE_POLICY || result.passed !== true ||
    result.disabledLegs.length !== 0 || JSON.stringify(result.omittedLegs) !== JSON.stringify([...RELEASE_OMITTED_JOBS])) return "failure";

  const expectedExcluded = Object.entries(FAMILIES).filter(([, family]) => family.hosting === "excluded")
    .map(([name]) => name).sort();
  if (JSON.stringify(result.excluded) !== JSON.stringify(expectedExcluded)) return "failure";
  const expectedLegs = Object.fromEntries([["plan", "success"], ...FULL_SUITE_JOBS.map((job) => [job,
    (RELEASE_OMITTED_JOBS as readonly string[]).includes(job) ? "skipped" : "success"] as const)]);
  if (JSON.stringify(Object.keys(result.legs).sort()) !== JSON.stringify(Object.keys(expectedLegs).sort()) ||
    Object.entries(expectedLegs).some(([job, status]) => result.legs[job] !== status) ||
    result.executionStatus !== "success" || result.complete !== (expectedExcluded.length === 0)) return "failure";
  return "success";
}

if (import.meta.main && process.argv[2] === "--classify-artifact") {
  const [file, sha, runId, runAttempt, repository] = process.argv.slice(3);
  if (!file || !sha || !runId || !runAttempt || !repository || process.argv.length !== 8) {
    console.error("Usage: bun scripts/ci-full-suite-result.ts --classify-artifact FILE SHA RUN_ID RUN_ATTEMPT REPOSITORY");
    process.exit(2);
  }
  let value: unknown;
  try {
    value = JSON.parse(await Bun.file(file).text());
  } catch {
    console.log("failure");
    process.exit(0);
  }
  console.log(classifyFullSuiteArtifact(value, repository, sha, runId, runAttempt));
} else if (import.meta.main) {
  const purpose = process.env.FULL_SUITE_PURPOSE ?? "release";
  if (!isSuitePurpose(purpose)) {
    console.error(`::error::Invalid full-suite purpose: ${purpose}`);
    process.exit(1);
  }
  const verificationFamily = process.env.FULL_SUITE_VERIFICATION_FAMILY ?? "all";
  if (!VERIFICATION_FAMILIES.includes(verificationFamily as VerificationFamily)) {
    console.error(`::error::Invalid verification family: ${verificationFamily}`);
    process.exit(1);
  }
  let disabledLegs: string[] = [];
  try {
    const parsed: unknown = JSON.parse(process.env.FULL_SUITE_DISABLED_LIVE_LEGS ?? "[]");
    if (!Array.isArray(parsed) || parsed.some((entry) => typeof entry !== "string")) throw new Error("invalid disabled live-leg list");
    disabledLegs = parsed;
  } catch {
    console.error("::error::Invalid disabled live-leg evidence");
    process.exit(1);
  }
  const liveCredentialsMode = process.env.FULL_SUITE_LIVE_CREDENTIALS_MODE ?? "available";
  const repository = process.env.GITHUB_REPOSITORY ?? "";
  const needs = JSON.parse(process.env.FULL_SUITE_NEEDS ?? "{}") as SuiteNeeds;
  const result = fullSuiteResult(needs, {
    sha: process.env.FULL_SUITE_SHA ?? "",
    runId: process.env.GITHUB_RUN_ID ?? "",
    runAttempt: process.env.GITHUB_RUN_ATTEMPT ?? "",
  }, purpose, verificationFamily as VerificationFamily, process.env.FULL_SUITE_VERIFICATION_TEST ?? "", liveCredentialsMode, disabledLegs, repository);
  result.executionStatus = result.passed ? "success" : "failure";
  const partialCandidate = { ...result, executionStatus: "partial-accepted" as const };
  const allowedPartial = isSuccessfulAthenaForkPartial(
    partialCandidate, needs, repository, process.env.FULL_SUITE_SHA ?? "", process.env.GITHUB_RUN_ID ?? "",
    process.env.GITHUB_RUN_ATTEMPT ?? "",
  );
  if (allowedPartial) result.executionStatus = "partial-accepted";
  await Bun.write(process.argv[2] ?? "full-suite-result.json", `${JSON.stringify(result, null, 2)}\n`);
  if (result.excluded.length) {
    console.error(`::warning::Full suite excluded families: ${result.excluded.join(", ")}`);
  }
  if (!result.passed && !allowedPartial) {
    if (result.verificationTest && (purpose !== "live-verification" || verificationFamily === "all")) {
      console.error("::error::Exact test selection requires live-verification mode and one verification family");
    }
    if (purpose !== "live-verification" && verificationFamily !== "all") {
      const label = purpose === "release" ? "Release evidence" : "Full verification";
      console.error(`::error::${label} requires verificationFamily=all`);
    }
    const incomplete = [
      ...unmetLegs(result.legs, result.omittedLegs).map(([job, status]) => `${job}=${status}`),
      ...result.disabledLegs.map((leg) => `${leg}=not-run`),
    ];
    console.error(`::error::Incomplete full suite for ${result.sha || process.env.FULL_SUITE_REF || "unknown ref"}: ${incomplete.join(", ")}`);
    process.exitCode = 1;
  }
  if (allowedPartial) {
    console.error(`::warning::Partial Full Suite accepted for this fork: the run completed, but evidence remains passed=false and incomplete because AWS coverage was skipped (${result.disabledLegs.join(", ")}).`);
    process.exitCode = 0;
  } else if (result.disabledLegs.length) {
    console.error(`::warning::Partial Full Suite: AWS-backed live coverage was not run for ${result.disabledLegs.join(", ")}; this result cannot qualify as complete release evidence.`);
    process.exitCode = 1;
  }
}
