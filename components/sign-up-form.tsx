'use client';

import { cn } from '@/lib/utils';
import { createClient } from '@/lib/supabase/client';
import { normalizeAuthIdentifier } from '@/lib/auth-identifier';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import Link from 'next/link';
import { useState } from 'react';
import { Eye, EyeOff, ShieldCheck } from 'lucide-react';

export function SignUpForm({
  className,
  ...props
}: React.ComponentPropsWithoutRef<'div'>) {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [repeatPassword, setRepeatPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [acceptedConsent, setAcceptedConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    const supabase = createClient();
    setIsLoading(true);
    setError(null);

    if (!acceptedConsent) {
      setError('Please accept the Privacy Policy & Data Consent to create your account.');
      setIsLoading(false);
      return;
    }

    if (password !== repeatPassword) {
      setError('Passwords do not match');
      setIsLoading(false);
      return;
    }

    if (password.length < 6) {
      setError('Password must be at least 6 characters');
      setIsLoading(false);
      return;
    }

    try {
      const { authEmail, isSynthetic } = normalizeAuthIdentifier(identifier);
      const { data, error } = await supabase.auth.signUp({
        email: authEmail,
        password,
        options: {
          emailRedirectTo: `${window.location.origin}/protected`,
          data: {
            privacy_consent_accepted: true,
            privacy_consent_at: new Date().toISOString(),
          },
        },
      });
      if (error) {
        if (error.message.toLowerCase().includes('rate limit')) {
          throw new Error(
            'Email sending limit reached. Tip: Sign up using your 10-digit Mobile Number instead of an email, or sign in directly if already created.'
          );
        }
        throw error;
      }

      // If Supabase returned a session immediately (e.g., email confirmation disabled) or synthetic ID, go straight to /protected
      if (data.session) {
        window.location.assign('/protected');
        return;
      }

      if (isSynthetic) {
        // Attempt immediate sign-in for mobile/username accounts
        const { error: loginErr } = await supabase.auth.signInWithPassword({
          email: authEmail,
          password,
        });
        if (!loginErr) {
          window.location.assign('/protected');
          return;
        }
      }

      window.location.assign('/auth/sign-up-success');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'An error occurred');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className={cn('flex flex-col gap-5', className)} {...props}>
      <Card className="border-slate-200/90 shadow-xl rounded-2xl overflow-hidden">
        <CardHeader className="bg-slate-900 text-white pb-6">
          <div className="flex items-center justify-between mb-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 border border-emerald-400/30 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
              <ShieldCheck className="h-3.5 w-3.5" /> Free Business Account
            </span>
          </div>
          <CardTitle className="text-2xl font-bold tracking-tight">
            Create CollectIQ Account
          </CardTitle>
          <CardDescription className="text-slate-300 text-xs">
            No email required — register with your Mobile Number, Username, or Email
          </CardDescription>
        </CardHeader>
        <CardContent className="pt-6">
          <form onSubmit={handleSignUp}>
            <div className="flex flex-col gap-4">
              <div className="grid gap-2">
                <Label htmlFor="identifier" className="text-slate-800 font-semibold text-xs">
                  Mobile Number, Business Username, or Email
                </Label>
                <Input
                  id="identifier"
                  type="text"
                  autoComplete="username"
                  placeholder="e.g. 9876543210 or sharma.traders"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  className="h-11 rounded-xl border-slate-300"
                />
              </div>

              <div className="grid gap-2">
                <Label htmlFor="password" className="text-slate-800 font-semibold text-xs">
                  Create Password
                </Label>
                <div className="relative">
                  <Input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="h-11 rounded-xl border-slate-300 pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-3 top-3 text-slate-400 hover:text-slate-700"
                    aria-label="Toggle password visibility"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div className="grid gap-2">
                <Label htmlFor="repeat-password" className="text-slate-800 font-semibold text-xs">
                  Confirm Password
                </Label>
                <Input
                  id="repeat-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  value={repeatPassword}
                  onChange={(e) => setRepeatPassword(e.target.value)}
                  className="h-11 rounded-xl border-slate-300"
                />
              </div>

              <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={acceptedConsent}
                  onChange={(e) => setAcceptedConsent(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                  required
                />
                <span>
                  I agree to the{' '}
                  <Link
                    href="/privacy"
                    target="_blank"
                    className="font-semibold text-slate-900 underline underline-offset-2"
                  >
                    Privacy Policy &amp; Data Protection Notice
                  </Link>{' '}
                  and consent to storing my business and customer ledger data on CollectIQ.
                </span>
              </label>

              {error && (
                <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs font-medium text-red-700">
                  {error}
                </div>
              )}

              <Button
                type="submit"
                className="w-full h-11 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold mt-1"
                disabled={isLoading}
              >
                {isLoading ? 'Creating account...' : 'Create Account'}
              </Button>
            </div>

            <div className="mt-5 text-center text-xs text-slate-600">
              Already have an account?{' '}
              <Link
                href="/auth/login"
                className="font-semibold text-slate-900 underline underline-offset-4"
              >
                Sign in
              </Link>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
