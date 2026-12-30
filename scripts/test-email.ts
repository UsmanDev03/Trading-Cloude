import { sendTradeEmail } from '@/lib/alerts/email';
import type { NewSignal } from '@/lib/scanner/types';

async function main() {
  const dummySignal: NewSignal = {
    symbol: 'BTCUSDT',
    timeframe: '1d',
    dir: 1,
    signal_time: new Date().toISOString(),
    candle_index: 100,
    entry: 50000,
    stop_loss: 49000,
    take_profit: 52000,
    stop_dist: 1000,
    rr: 2,
    setup_type: 'FVG',
    grade: 'A',
    score: 8,
    level_name: 'PDH',
    level_price: 49500,
    target_name: 'PDH Target',
    killzone: 'London',
    why: ['Test reason 1', 'Test reason 2'],
    status: 'pending',
    filled_at: null,
    exit_time: null,
    r_multiple: null,
    fee_r: null,
    fee_pct: 0.04,
    max_fee_r: 0.02,
    alert_read_at: null,
  };

  console.log('Sending test email for BTCUSDT...');
  try {
    await sendTradeEmail(dummySignal);
    console.log('Email sent successfully!');
  } catch (e) {
    console.error('Failed to send email:', e);
  }
}

main();
