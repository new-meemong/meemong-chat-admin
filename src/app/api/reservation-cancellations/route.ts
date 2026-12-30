import { loadCancellations } from "@/apis/firestore/cancellation-history";

export async function POST(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  if (request.headers.get("content-type") !== "application/json") return new Response(null, { status: 415 });
  try {
    const result = await loadCancellations(await request.json());
    return Response.json(result.rows ? { rows: result.rows, unavailable: result.unavailable } : null,
      { status: result.status, headers });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
