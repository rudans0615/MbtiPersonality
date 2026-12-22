#!/usr/bin/env node
/**
 * Zero-dependency secret scanner for pre-commit and CI.
 *
 * Usage:
 *   node scripts/hooks/secret-scan.mjs --staged   # pre-commit mode (default)
 *   node scripts/hooks/secret-scan.mjs --all      # scan all tracked files
 *
 * Re-enable local pre-commit hook on a fresh clone:
 *   printf '#!/bin/sh\nnode scripts/hooks/secret-scan.mjs --staged\n' > .git/hooks/pre-commit
 *   chmod +x .git/hooks/pre-commit
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const mode = process.argv.includes('--all') ? 'all' : 'staged';

const FORBIDDEN_FILENAME_PATTERNS = [
  { name: 'env-file', regex: /(^|\/)\.env($|\.(?!example$))/i },
  { name: 'ga4-service-account', regex: /(^|\/)ga4-service-account\.json$/i },
  { name: 'llm-usage-ledger', regex: /(^|\/)\.llm-usage-ledger\.json$/i },
  { name: 'private-key-file', regex: /\.(key|pem|p12|pfx)$/i },
];

const IGNORE_CONTENT_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
  '.ico',
  '.svg',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.pdf',
  '.zip',
  '.tar',
  '.gz',
]);

const IGNORE_CONTENT_PATHS = [
  /(^|\/)\.env\.example$/i,
  /(^|\/)package-lock\.json$/i,
  /(^|\/)scripts\/hooks\/secret-scan\.mjs$/i,
  /(^|\/)\.gitleaks\.toml$/i,
];

const SECRET_RULES = [
  { name: 'google-api-key', regex: /AIza[0-9A-Za-z_-]{35}/ },
  { name: 'openai-api-key', regex: /sk-(?:proj-)?[0-9A-Za-z_-]{20,}/ },
  { name: 'github-pat', regex: /gh[pousr]_[0-9A-Za-z]{30,}/ },
  { name: 'postgres-uri-credentials', regex: /postgres(?:ql)?:\/\/[^\s"'`]+:[^\s"'`@]+@/i },
  { name: 'telegram-bot-token', regex: /\b[0-9]{8,10}:AA[0-9A-Za-z_-]{30,}\b/ },
  { name: 'private-key-header', regex: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/ },
  { name: 'supabase-jwt', regex: /eyJhbGciOi[0-9A-Za-z_-]+\.[0-9A-Za-z_-]+\.[0-9A-Za-z_-]+/ },
  {
    name: 'coupang-secret-assignment',
    regex: /COUPANG_(?:ACCESS|SECRET)_KEY\s*[:=]\s*["']?(?!your_)[0-9a-f-]{16,}["']?/i,
  },
  {
    name: 'kakao-js-key-hardcoded',
    regex: /(?:KAKAO_JS_KEY|kakao\.init)\s*[:=(]\s*["'](?!your_)[0-9a-f]{32}["']/i,
  },
];

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
}

function shouldSkipContent(filePath) {
  const norm = filePath.replace(/\\/g, '/');
  if (IGNORE_CONTENT_PATHS.some((re) => re.test(norm))) return true;
  if (IGNORE_CONTENT_EXTENSIONS.has(path.extname(norm).toLowerCase())) return true;
  return false;
}

function scanLine(line, filePath, lineNo, findings) {
  if (/your_[a-z0-9_]+_here/i.test(line)) return;
  for (const rule of SECRET_RULES) {
    if (rule.regex.test(line)) {
      findings.push({ file: filePath, line: lineNo, rule: rule.name });
    }
  }
}

const findings = [];

if (mode === 'staged') {
  const stagedFiles = git(['diff', '--cached', '--name-only', '--diff-filter=ACMR'])
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const f of stagedFiles) {
    const norm = f.replace(/\\/g, '/');
    for (const pat of FORBIDDEN_FILENAME_PATTERNS) {
      if (pat.regex.test(norm)) {
        findings.push({ file: norm, line: 0, rule: `forbidden-file:${pat.name}` });
      }
    }
  }

  const diff = git(['diff', '--cached', '-U0', '--diff-filter=ACMR']);
  let currentFile = '';
  let lineNo = 0;
  for (const rawLine of diff.split(/\r?\n/)) {
    if (rawLine.startsWith('+++ b/')) {
      currentFile = rawLine.slice(6).trim();
      lineNo = 0;
      continue;
    }
    if (rawLine.startsWith('@@')) {
      const m = rawLine.match(/\+(\d+)/);
      lineNo = m ? Number(m[1]) : 0;
      continue;
    }
    if (rawLine.startsWith('+') && !rawLine.startsWith('+++')) {
      if (currentFile && !shouldSkipContent(currentFile)) {
        scanLine(rawLine.slice(1), currentFile, lineNo, findings);
      }
      lineNo += 1;
    }
  }

  // Run gitleaks CLI automatically if installed locally
  try {
    execFileSync('gitleaks', ['version'], { stdio: 'ignore' });
    execFileSync('gitleaks', ['protect', '--staged', '--redact', '--config=.gitleaks.toml'], {
      stdio: 'inherit',
    });
  } catch (err) {
    if (err && typeof err.status === 'number' && err.status !== 0 && err.code !== 'ENOENT') {
      console.error('gitleaks blocked the commit. Remove or rotate detected secrets first.');
      process.exit(err.status);
    }
  }
} else {
  const files = git(['ls-files'])
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const f of files) {
    const norm = f.replace(/\\/g, '/');
    for (const pat of FORBIDDEN_FILENAME_PATTERNS) {
      if (pat.regex.test(norm)) {
        findings.push({ file: norm, line: 0, rule: `forbidden-file:${pat.name}` });
      }
    }
    if (shouldSkipContent(norm) || !fs.existsSync(f)) continue;
    const text = fs.readFileSync(f, 'utf8');
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      scanLine(lines[i], norm, i + 1, findings);
    }
  }
}

if (findings.length > 0) {
  console.error(`\n[secret-scan] Found ${findings.length} potential secret issue(s) (values redacted):`);
  for (const hit of findings) {
    const loc = hit.line > 0 ? `${hit.file}:${hit.line}` : hit.file;
    console.error(`  - ${hit.rule} -> ${loc}`);
  }
  console.error('\nMove secrets to .env / Vercel env vars (or unstage the file) before committing.\n');
  process.exit(1);
}

console.log(`[secret-scan] OK (${mode} scan, 0 issues found)`);
