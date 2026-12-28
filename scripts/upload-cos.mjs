// scripts/upload-cos.mjs — 上传 DMG 产物到腾讯云 COS
// 用法: node scripts/upload-cos.mjs [本地路径...]
//   环境变量: COS_SECRET_ID / COS_SECRET_KEY / COS_BUCKET / COS_REGION
import COS from 'cos-nodejs-sdk-v5';
import path from 'node:path';
import { statSync } from 'node:fs';

// 凭据仅从环境变量读取，不得硬编码（开源仓库安全要求）
const SECRET_ID  = process.env.COS_SECRET_ID;
const SECRET_KEY = process.env.COS_SECRET_KEY;
const BUCKET     = process.env.COS_BUCKET     || 'ttsaite-1302898445';
const REGION     = process.env.COS_REGION    || 'ap-guangzhou';
const ROOT       = path.resolve(import.meta.dirname, '..');

if (!SECRET_ID || !SECRET_KEY) {
  console.error('缺少环境变量 COS_SECRET_ID / COS_SECRET_KEY，拒绝上传');
  process.exit(1);
}

const files = (process.argv.length > 2 ? process.argv.slice(2)
  : [
      'release/智客 DTC-0.1.0-arm64.dmg',
      'release/智客 DTC-0.1.0-x64.dmg',
    ]).map(f => path.isAbsolute(f) ? f : path.join(ROOT, f));

const cos = new COS({ SecretId: SECRET_ID, SecretKey: SECRET_KEY });

function fmtSize(n) {
  return n > 1048576 ? (n / 1048576).toFixed(2) + ' MB' : (n / 1024).toFixed(2) + ' KB';
}

async function upload(localPath) {
  const st = statSync(localPath);
  const key = 'download/' + path.basename(localPath);
  console.log(`↑ 上传 ${path.basename(localPath)} (${fmtSize(st.size)}) -> cos://${BUCKET}/${key}`);
  return new Promise((resolve, reject) => {
    cos.sliceUploadFile({
      Bucket: BUCKET, Region: REGION,
      Key: key, FilePath: localPath,
      onProgress: (p) => process.stdout.write(`\r  进度 ${(p.percent * 100).toFixed(1)}%`),
    }, (err, data) => {
      process.stdout.write('\n');
      if (err) reject(err);
      else {
        const url = `https://${BUCKET}.cos.${REGION}.myqcloud.com/${encodeURIComponent(key).replace(/%2F/g, '/')}`;
        console.log(`✓ 完成 ETag=${data.ETag}`);
        console.log(`  访问 URL: ${url}`);
        resolve(url);
      }
    });
  });
}

const urls = [];
for (const f of files) {
  try { urls.push(await upload(f)); }
  catch (e) { console.error(`✗ 上传失败 ${path.basename(f)}:`, e.message); process.exitCode = 1; }
}
console.log('\n全部完成：');
urls.forEach(u => console.log('  ' + u));
