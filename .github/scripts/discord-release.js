#!/usr/bin/env node
// ประกาศ Release ลง Discord ผ่าน Webhook
//   TAG=v5.1.1 DISCORD_WEBHOOK=... node discord-release.js     (ไม่ใส่ TAG = เวอร์ชันล่าสุด)
//   DRY_RUN=1  พิมพ์ข้อความออกมาดูเฉยๆ ไม่ส่ง
'use strict';

const REPO = process.env.GITHUB_REPOSITORY || 'PeterkleCG/PriconneTH';
const API = process.env.GITHUB_API_URL || 'https://api.github.com';
const { TAG, GH_TOKEN, DISCORD_WEBHOOK, DISCORD_ROLE_ID, DRY_RUN } = process.env;

const LIMIT = 2000; // Discord จำกัดความยาวข้อความ

const mb = (n) => `${Math.round(n / 1e6)} MB`;

function changes(body, room) {
  const out = (body || '').split(/\r?\n/).map((l) => l.trim())
    .filter((l) => l && !/^v\d[\d.]*[a-z]?$/i.test(l) && !/^#*\s*changelog$/i.test(l) && !/^\**full changelog/i.test(l))
    .map((l) => l.replace(/^[*-]\s+/, '• '));
  const more = '… ดูต่อในหน้า Release';
  let text = '';
  for (const l of out) {
    if (text.length + l.length + 1 + more.length > room) return text + more;
    text += l + '\n';
  }
  return text.trim() || '• อัปเดตคำแปลและการแก้ไขต่าง ๆ';
}

// ลิงก์ Compare: ใช้ที่เขียนไว้ในหน้า Release ก่อน ไม่มีค่อยเทียบกับ Release ก่อนหน้า
async function compareUrl(rel) {
  const m = (rel.body || '').match(/https:\/\/github\.com\/[^\s)>\]]+\/compare\/[^\s)>\]]+/);
  if (m) return m[0];
  const all = (await gh('releases?per_page=100')).filter((r) => !r.draft && r.published_at < rel.published_at);
  all.sort((x, y) => (x.published_at < y.published_at ? 1 : -1));
  return all.length ? `https://github.com/${REPO}/compare/${all[0].tag_name}...${rel.tag_name}` : '';
}

function message(rel, compare) {
  const zips = rel.assets.filter((a) => /\.zip$/i.test(a.name));
  const lite = zips.find((a) => /lite/i.test(a.name));
  const full = zips.find((a) => a !== lite);
  const exe = rel.assets.find((a) => /\.exe$/i.test(a.name));
  const link = (label, url) => `**[${label}](${url})**`;
  const files = [
    full && `${link('ตัวเต็ม (32-bit)', full.browser_download_url)} ${mb(full.size)}`,
    lite && `${link('Lite (8-bit)', lite.browser_download_url)} ${mb(lite.size)}`,
  ].filter(Boolean).join(' ・ ');
  const prev = decodeURIComponent((compare.match(/\/compare\/(.+?)\.\.\./) || [])[1] || '');
  const pages = [
    `🌐 ${link('หน้า Release', rel.html_url)}`,
    compare && `🔍 ${link(prev ? `เทียบกับ ${prev}` : 'เทียบเวอร์ชัน', compare)}`,
  ].filter(Boolean).join(' ・ ');
  // ตัวติดตั้งเป็นโปรแกรมของ HetCreep ไม่ใช่ของทีมแปล ต้องบอกที่มาเสมอ
  const installer = exe && `🧩 ${link('ตัวติดตั้งอัตโนมัติ', exe.browser_download_url)} โดย HetCreep (ลงตัวเต็ม)`;
  const links = [files && `💾 ${files}`, installer, pages].filter(Boolean).join('\n');
  const role = /^\d+$/.test(DISCORD_ROLE_ID || '') ? DISCORD_ROLE_ID : '';
  const head = `${role ? `🔔 <@&${role}>\n` : ''}## 🌸 แพตช์ไทย PriconneTH ${rel.tag_name}\n`;
  const tail = `\n\n${links}`;
  return {
    username: 'PriconneTH',
    content: head + changes(rel.body, LIMIT - head.length - tail.length) + tail,
    allowed_mentions: { parse: [], roles: role ? [role] : [] },
    flags: 4, // ไม่ให้ Discord แปะการ์ดพรีวิวของลิงก์
  };
}

async function gh(path) {
  const res = await fetch(`${API}/repos/${REPO}/${path}`, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'PriconneTH-discord',
      ...(GH_TOKEN ? { Authorization: `Bearer ${GH_TOKEN}` } : {}),
    },
  });
  if (!res.ok) throw new Error(`อ่าน Release ไม่ได้: ${res.status}`);
  return res.json();
}

async function main() {
  const rel = await gh(`releases/${TAG ? 'tags/' + encodeURIComponent(TAG) : 'latest'}`);
  const msg = message(rel, await compareUrl(rel));
  if (DRY_RUN) return console.log(`${msg.content}\n\n(${msg.content.length} / ${LIMIT} ตัวอักษร)`);
  if (!DISCORD_WEBHOOK) return console.log('::warning::ยังไม่ได้ตั้ง Secret ชื่อ DISCORD_WEBHOOK จึงไม่ได้ประกาศ');
  for (let i = 0; i < 4; i++) {
    const r = await fetch(DISCORD_WEBHOOK, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(msg),
    });
    if (r.ok) return console.log('ประกาศลง Discord แล้ว');
    if (r.status !== 429) throw new Error(`Discord ตอบ ${r.status}: ${(await r.text()).slice(0, 300)}`);
    const wait = Number(r.headers.get('retry-after')) || 5;
    await new Promise((ok) => setTimeout(ok, Math.min(wait, 60) * 1000));
  }
  throw new Error('Discord จำกัดจำนวนครั้ง ลองใหม่ภายหลัง');
}

main().catch((e) => {
  console.error('::error::' + e.message);
  process.exit(1);
});
