// Cloudflare Pages Direct Upload (_worker.js) 零配置一键生效脚本：
// 让你无需连接 GitHub，直接在网页拖拽上传 dist 压缩包，即可同时托管静态 PWA + 户外 5G 无跨域 AI 转发接口！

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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname.startsWith('/api/ai-proxy/')) {
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: CORS_HEADERS });
      }
      if (request.method !== 'POST') {
        return new Response(JSON.stringify({ error: 'Method Not Allowed' }), {
          status: 405,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
        });
      }

      const rest = url.pathname.slice('/api/ai-proxy/'.length);
      const slashIdx = rest.indexOf('/');
      const provider = slashIdx >= 0 ? rest.slice(0, slashIdx) : rest;
      const subPath = slashIdx >= 0 ? rest.slice(slashIdx + 1) : '';
      const upstreamOrigin = UPSTREAM_ORIGINS[provider];

      if (!upstreamOrigin || !subPath) {
        return new Response(JSON.stringify({ error: 'Unsupported AI provider route' }), {
          status: 400,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
        });
      }

      const auth = request.headers.get('Authorization') || '';
      try {
        const upstreamRes = await fetch(`${upstreamOrigin}/${subPath}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(auth ? { Authorization: auth } : {}),
          },
          body: request.body,
        });
        const text = await upstreamRes.text();
        return new Response(text, {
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

    return env.ASSETS.fetch(request);
  },
};
