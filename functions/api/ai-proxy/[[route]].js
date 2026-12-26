// Cloudflare Pages & 腾讯云 EdgeOne Pages 无状态边缘 AI 转发函数
// 解决苹果 iPhone Safari 桌面 App (PWA) 在户外 5G 流量下直连智谱 / DeepSeek / 千问的浏览器跨域 (CORS) 限制
// 安全与隐私：严格白名单上游域名，不记录、不存储任何 API Key 或账单内容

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

export async function onRequest(context) {
  const { request, params } = context;

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (request.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method Not Allowed' }), {
      status: 405,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const routeParts = Array.isArray(params.route)
    ? params.route
    : String(params.route || '')
        .split('/')
        .filter(Boolean);

  const provider = routeParts[0];
  const restPath = routeParts.slice(1).join('/');
  const upstreamOrigin = UPSTREAM_ORIGINS[provider];

  if (!upstreamOrigin || !restPath) {
    return new Response(JSON.stringify({ error: 'Unsupported AI provider route' }), {
      status: 400,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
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
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Upstream fetch failed' }),
      {
        status: 502,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      }
    );
  }
}
