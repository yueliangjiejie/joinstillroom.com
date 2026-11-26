'use strict';
// AI 修心签：Workers AI 免费额度生成「今晚的引导词」。
// 每日每 IP 上限 5 次（内存计数，实例重启清零即可接受）；输出强制过滤宗教禁词。
const signQuota = new Map();
const SIGN_BANNED = /[佛寺殿禅诵经念珠功德上香礼拜木鱼供养祈福开光香火磕头蒲团]/;
function jsonResp(o) {
  return new Response(JSON.stringify(o), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
}
export async function apiSign(req, env) {
  const ip = req.headers.get('cf-connecting-ip') || 'x';
  const today = new Date().toISOString().slice(0, 10);
  const key = ip + ':' + today;
  const n = signQuota.get(key) || 0;
  if (n >= 5) return jsonResp({ lines: null, reason: 'quota' });
  signQuota.set(key, n + 1);
  let mood = '', lang = 'zh';
  try {
    const b = await req.json();
    mood = String(b.mood || '').slice(0, 60).replace(/[<>"']/g, '').trim();
    // 没带语言的旧请求按中文；带了本接口不会写的语言（越南语、泰语、日语等）时改用英文，
    // 否则下面两段提示词会落空、报错，或者给非中文用户返回中文。
    lang = ['zh', 'en', 'ko'].includes(b.lang) ? b.lang : (b.lang ? 'en' : 'zh');
  } catch (e) {}
  const feel = {
    zh: mood ? '使用者此刻的心情：' + mood + '。' : '',
    en: mood ? 'The visitor feels: ' + mood + '. ' : '',
    ko: mood ? '방문자의 마음: ' + mood + '. ' : ''
  }[lang];
  const instr = {
    zh: '给一个安静的线上房间写今晚的冥想引导词。' + feel + '写 4 句，每句 4 到 12 个字，轻、慢、温和，不含任何宗教词汇，不喊口号。每行一句，共 4 行，不要序号和引号。',
    en: "Write tonight's meditation guidance lines for a quiet online room. " + feel + 'Write 4 lines, 3 to 8 words each, gentle and slow, no religious words, no slogans. One line per row, 4 rows total, no numbering or quotes.',
    ko: '조용한 온라인 방의 오늘 밤 명상 안내 문구를 써 주세요. ' + feel + '네 문장, 짧고 느리게, 종교 단어 없이. 한 줄에 한 문장씩 4줄, 번호와 따옴표 없이.'
  }[lang];
  const styleSys = {
    zh: "你为安静的线上房间写冥想引导词。风格示例：「听，风穿过竹叶」「此刻，只是坐着」（短句、轻、慢）",
    en: "You write short meditation guidance lines for a quiet online room. Style examples: \"Listen, wind through the leaves\" \"This moment, just sitting\" (short, gentle).",
    ko: "조용한 온라인 방의 명상 안내 문구를 써 주세요. 스타일 예시: \"들어보세요, 대나무 사이의 바람\" \"지금 이 순간, 그저 앉아 있어요\" (짧고 부드럽게)."
  }[lang];
  try {
    const r = await env.AI.run('@cf/meta/llama-3.2-3b-instruct', {
      messages: [
        { role: 'system', content: styleSys + ' Output only the lines, nothing else.' },
        { role: 'user', content: instr }
      ],
      max_tokens: 240
    });
    const raw = String(r && (r.response || r.result) || '');
    const lines = raw.split('\n')
      .map(s => s.trim().replace(/^[-·•\d.、\s]+/, ''))
      .filter(s => s.length > 1 && s.length <= 42 && !SIGN_BANNED.test(s))
      .slice(0, 4);
    if (lines.length >= 3) return jsonResp({ lines });
    return jsonResp({ lines: null, reason: 'empty' });
  } catch (e) {
    console.log('[sign] AI error: ' + String(e && e.message || e).slice(0, 200));
    return jsonResp({ lines: null, reason: 'ai-error: ' + String(e && e.message || e).slice(0, 120) });
  }
}
