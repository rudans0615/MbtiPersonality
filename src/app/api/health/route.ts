import { NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';

export const dynamic = 'force-dynamic';

export async function GET() {
  const startedAt = Date.now();
  try {
    const { count, error } = await supabase
      .from('tests')
      .select('id', { count: 'exact', head: true })
      .eq('is_available', true);

    const latencyMs = Date.now() - startedAt;

    if (error) {
      console.error('[/api/health] Supabase check failed:', error.message);
      return NextResponse.json(
        {
          ok: false,
          service: 'mbtifinder',
          db: 'error',
          latencyMs,
          timestamp: new Date().toISOString(),
        },
        {
          status: 503,
          headers: { 'Cache-Control': 'no-store, max-age=0' },
        }
      );
    }

    return NextResponse.json(
      {
        ok: true,
        service: 'mbtifinder',
        db: 'ok',
        activeTests: count ?? 0,
        latencyMs,
        timestamp: new Date().toISOString(),
      },
      {
        status: 200,
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      }
    );
  } catch (err) {
    console.error('[/api/health] Unexpected error:', err instanceof Error ? err.message : 'unknown');
    return NextResponse.json(
      {
        ok: false,
        service: 'mbtifinder',
        db: 'error',
        latencyMs: Date.now() - startedAt,
        timestamp: new Date().toISOString(),
      },
      {
        status: 503,
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      }
    );
  }
}
