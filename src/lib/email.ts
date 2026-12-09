import { Resend } from 'resend';

export type OtpMail = { to: string; otp: string; type: string };

export function otpSubject(type: string, otp: string): string {
  if (type === 'sign-in') return `${otp} is your Alversjö login code`;
  if (type === 'change-email') return `${otp} confirms your new Alversjö email address`;
  return `${otp} is your Alversjö verification code`;
}

/** Sends a login code. Without RESEND_API_KEY the code is printed instead (dev boxes). */
export async function sendOtpEmail({ to, otp, type }: OtpMail): Promise<void> {
  const subject = otpSubject(type, otp);
  const text = type === 'change-email'
    ? `Your code is ${otp}. Enter it to make this the email address of your Alversjö account. It expires in 5 minutes.\n\nIf you did not ask for this, ignore this email.`
    : `Your code is ${otp}. It expires in 5 minutes.\n\nIf you did not request it, ignore this email.`;
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    console.log(`[email] to=${to} subject="${subject}"`);
    return;
  }
  const from = process.env.EMAIL_FROM ?? 'Alversjö <no-reply@notifications.alversjo.land>';
  const { error } = await new Resend(key).emails.send({ from, to: [to], subject, text });
  if (error) throw new Error(`Resend: ${error.message}`);
}

export type RenewalMail = { to: string; subject: string; body: string };

/** Sends a renewal-ask email. Without RESEND_API_KEY the message is printed instead (dev boxes). */
export async function sendRenewalEmail({ to, subject, body }: RenewalMail): Promise<void> {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    console.log(`[email] to=${to} subject="${subject}"`);
    return;
  }
  const from = process.env.EMAIL_FROM ?? 'Alversjö <no-reply@notifications.alversjo.land>';
  const { error } = await new Resend(key).emails.send({ from, to: [to], subject, text: body });
  if (error) throw new Error(`Resend: ${error.message}`);
}

export type SignupPromotedMail = { to: string; eventTitle: string; eventUrl: string };

/** Sent when a cancellation frees a seat and moves someone off the waitlist. */
export async function sendSignupPromotedEmail({ to, eventTitle, eventUrl }: SignupPromotedMail): Promise<void> {
  const subject = `You're in: ${eventTitle}`;
  const text = `A seat opened up and you're now going to ${eventTitle}.\n\n${eventUrl}`;
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    console.log(`[email] to=${to} subject="${subject}"`);
    return;
  }
  const from = process.env.EMAIL_FROM ?? 'Alversjö <no-reply@notifications.alversjo.land>';
  const { error } = await new Resend(key).emails.send({ from, to: [to], subject, text });
  if (error) throw new Error(`Resend: ${error.message}`);
}

export type NoticeMail = { to: string; subject: string; text: string };

/** A short account notice (bank details changed, outlay approved/paid, …). Printed without RESEND_API_KEY. */
export async function sendNoticeEmail({ to, subject, text }: NoticeMail): Promise<void> {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    console.log(`[email] to=${to} subject="${subject}"`);
    return;
  }
  const from = process.env.EMAIL_FROM ?? 'Alversjö <no-reply@notifications.alversjo.land>';
  const { error } = await new Resend(key).emails.send({ from, to: [to], subject, text });
  if (error) throw new Error(`Resend: ${error.message}`);
}
