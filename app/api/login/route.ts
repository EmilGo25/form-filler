import { cookies } from 'next/headers';
import {
  createSession,
  isCorrectPassword,
  SESSION_COOKIE,
  SESSION_SECONDS,
} from '@/lib/server/auth';

const FAILURE_DELAY_MS = 500;

export async function POST(request: Request) {
  let password: FormDataEntryValue | null = null;
  try {
    password = (await request.formData()).get('password');
  } catch {
    // Not a form: treated as a wrong password.
  }

  if (typeof password !== 'string' || !isCorrectPassword(password)) {
    await new Promise((resolve) => setTimeout(resolve, FAILURE_DELAY_MS));
    return seeOther('/login?error=1');
  }

  (await cookies()).set(SESSION_COOKIE, createSession(), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_SECONDS,
  });
  return seeOther('/');
}

/** A relative address, because behind CloudFront the server doesn't know its public one. */
function seeOther(location: string): Response {
  return new Response(null, { status: 303, headers: { Location: location } });
}
