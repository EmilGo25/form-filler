import type { Metadata } from 'next';
import { authMode, MIN_PASSWORD_LENGTH } from '@/lib/server/auth';

export const metadata: Metadata = { title: 'Sign in · Form Filler' };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;

  return (
    <main className="grid min-h-screen place-items-center p-8">
      <div className="w-full max-w-sm">
        <h1 className="text-2xl font-semibold tracking-tight">Form Filler</h1>

        {authMode() === 'misconfigured' ? (
          <p role="alert" className="mt-2 text-sm text-rose-600">
            Sign-in isn&apos;t set up. Set APP_PASSWORD to at least {MIN_PASSWORD_LENGTH} characters
            on the server, then restart it.
          </p>
        ) : (
          <form method="post" action="/api/login" className="mt-6">
            <label htmlFor="password" className="block text-sm font-medium">
              Password
            </label>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              autoFocus
              aria-describedby={error ? 'login-error' : undefined}
              className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base outline-none focus:border-blue-500"
            />
            {error && (
              <p id="login-error" role="alert" className="mt-2 text-sm text-rose-600">
                That password is not correct.
              </p>
            )}
            <button
              type="submit"
              className="mt-4 w-full rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700"
            >
              Sign in
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
