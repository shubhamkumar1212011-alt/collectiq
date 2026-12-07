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
import { Eye, EyeOff, ShieldCheck, Smartphone } from 'lucide-react';

export function LoginForm({
  className,
  ...props
}: React.ComponentPropsWithoutRef<'div'>) {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const supabase = createClient();
    setIsLoading(true);
    setError(null);

    try {
      const { authEmail } = normalizeAuthIdentifier(identifier);
      const { error } = await supabase.auth.signInWithPassword({
        email: authEmail,
        password,
      });
      if (error) {
        if (error.message.toLowerCase().includes('invalid login')) {
          throw new Error('Incorrect Mobile/Email or Password. Please try again.');
        }
        throw error;
      }
      window.location.assign('/protected');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to sign in');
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
              <ShieldCheck className="h-3.5 w-3.5" /> CollectIQ Workspace
            </span>
          </div>
          <CardTitle className="text-2xl font-bold tracking-tight">
            Welcome back
          </CardTitle>
          <CardDescription className="text-slate-300 text-xs">
            Sign in with your Mobile Number, Business ID, or Email
          </CardDescription>
        </CardHeader>
        <CardContent className="pt-6">
          <form onSubmit={handleLogin}>
            <div className="flex flex-col gap-5">
              <div className="grid gap-2">
                <Label htmlFor="identifier" className="text-slate-800 font-semibold text-xs">
                  Mobile Number, Username, or Email
                </Label>
                <div className="relative">
                  <Input
                    id="identifier"
                    type="text"
                    autoComplete="username"
                    placeholder="e.g. 9876543210 or manager@company.com"
                    required
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    className="h-11 rounded-xl border-slate-300 pr-9"
                  />
                  <Smartphone className="h-4 w-4 text-slate-400 absolute right-3 top-3.5" />
                </div>
              </div>

              <div className="grid gap-2">
                <div className="flex items-center">
                  <Label htmlFor="password" className="text-slate-800 font-semibold text-xs">
                    Password
                  </Label>
                  <Link
                    href="/auth/forgot-password"
                    className="ml-auto inline-block text-xs font-medium text-slate-600 underline-offset-4 hover:underline"
                  >
                    Forgot password?
                  </Link>
                </div>
                <div className="relative">
                  <Input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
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

              {error && (
                <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs font-medium text-red-700">
                  {error}
                </div>
              )}

              <Button
                type="submit"
                className="w-full h-11 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold shadow-sm"
                disabled={isLoading}
              >
                {isLoading ? 'Signing in...' : 'Sign In to Dashboard'}
              </Button>
            </div>

            <div className="mt-5 text-center text-xs text-slate-600">
              New to CollectIQ?{' '}
              <Link
                href="/auth/sign-up"
                className="font-semibold text-slate-900 underline underline-offset-4"
              >
                Create free account
              </Link>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
