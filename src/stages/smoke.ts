/** A release must answer its health check and the contract's /handle shape before it takes traffic. */
export async function smokeRelease(baseUrl: string, version: string): Promise<{ ok: boolean; errors: string[] }> {
  const errors: string[] = [];
  try {
    const health = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(5_000) });
    const healthBody = (await health.json()) as { ok?: unknown; version?: unknown };
    if (!health.ok || healthBody.ok !== true) errors.push(`GET /health answered ${health.status} ${JSON.stringify(healthBody).slice(0, 200)}`);
    if (healthBody.version !== version) errors.push(`GET /health reports version ${String(healthBody.version)}, expected ${version}`);
  } catch (error) {
    errors.push(`GET /health failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  const requestId = `smoke-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const body = JSON.stringify({ request_id: requestId, kind: "__contract_smoke", virtual_now: new Date().toISOString(), payload: {} });
  try {
    const first = await fetch(`${baseUrl}/handle`, { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(15_000) });
    const firstText = await first.text();
    if (first.status !== 200) errors.push(`POST /handle answered HTTP ${first.status}: ${firstText.slice(0, 300)}`);
    else {
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(firstText) as Record<string, unknown>;
      } catch {
        errors.push(`POST /handle answer is not JSON: ${firstText.slice(0, 200)}`);
        parsed = {};
      }
      if (parsed.request_id !== requestId) errors.push(`POST /handle echoed request_id ${String(parsed.request_id)}, expected ${requestId}`);
      if (!["handled", "deferred", "rejected"].includes(String(parsed.status))) errors.push(`POST /handle status is ${String(parsed.status)}`);
      if (typeof parsed.served_by_version !== "string") errors.push("POST /handle has no served_by_version");
      if (typeof parsed.summary !== "string" || parsed.summary.length > 2000) errors.push("POST /handle summary is missing or over 2000 characters");
      const second = await fetch(`${baseUrl}/handle`, { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(15_000) });
      const secondText = await second.text();
      if (second.status !== 200 || secondText !== firstText) errors.push("a repeated request_id did not return exactly the first answer");
    }
  } catch (error) {
    errors.push(`POST /handle failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  return { ok: errors.length === 0, errors };
}
