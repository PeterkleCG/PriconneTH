#!/usr/bin/env node
// สร้างรายการอัปเดตภาษาไทยจากไฟล์ที่เปลี่ยน ใช้เมื่อไม่ได้เขียน release-notes/<tag>.md
//   node gen-notes.js <tag> [tag ก่อนหน้า]
'use strict';

const { execFileSync } = require('child_process');

const [tag, prev] = process.argv.slice(2);
const REPO = process.env.GITHUB_REPOSITORY || 'PeterkleCG/PriconneTH';
const TH = 'src/BepInEx/Translation/th/';

const TEXT = {
  Story: 'เนื้อเรื่อง', Event: 'อีเวนต์', Character: 'ตัวละคร', 'Bond Up': 'Bond Up', 'Home Screen': 'Home Screen',
  GuildHouse: 'Guild House', Enemy: 'ศัตรู/บอส', Settings: 'Settings', zz_db_th: 'ฐานข้อมูลเกม',
};
const IMAGE = {
  Event: 'อีเวนต์', Event_AMD: 'อีเวนต์ (AMD)', Titles: 'Titles', Comic: 'Comic', Tips: 'Tips', Banner: 'Banner',
  BannerGacha: 'Banner กาชา', Gacha: 'กาชา', MiniGame: 'มินิเกม', Caravan: 'Caravan', Sticker: 'Sticker', Icon: 'Icon', Map: 'Map',
};

const text = new Map();
const image = new Map();
let story = 0;
let system = false;
const add = (m, k) => m.set(k, (m.get(k) || 0) + 1);

if (prev) {
  const out = execFileSync('git', ['diff', '--name-status', '--no-renames', '-z', prev, tag, '--', 'src'],
    { encoding: 'utf8', maxBuffer: 1 << 28 }).split('\0');
  for (let i = 0; i + 1 < out.length; i += 2) {
    const [st, f] = [out[i], out[i + 1]];
    if (st === 'D' || f.endsWith('/Version.txt')) continue;
    if (!f.startsWith(TH)) {
      if (!f.startsWith('src/BepInEx/Translation/')) system = true;
      continue;
    }
    const p = f.slice(TH.length).split('/');
    if (p[0] === 'RedirectedResources') story++;
    else if (/\.png$/i.test(f)) add(image, p[0] === 'Texture' ? IMAGE[p[1]] || 'อื่นๆ' : p[0] === 'Other' ? 'ปุ่มและชื่อในเกม' : 'อื่นๆ');
    else if (p[0] === 'Text') add(text, (p.length > 2 && TEXT[p[1]]) || 'ระบบ/อื่นๆ');
  }
}

const list = (m) => [...m].sort((a, b) => (a[0].includes('อื่นๆ') - b[0].includes('อื่นๆ')) || b[1] - a[1]).map((x) => x[0]).join(', ');
const sum = (m) => [...m.values()].reduce((a, b) => a + b, 0).toLocaleString('en-US');
const lines = [];
if (story) lines.push(`อัปเดตบทเนื้อเรื่อง ${story.toLocaleString('en-US')} ไฟล์`);
if (text.size) lines.push(`อัปเดตคำแปล ${sum(text)} ไฟล์: ${list(text)}`);
if (image.size) lines.push(`เพิ่ม/แก้รูปภาพ ${sum(image)} รูป: ${list(image)}`);
if (system) lines.push('อัปเดตปลั๊กอินและไฟล์ระบบ');
if (!lines.length) lines.push('อัปเดตคำแปลและการแก้ไขต่าง ๆ');

console.log(`V${tag.replace(/^v/, '')}\nChangelog\n\n${lines.map((l) => '• ' + l).join('\n')}`);
if (prev) console.log(`\nFull Changelog: [${prev}...${tag}](https://github.com/${REPO}/compare/${prev}...${tag})`);
