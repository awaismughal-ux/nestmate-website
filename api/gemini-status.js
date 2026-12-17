const DEFAULT_MODELS = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'];

export async function GET() {
  const configured = Boolean((process.env.GEMINI_API_KEY || '').trim());
  return Response.json(
    {
      serverProxy: true,
      configured,
      defaultModel: DEFAULT_MODELS[0],
      supportedModels: DEFAULT_MODELS,
    },
    {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    }
  );
}
