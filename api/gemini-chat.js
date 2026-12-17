const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1/interactions';
const API_REVISION = '2026-05-20';
const DEFAULT_MODELS = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'];

export async function POST(request) {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    return Response.json(
      {
        error: 'GEMINI_API_KEY is not configured in Vercel Environment Variables.',
        needsKey: true,
      },
      { status: 401, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  let body;
  try {
    body = await request.json();
  } catch (err) {
    console.error('Invalid JSON body in /api/gemini-chat:', err);
    return Response.json(
      { error: 'Invalid JSON body' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  if (!body || !body.input) {
    return Response.json(
      { error: 'Missing input field' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const requestedModel = DEFAULT_MODELS.includes(body.model) ? body.model : DEFAULT_MODELS[0];
  const modelsToTry = [requestedModel, ...DEFAULT_MODELS.filter((m) => m !== requestedModel)];

  let lastStatus = 502;
  let lastError = 'Upstream Gemini request failed';

  for (const candidateModel of modelsToTry) {
    const payload = {
      model: candidateModel,
      input: body.input,
    };
    if (body.system_instruction) payload.system_instruction = body.system_instruction;
    if (body.previous_interaction_id) payload.previous_interaction_id = body.previous_interaction_id;

    try {
      const upstream = await fetch(GEMINI_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Api-Revision': API_REVISION,
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify(payload),
      });

      const rawText = await upstream.text();
      if (upstream.ok) {
        return new Response(rawText, {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
          },
        });
      }

      lastStatus = upstream.status;
      lastError = rawText;
      console.error(`Gemini upstream error (${candidateModel}, HTTP ${upstream.status}):`, rawText.slice(0, 300));
      if ([400, 404, 429, 503].includes(upstream.status) && candidateModel !== modelsToTry[modelsToTry.length - 1]) {
        continue;
      }
      return Response.json(
        { error: lastError },
        { status: lastStatus, headers: { 'Cache-Control': 'no-store' } }
      );
    } catch (err) {
      lastStatus = 502;
      lastError = err && err.message ? err.message : String(err);
      console.error('Gemini proxy network error:', err);
      break;
    }
  }

  return Response.json(
    { error: lastError },
    { status: lastStatus, headers: { 'Cache-Control': 'no-store' } }
  );
}
