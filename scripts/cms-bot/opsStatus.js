import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { getBudgetState } from './costGuard.js';

const WATCHDOG_STATE_PATH =
  process.env.WATCHDOG_STATE_PATH || '/tmp/mbtifinder-watchdog-state.json';

function formatUptime(sec) {
  const s = Math.max(0, Math.floor(sec));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}일 ${h}시간 ${m}분`;
  if (h > 0) return `${h}시간 ${m}분`;
  return `${m}분`;
}

export function installCrashHandlers(bot, adminChatId) {
  let fatalSent = false;
  let consecutivePollingErrors = 0;
  let lastPollingAlertAt = 0;

  bot.on('message', () => {
    consecutivePollingErrors = 0;
  });

  bot.on('polling_error', async (err) => {
    const msg = String(err?.message || err || '');
    consecutivePollingErrors += 1;

    const isFatalAuthOrConflict = /ETELEGRAM:\s*(401|409)\b/i.test(msg);
    const shouldAlert =
      adminChatId &&
      (isFatalAuthOrConflict || consecutivePollingErrors >= 20) &&
      Date.now() - lastPollingAlertAt > 30 * 60 * 1000;

    if (shouldAlert) {
      lastPollingAlertAt = Date.now();
      await bot
        .sendMessage(
          adminChatId,
          `⚠️ [mbti-cms-bot 텔레그램 폴링 오류]\n• 연속 오류: ${consecutivePollingErrors}회\n• 상세: ${msg.slice(0, 160)}`
        )
        .catch(() => {});
    }
  });

  process.on('unhandledRejection', (reason) => {
    console.error('[opsStatus] Unhandled rejection:', reason);
  });

  process.on('uncaughtException', async (err) => {
    console.error('[opsStatus] Uncaught exception:', err);
    if (!fatalSent && adminChatId) {
      fatalSent = true;
      const alertText =
        `🚨 [mbti-cms-bot 치명적 오류 — PM2 재시작 중]\n` +
        `• ${err?.name || 'Error'}: ${String(err?.message || err).slice(0, 180)}`;
      try {
        await Promise.race([
          bot.sendMessage(adminChatId, alertText),
          new Promise((resolve) => setTimeout(resolve, 2500)),
        ]);
      } catch {
        // Ignore alert send errors during crash
      }
    }
    process.exit(1);
  });
}

async function probeEndpoint(url, expectJsonOk = false) {
  const started = Date.now();
  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: AbortSignal.timeout(8000),
      headers: { 'User-Agent': 'mbtifinder-status/1.0' },
    });
    const latencyMs = Date.now() - started;
    if (res.status !== 200) {
      return { ok: false, detail: `HTTP ${res.status} (${latencyMs}ms)` };
    }
    if (expectJsonOk) {
      const data = await res.json().catch(() => null);
      if (!data?.ok) {
        return { ok: false, detail: `DB ${data?.db || 'error'} (${latencyMs}ms)` };
      }
      return {
        ok: true,
        detail: `200 OK · ${latencyMs}ms · DB 정상(활성 테스트 ${data.activeTests ?? '?'}개)`,
      };
    }
    return { ok: true, detail: `200 OK · ${latencyMs}ms` };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : '오류' };
  }
}

function readHostMetrics() {
  let memLine = '';
  try {
    if (process.platform === 'linux' && fs.existsSync('/proc/meminfo')) {
      const meminfo = fs.readFileSync('/proc/meminfo', 'utf8');
      const avail = meminfo.match(/^MemAvailable:\s+(\d+)\s+kB/m);
      const total = meminfo.match(/^MemTotal:\s+(\d+)\s+kB/m);
      if (avail && total) {
        memLine = `가용 ${Math.round(Number(avail[1]) / 1024)} MB / 전체 ${Math.round(Number(total[1]) / 1024)} MB`;
      }
    }
  } catch {
    // ignore
  }
  if (!memLine) {
    memLine = `가용 ${Math.round(os.freemem() / (1024 * 1024))} MB / 전체 ${Math.round(os.totalmem() / (1024 * 1024))} MB`;
  }

  let diskLine = '확인 불가';
  try {
    if (process.platform === 'linux') {
      const dfOut = execFileSync('df', ['-P', '/'], { encoding: 'utf8', timeout: 4000 });
      const row = dfOut.trim().split(/\r?\n/)[1];
      if (row) {
        const cols = row.trim().split(/\s+/);
        diskLine = `${cols[4] || '?'} 사용중`;
      }
    }
  } catch {
    // ignore
  }

  let pm2Restarts = null;
  try {
    const pm2Bin = fs.existsSync('/usr/bin/pm2') ? '/usr/bin/pm2' : 'pm2';
    const raw = execFileSync(pm2Bin, ['jlist'], { encoding: 'utf8', timeout: 5000 });
    const app = JSON.parse(raw).find((a) => a.name === 'mbti-cms-bot');
    if (app) pm2Restarts = Number(app.pm2_env?.restart_time ?? 0);
  } catch {
    // ignore
  }

  let watchdog = null;
  try {
    if (fs.existsSync(WATCHDOG_STATE_PATH)) {
      watchdog = JSON.parse(fs.readFileSync(WATCHDOG_STATE_PATH, 'utf8'));
    }
  } catch {
    // ignore
  }

  return { memLine, diskLine, pm2Restarts, watchdog };
}

export async function formatOpsStatusReport() {
  const [health, home, testPage, blogPage] = await Promise.all([
    probeEndpoint('https://mbtifinder.com/api/health', true),
    probeEndpoint('https://mbtifinder.com/'),
    probeEndpoint('https://mbtifinder.com/test'),
    probeEndpoint('https://mbtifinder.com/blog'),
  ]);

  const { memLine, diskLine, pm2Restarts, watchdog } = readHostMetrics();
  const botRssMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
  const budget = getBudgetState();

  const activeAlertCount = watchdog?.activeAlerts
    ? Object.keys(watchdog.activeAlerts).length
    : 0;
  const watchdogLine = watchdog?.lastCheckAt
    ? `${watchdog.lastCheckAt.replace('T', ' ').slice(0, 19)} UTC (활성 장애 ${activeAlertCount}건)`
    : '아직 실행 기록 없음';

  const lines = [
    `🩺 [MBTI Finder 통합 운영 상태]`,
    ``,
    `🌐 웹 서비스 (mbtifinder.com):`,
    `  • ${health.ok ? '🟢' : '🔴'} /api/health: ${health.detail}`,
    `  • ${home.ok ? '🟢' : '🔴'} /: ${home.detail}`,
    `  • ${testPage.ok ? '🟢' : '🔴'} /test: ${testPage.detail}`,
    `  • ${blogPage.ok ? '🟢' : '🔴'} /blog: ${blogPage.detail}`,
    ``,
    `🤖 봇 · 오라클 서버:`,
    `  • 업타임: ${formatUptime(process.uptime())} | 메모리: ${botRssMb} MB | Node ${process.version}`,
    `  • PM2 누적 재시작: ${pm2Restarts !== null ? `${pm2Restarts}회` : '조회 불가'}`,
    `  • 서버 RAM: ${memLine}`,
    `  • 서버 디스크(/): ${diskLine}`,
    `  • Watchdog(5분): ${watchdogLine}`,
    ``,
    `💰 AI 예산 (${budget.monthKey}): $${budget.spentUsd.toFixed(4)} / $${budget.budgetUsd.toFixed(2)} (${budget.pct}%)`,
  ];

  return lines.join('\n');
}
