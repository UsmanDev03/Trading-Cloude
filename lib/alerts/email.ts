import type { NewSignal } from '@/lib/scanner/types';

export async function sendTradeEmail(signal: NewSignal) {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) {
    console.warn('BREVO_API_KEY not set, skipping email');
    return;
  }

  const direction = signal.dir > 0 ? 'LONG' : 'SHORT';
  const validUntil = new Date(new Date(signal.signal_time).getTime() + 30 * 60000).toISOString();

  try {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        sender: { name: 'Trading Alert', email: 'usmanhaider03@gmail.com' },
        to: [
          { email: 'usmanhaider03@gmail.com' },
          { email: 'romeoumar2211@gmail.com' },
        ],
        subject: `Trade Signal: ${signal.symbol} ${direction} (Grade ${signal.grade}, Score ${signal.score}/10)`,
        htmlContent: `
          <h2>${signal.symbol} ${direction}</h2>
          <p><b>Entry:</b> ${signal.entry}</p>
          <p><b>Stop Loss:</b> ${signal.stop_loss}</p>
          <p><b>Take Profit:</b> ${signal.take_profit}</p>
          <p><b>Risk:Reward:</b> 1 : ${Number(signal.rr).toFixed(1)}</p>
          <p><b>Grade:</b> ${signal.grade} (Score ${signal.score}/10)</p>
          <p><b>Setup:</b> ${signal.setup_type} | <b>Level:</b> ${signal.level_name} (${signal.level_price})</p>
          <p><b>Reasons:</b></p>
          <ul>${(signal.why || []).map((r: string) => `<li>${r}</li>`).join('')}</ul>
          <p><b>Signal Time (UTC):</b> ${signal.signal_time}</p>
          <p style="color:red;"><b>IMPORTANT:</b> This signal was generated after confirmation. Price may have moved. Check current price before entering. If more than 0.5% away from entry, consider skipping.</p>
          <p><b>Valid until:</b> ${validUntil} UTC</p>
        `,
      }),
    });

    if (!res.ok) {
      console.error('Brevo email failed:', await res.text());
    } else {
      console.log('Email sent for signal:', signal.symbol);
    }
  } catch (err) {
    console.error('Email send failed:', err);
  }
}