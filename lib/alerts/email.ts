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
  const validUntil = new Date(new Date(signal.signal_time).getTime() + 30 * 60000).toISOString();

  const htmlContent = `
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
  `;

  try {
    await transporter.sendMail({
      from: `"Trading Alert" <${gmailUser}>`,
      to: ['usmanhaider03@gmail.com', 'romeoumar2211@gmail.com'],
      subject: `Trade Signal: ${signal.symbol} ${direction} (Grade ${signal.grade}, Score ${signal.score}/10)`,
      html: htmlContent,
    });

    console.log('Email sent for signal:', signal.symbol);
  } catch (err) {
    console.error('Email send failed:', err);
  }
}
