// Vercel Serverless Function 无状态 AI 跨域转发（不存任何 Key 与账单数据）
const UPSTREAM_ORIGINS = {
  zhipu: 'https://open.bigmodel.cn',
  qwen: 'https://dashscope.aliyuncs.com',
  deepseek: 'https://api.deepseek.com',
  siliconflow: 'https://api.siliconflow.cn',
  openai: 'https://api.openai.com',
};

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const rawRoute = req.query.route || '';
  const parts = (Array.isArray(rawRoute) ? rawRoute.join('/') : String(rawRoute))
    .split('/')
    .filter(Boolean);

  const provider = parts[0];
  const restPath = parts.slice(1).join('/');
  const upstreamOrigin = UPSTREAM_ORIGINS[provider];

  if (!upstreamOrigin || !restPath) {
    return res.status(400).json({ error: 'Unsupported AI provider route' });
  }

  const upstreamUrl = `${upstreamOrigin}/${restPath}`;
  const auth = req.headers.authorization || '';
  const payload = typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {});

  try {
    const upstreamRes = await fetch(upstreamUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(auth ? { Authorization: auth } : {}),
      },
      body: payload,
    });
    const text = await upstreamRes.text();
    res.setHeader('Content-Type', upstreamRes.headers.get('Content-Type') || 'application/json');
    return res.status(upstreamRes.status).send(text);
  } catch (err) {
    return res.status(502).json({
      error: err instanceof Error ? err.message : 'Upstream fetch failed',
    });
  }
}
