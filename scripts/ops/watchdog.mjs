#!/usr/bin/env node
/**
 * Out-of-process operations watchdog for Oracle Cloud (runs every 5 min via cron).
 * Uses Node.js built-ins only so it keeps running even if cms-bot node_modules breaks.
 *
 * Flags:
 *   --dry-run    Check everything and print JSON without restarting PM2, writing state, or alerting.
 *   --site-only  Skip PM2 / Linux host checks (useful on dev workstations).
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const DRY_RUN = process.argv.includes('--dry-run');
const SITE_ONLY = process.argv.includes('--site-only');

const BOT_APP_NAME = 'mbti-cms-bot';
const ALERT_REPEAT_MS = 2 * 60 * 60 * 1000; // 2 hours
const HIGH_MEM_BYTES = 300 * 1024 * 1024; // 300 MB
const LOW_HOST_MEM_MB = 80;
const HIGH_DISK_PCT = 85;
const MAX_LOG_BYTES = 200 * 1024;
const KEEP_LOG_BYTES = 50 * 1024;

const STATE_PATH =
  process.env.WATCHDOG_STATE_PATH ||
  (process.platform === 'linux'
    ? '/tmp/mbtifinder-watchdog-state.json'
    : path.join(os.tmpdir(), 'mbtifinder-watchdog-state.json'));

const LOG_PATH =
  process.env.WATCHDOG_LOG_PATH || path.join(os.tmpdir(), 'mbtifinder-watchdog.log');

const SITE_PROBES = [
  { key: 'site:health', label: '헬스체크(/api/health)', url: 'https://mbtifinder.com/api/health', expectJsonOk: true },
  { key: 'site:home', label: '홈페이지(/)', url: 'https://mbtifinder.com/', expectJsonOk: false },
  { key: 'site:test', label: 'MBTI 검사(/test)', url: 'https://mbtifinder.com/test', expectJsonOk: false },
  { key: 'site:blog', label: '심리 칼럼(/blog)', url: 'https://mbtifinder.com/blog', expectJsonOk: false },
];

function loadBotEnv() {
  const env = {
    TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN || '',
    ADMIN_CHAT_ID: process.env.ADMIN_CHAT_ID || '',
  };
  if (env.TELEGRAM_BOT_TOKEN && env.ADMIN_CHAT_ID) return env;

  const botEnvPath = path.resolve(scriptDir, '../cms-bot/.env');
  if (!fs.existsSync(botEnvPath)) return env;
  try {
    const raw = fs.readFileSync(botEnvPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^\s*(TELEGRAM_BOT_TOKEN|ADMIN_CHAT_ID)\s*=\s*(.*)\s*$/);
      if (!m) continue;
      const key = m[1];
      const val = m[2].trim().replace(/^["']|["']$/g, '');
      if (!env[key] && val) env[key] = val;
    }
  } catch {
    // Ignore read errors cleanly; never print secret paths/values
  }
  return env;
}

function loadState() {
  try {
    if (fs.existsSync(STATE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        return {
          lastRestartCount:
            typeof parsed.lastRestartCount === 'number' ? parsed.lastRestartCount : null,
          lastCheckAt: parsed.lastCheckAt || null,
          lastSiteLatencyMs:
            typeof parsed.lastSiteLatencyMs === 'number' ? parsed.lastSiteLatencyMs : null,
          activeAlerts:
            parsed.activeAlerts && typeof parsed.activeAlerts === 'object'
              ? parsed.activeAlerts
              : {},
        };
      }
    }
  } catch {
    // Start fresh on corrupt state
  }
  return {
    lastRestartCount: null,
    lastCheckAt: null,
    lastSiteLatencyMs: null,
    activeAlerts: {},
  };
}

function saveState(state) {
  const tmp = `${STATE_PATH}.tmp`;
  const payload = JSON.stringify(state, null, 2);
  try {
    fs.writeFileSync(tmp, payload, 'utf8');
    fs.renameSync(tmp, STATE_PATH);
  } catch {
    try {
      fs.writeFileSync(STATE_PATH, payload, 'utf8');
    } catch {
      // ignore
    }
  }
}

function appendLog(line) {
  try {
    if (fs.existsSync(LOG_PATH) && fs.statSync(LOG_PATH).size > MAX_LOG_BYTES) {
      const buf = fs.readFileSync(LOG_PATH);
      fs.writeFileSync(LOG_PATH, buf.subarray(buf.length - KEEP_LOG_BYTES));
    }
    fs.appendFileSync(LOG_PATH, `${new Date().toISOString()} ${line}\n`, 'utf8');
  } catch {
    // ignore log write failures
  }
}

function getPm2Binary() {
  return fs.existsSync('/usr/bin/pm2') ? '/usr/bin/pm2' : 'pm2';
}

function readPm2List() {
  const bin = getPm2Binary();
  const raw = execFileSync(bin, ['jlist'], {
    encoding: 'utf8',
    timeout: 10000,
    env: { ...process.env, PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin' },
  });
  return JSON.parse(raw);
}

function restartPm2Bot() {
  const bin = getPm2Binary();
  execFileSync(bin, ['restart', BOT_APP_NAME], {
    stdio: 'ignore',
    timeout: 20000,
    env: { ...process.env, PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin' },
  });
}

async function sendTelegram(env, text) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.ADMIN_CHAT_ID) return false;
  const url = `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(10000),
    body: JSON.stringify({
      chat_id: env.ADMIN_CHAT_ID,
      text,
      disable_web_page_preview: true,
    }),
  });
  return res.ok;
}

async function probeUrl({ url, expectJsonOk }) {
  let lastErr = '';
  for (let attempt = 1; attempt <= 2; attempt++) {
    const started = Date.now();
    try {
      const res = await fetch(url, {
        method: 'GET',
        signal: AbortSignal.timeout(10000),
        headers: { 'User-Agent': 'mbtifinder-watchdog/1.0' },
      });
      const latencyMs = Date.now() - started;
      if (res.status !== 200) {
        lastErr = `HTTP ${res.status}`;
      } else if (expectJsonOk) {
        const data = await res.json().catch(() => null);
        if (data && data.ok === true) {
          return { ok: true, status: 200, latencyMs, activeTests: data.activeTests ?? null };
        }
        lastErr = `JSON ok!=true (${data?.db || 'invalid'})`;
      } else {
        return { ok: true, status: 200, latencyMs };
      }
    } catch (err) {
      lastErr = err instanceof Error ? err.message : 'fetch_error';
    }
    if (attempt < 2) {
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  return { ok: false, error: lastErr || 'unknown' };
}

function readLinuxHostStats() {
  let memAvailableMb = null;
  let memTotalMb = null;
  let diskUsedPct = null;

  try {
    const meminfo = fs.readFileSync('/proc/meminfo', 'utf8');
    const availMatch = meminfo.match(/^MemAvailable:\s+(\d+)\s+kB/m);
    const totalMatch = meminfo.match(/^MemTotal:\s+(\d+)\s+kB/m);
    if (availMatch) memAvailableMb = Math.round(Number(availMatch[1]) / 1024);
    if (totalMatch) memTotalMb = Math.round(Number(totalMatch[1]) / 1024);
  } catch {
    // non-Linux
  }

  try {
    const dfOut = execFileSync('df', ['-P', '/'], { encoding: 'utf8', timeout: 5000 });
    const lines = dfOut.trim().split(/\r?\n/);
    if (lines.length >= 2) {
      const cols = lines[1].trim().split(/\s+/);
      const pctMatch = (cols[4] || '').match(/(\d+)%/);
      if (pctMatch) diskUsedPct = Number(pctMatch[1]);
    }
  } catch {
    // ignore
  }

  return { memAvailableMb, memTotalMb, diskUsedPct };
}

async function main() {
  const now = Date.now();
  const state = loadState();
  const currentIssues = new Map();
  const immediateAlerts = [];
  const summary = {
    at: new Date(now).toISOString(),
    dryRun: DRY_RUN,
    siteOnly: SITE_ONLY,
    pm2: null,
    host: null,
    sites: {},
    issues: [],
  };

  let newRestartCount = state.lastRestartCount;

  // 1. PM2 + Linux host checks
  if (!SITE_ONLY && process.platform === 'linux') {
    try {
      const list = readPm2List();
      let app = list.find((a) => a.name === BOT_APP_NAME);
      const statusBefore = app?.pm2_env?.status || 'missing';
      const memBytes = Number(app?.monit?.memory || 0);
      const memMb = Math.round(memBytes / (1024 * 1024));
      const restarts = Number(app?.pm2_env?.restart_time ?? 0);

      summary.pm2 = { status: statusBefore, memMb, restarts, recovered: false };

      if (!app || statusBefore !== 'online') {
        if (!DRY_RUN) {
          try {
            restartPm2Bot();
            await new Promise((r) => setTimeout(r, 3500));
            const afterList = readPm2List();
            app = afterList.find((a) => a.name === BOT_APP_NAME);
            const statusAfter = app?.pm2_env?.status || 'missing';
            summary.pm2.statusAfter = statusAfter;
            summary.pm2.recovered = statusAfter === 'online';
            if (statusAfter === 'online') {
              immediateAlerts.push(
                `⚠️ ${BOT_APP_NAME} 상태 이상(${statusBefore}) 감지 → 자동 재시작 성공(online)`
              );
            } else {
              currentIssues.set(
                'pm2:bot_down',
                `${BOT_APP_NAME} 다운(${statusBefore}) — 자동 재시작 실패(${statusAfter})`
              );
            }
          } catch (err) {
            currentIssues.set(
              'pm2:bot_down',
              `${BOT_APP_NAME} 다운(${statusBefore}) — 재시작 오류(${err.message})`
            );
          }
        } else {
          currentIssues.set('pm2:bot_down', `${BOT_APP_NAME} 비정상 상태(${statusBefore})`);
        }
      } else {
        if (typeof state.lastRestartCount === 'number' && restarts - state.lastRestartCount >= 3) {
          currentIssues.set(
            'pm2:restart_storm',
            `${BOT_APP_NAME} 5분 내 비정상 재시작 +${restarts - state.lastRestartCount}회 (누적 ${restarts}회)`
          );
        }
        if (memBytes > HIGH_MEM_BYTES) {
          currentIssues.set('pm2:high_mem', `${BOT_APP_NAME} 메모리 과다(${memMb} MB > 300 MB)`);
        }
      }

      newRestartCount = Number(app?.pm2_env?.restart_time ?? restarts);
    } catch (err) {
      currentIssues.set('pm2:check_error', `PM2 상태 조회 실패(${err.message})`);
    }

    const host = readLinuxHostStats();
    summary.host = host;
    if (host.memAvailableMb !== null && host.memAvailableMb < LOW_HOST_MEM_MB) {
      currentIssues.set(
        'host:low_mem',
        `오라클 서버 가용 메모리 부족(${host.memAvailableMb} MB / ${host.memTotalMb} MB)`
      );
    }
    if (host.diskUsedPct !== null && host.diskUsedPct >= HIGH_DISK_PCT) {
      currentIssues.set('host:high_disk', `오라클 서버 디스크 사용률 높음(${host.diskUsedPct}%)`);
    }
  }

  // 2. Website uptime checks
  for (const probe of SITE_PROBES) {
    const result = await probeUrl(probe);
    summary.sites[probe.key] = result;
    if (!result.ok) {
      currentIssues.set(probe.key, `${probe.label} 응답 실패 (${result.error})`);
    }
  }

  const healthLatency = summary.sites['site:health']?.latencyMs ?? null;
  summary.issues = [...currentIssues.entries()].map(([key, msg]) => ({ key, msg }));

  if (DRY_RUN) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }

  // 3. Stateful alert dedup & recovery messages
  const env = loadBotEnv();
  const nextActiveAlerts = {};
  const toNotify = [...immediateAlerts];
  const recoveredLines = [];

  for (const [key, msg] of currentIssues.entries()) {
    const prev = state.activeAlerts[key];
    if (!prev) {
      toNotify.push(`• ${msg}`);
      nextActiveAlerts[key] = { firstSeenAt: now, lastNotifiedAt: now, msg };
    } else if (now - Number(prev.lastNotifiedAt || 0) >= ALERT_REPEAT_MS) {
      const mins = Math.max(1, Math.round((now - Number(prev.firstSeenAt || now)) / 60000));
      toNotify.push(`• [지속 ${mins}분] ${msg}`);
      nextActiveAlerts[key] = { firstSeenAt: prev.firstSeenAt || now, lastNotifiedAt: now, msg };
    } else {
      nextActiveAlerts[key] = { ...prev, msg };
    }
  }

  for (const [key, prev] of Object.entries(state.activeAlerts)) {
    if (!currentIssues.has(key)) {
      const mins = Math.max(1, Math.round((now - Number(prev.firstSeenAt || now)) / 60000));
      recoveredLines.push(`• ${prev.msg || key} (약 ${mins}분 만에 복구)`);
    }
  }

  if (toNotify.length > 0) {
    const text = [
      `🚨 [MBTI Finder 운영 장애 알림]`,
      ``,
      ...toNotify,
      ``,
      `🕒 ${new Date(now).toISOString()}`,
      `※ 상태 점검: 텔레그램에서 /status 입력`,
    ].join('\n');
    await sendTelegram(env, text).catch(() => {});
  }

  if (recoveredLines.length > 0) {
    const text = [
      `✅ [MBTI Finder 장애 복구 완료]`,
      ``,
      ...recoveredLines,
      ``,
      `🕒 ${new Date(now).toISOString()}`,
    ].join('\n');
    await sendTelegram(env, text).catch(() => {});
  }

  saveState({
    lastRestartCount: newRestartCount,
    lastCheckAt: new Date(now).toISOString(),
    lastSiteLatencyMs: healthLatency,
    activeAlerts: nextActiveAlerts,
  });

  appendLog(
    `ok=${currentIssues.size === 0} issues=${currentIssues.size} pm2=${summary.pm2?.status || 'skip'} healthMs=${healthLatency ?? '-'} memAvailMb=${summary.host?.memAvailableMb ?? '-'}`
  );
}

main().catch((err) => {
  appendLog(`watchdog_fatal=${err instanceof Error ? err.message : 'unknown'}`);
  process.exit(1);
});
