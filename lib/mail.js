import nodemailer from 'nodemailer';

// Gmail: SMTP_HOST=smtp.gmail.com, SMTP_PORT=465, SMTP_USER=preetisingharts@gmail.com, SMTP_PASSWORD = a Google
// "App password" (Google Account → Security → 2-Step Verification → App passwords), not the normal password.
// Without SMTP settings the enquiry is still saved in the database (see Admin → Enquiries).
const transport = process.env.SMTP_HOST
  ? nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 465),
    secure: Number(process.env.SMTP_PORT || 465) === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD },
  })
  : null;

export async function sendEnquiryEmail({ name, email, phone, message, painting }) {
  if (!transport) return false;
  const subject = painting ? `Enquiry: ${painting.title}` : 'New message from the website';
  const lines = [
    `From: ${name || '(no name)'} <${email}>`,
    phone ? `Phone: ${phone}` : null,
    painting ? `Painting: ${painting.title} ($${painting.price_usd})` : null,
    '',
    message,
  ].filter((l) => l !== null);
  await transport.sendMail({
    from: process.env.SMTP_USER,
    to: process.env.OWNER_EMAIL || process.env.SMTP_USER,
    replyTo: email,
    subject,
    text: lines.join('\n'),
  });
  return true;
}
