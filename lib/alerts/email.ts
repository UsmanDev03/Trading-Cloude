import type { NewSignal } from '@/lib/scanner/types';
import nodemailer from 'nodemailer';

export async function sendTradeEmail(signal: NewSignal) {
  const gmailUser = process.env.GMAIL_USER;
  const gmailPass = process.env.GMAIL_APP_PASSWORD;

  if (!gmailUser || !gmailPass) {
    console.warn('GMAIL_USER or GMAIL_APP_PASSWORD not set, skipping email');
    return;
  }

  const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: gmailUser,
      pass: gmailPass,
    },
  });

  const direction = signal.dir > 0 ? 'LONG' : 'SHORT';
  const dirColor = signal.dir > 0 ? '#10b981' : '#ef4444';
  const validUntil = new Date(new Date(signal.signal_time).getTime() + 30 * 60000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

  const htmlContent = `
    <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; color: #333;">
      <div style="background: #f8fafc; padding: 20px; border-bottom: 3px solid ${dirColor};">
        <h2 style="margin: 0; color: #1e293b;">Trade Signal Alert</h2>
        <div style="margin-top: 10px;">
          <span style="background: ${dirColor}; color: white; padding: 4px 8px; border-radius: 4px; font-weight: bold; font-size: 14px;">${direction}</span>
          <span style="background: #64748b; color: white; padding: 4px 8px; border-radius: 4px; font-weight: bold; font-size: 14px; margin-left: 5px;">Grade ${signal.grade}</span>
        </div>
        <h1 style="margin: 15px 0 5px 0; font-size: 32px; color: #0f172a;">${signal.symbol}</h1>
        <p style="margin: 0; font-size: 12px; color: #64748b;">Signal Time: ${signal.signal_time}</p>
      </div>

      <table style="width: 100%; border-collapse: collapse; margin: 20px 0;">
        <tr><td style="padding: 8px 0; border-bottom: 1px solid #e2e8f0;"><b>Entry Price</b></td><td style="padding: 8px 0; border-bottom: 1px solid #e2e8f0; text-align: right;">${signal.entry}</td></tr>
        <tr><td style="padding: 8px 0; border-bottom: 1px solid #e2e8f0;"><b>Stop Loss</b></td><td style="padding: 8px 0; border-bottom: 1px solid #e2e8f0; text-align: right; color: #ef4444;">${signal.stop_loss}</td></tr>
        <tr><td style="padding: 8px 0; border-bottom: 1px solid #e2e8f0;"><b>Take Profit</b></td><td style="padding: 8px 0; border-bottom: 1px solid #e2e8f0; text-align: right; color: #10b981;">${signal.take_profit}</td></tr>
        <tr><td style="padding: 8px 0; border-bottom: 1px solid #e2e8f0;"><b>Risk:Reward</b></td><td style="padding: 8px 0; border-bottom: 1px solid #e2e8f0; text-align: right;">1 : ${Number(signal.rr).toFixed(1)}</td></tr>
        <tr><td style="padding: 8px 0; border-bottom: 1px solid #e2e8f0;"><b>Score</b></td><td style="padding: 8px 0; border-bottom: 1px solid #e2e8f0; text-align: right;">${signal.score}/10</td></tr>
        <tr><td style="padding: 8px 0; border-bottom: 1px solid #e2e8f0;"><b>Setup Type</b></td><td style="padding: 8px 0; border-bottom: 1px solid #e2e8f0; text-align: right;">${signal.setup_type}</td></tr>
        <tr><td style="padding: 8px 0; border-bottom: 1px solid #e2e8f0;"><b>Level</b></td><td style="padding: 8px 0; border-bottom: 1px solid #e2e8f0; text-align: right;">${signal.level_name} (${signal.level_price})</td></tr>
        <tr><td style="padding: 8px 0;"><b>Status</b></td><td style="padding: 8px 0; text-align: right;">Pending</td></tr>
      </table>

      <div style="margin: 20px 0;">
        <h3 style="margin-bottom: 5px;">Why this trade</h3>
        <ul style="margin: 0; padding-left: 20px;">
          ${(signal.why || []).map((r: string) => `<li style="margin-bottom: 5px;">${r}</li>`).join('')}
        </ul>
      </div>

      <div style="background: #fffbeb; border: 1px solid #fde68a; padding: 15px; border-radius: 6px; font-size: 14px; color: #92400e;">
        <b>IMPORTANT:</b> This signal was generated after confirmation. Price may have moved. Check current price before entering. If more than 0.5% away from entry, consider skipping.
      </div>

      <div style="margin-top: 30px; padding-top: 20px; border-top: 1px solid #e2e8f0; font-size: 12px; color: #64748b; text-align: center;">
        <p>Valid until: ${validUntil} UTC</p>
        <p style="margin: 5px 0;">Paper-trading research signal. Not financial advice.</p>
        <p><a href="https://trading-cloude.vercel.app" style="color: #3b82f6;">Dashboard</a></p>
      </div>
    </div>
  `;

  try {
    await transporter.sendMail({
      from: `"Trading Alert" <${gmailUser}>`,
      to: ['usmanhadier03@gmail.com', 'romeoumar2211@gmail.com'],
      subject: `Trade Signal: ${signal.symbol} ${direction} (Grade ${signal.grade}, Score ${signal.score}/10)`,
      html: htmlContent,
    });

    console.log('Email sent for signal:', signal.symbol);
  } catch (err) {
    console.error('Email send failed:', err);
  }
}
