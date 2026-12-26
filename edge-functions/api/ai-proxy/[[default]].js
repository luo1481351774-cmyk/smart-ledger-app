// 腾讯云 EdgeOne Makers Edge Function：同源 AI 转发（白名单上游，不记录任何 API Key 或账单内容）
// 部署时需复制到 dist/edge-functions/api/ai-proxy/ 下随 ./dist 一起上传

const UPSTREAM_ORIGINS = {
  zhipu: 'https://open.bigmodel.cn',
  qwen: 'https://dashscope.aliyuncs.com',
  deepseek: 'https://api.deepseek.com',
  siliconflow: 'https://api.siliconflow.cn',
  openai: 'https://api.openai.com',
};

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

function jsonResponse(body, status) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

export default async function onRequest(context) {
  const { request, params } = context;

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method Not Allowed' }, 405);
  }

  const rawRoute = params && params.default !== undefined ? params.default : params && params.route;
  const routeParts = Array.isArray(rawRoute)
    ? rawRoute
    : String(rawRoute || '')
        .split('/')
        .filter(Boolean);

  const provider = routeParts[0];
  const restPath = routeParts.slice(1).join('/');
  const upstreamOrigin = UPSTREAM_ORIGINS[provider];

  if (!upstreamOrigin || !restPath) {
    return jsonResponse({ error: 'Unsupported AI provider route' }, 400);
  }

  const upstreamUrl = `${upstreamOrigin}/${restPath}`;
  const auth = request.headers.get('Authorization') || '';

  try {
    const upstreamRes = await fetch(upstreamUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(auth ? { Authorization: auth } : {}),
      },
      body: request.body,
    });

    const respText = await upstreamRes.text();
    return new Response(respText, {
      status: upstreamRes.status,
      headers: {
        ...CORS_HEADERS,
        'Content-Type': upstreamRes.headers.get('Content-Type') || 'application/json',
      },
    });
  } catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : 'Upstream fetch failed' }, 502);
  }
}
