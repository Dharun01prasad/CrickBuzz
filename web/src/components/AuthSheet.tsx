import { useEffect, useRef, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { useAuth } from '../lib/auth';
import type { ApiError } from '../lib/api';

export function AuthSheet() {
  const { sheet, closeSheet, login, signup } = useAuth();
  const ref = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<'signin' | 'signup'>('signup');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ name: '', email: '', password: '' });

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (sheet.open && !d.open) {
      setError(null);
      d.showModal();
    } else if (!sheet.open && d.open) d.close();
  }, [sheet.open]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === 'signup') await signup(form.email, form.password, form.name);
      else await login(form.email, form.password);
      setForm({ name: '', email: '', password: '' });
    } catch (err) {
      const ae = err as ApiError;
      setError(ae.code === 'EMAIL_TAKEN' ? 'That email already has an account. Sign in instead?' : ae.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={ref}
      onClose={closeSheet}
      onClick={(e) => e.target === ref.current && closeSheet()}
      aria-labelledby="auth-title"
      className="m-auto w-[min(420px,calc(100vw-24px))] rounded-2xl border border-line-strong bg-turf p-0 text-chalk shadow-2xl backdrop:bg-black/70 backdrop:backdrop-blur-[2px]"
    >
      <form onSubmit={submit} className="p-5">
        <div className="flex items-start justify-between">
          <div>
            <h2 id="auth-title" className="num text-2xl">
              {mode === 'signup' ? 'Join the crowd' : 'Welcome back'}
            </h2>
            <p className="mt-1 text-sm text-dim">{sheet.reason ?? 'Predict overs, chat with fans, ask the match.'}</p>
          </div>
          <button type="button" onClick={closeSheet} className="rounded-lg p-1.5 text-dim hover:bg-turf-2" aria-label="Close">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-5 space-y-3">
          {mode === 'signup' && (
            <Field id="auth-name" label="Display name" value={form.name} onChange={(v) => setForm({ ...form, name: v })} autoComplete="nickname" maxLength={40} required />
          )}
          <Field id="auth-email" label="Email" type="email" value={form.email} onChange={(v) => setForm({ ...form, email: v })} autoComplete="email" required />
          <Field
            id="auth-password"
            label="Password"
            type="password"
            value={form.password}
            onChange={(v) => setForm({ ...form, password: v })}
            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            minLength={mode === 'signup' ? 8 : 1}
            hint={mode === 'signup' ? 'At least 8 characters' : undefined}
            required
          />
        </div>

        {error && (
          <p className="mt-3 rounded-lg border border-out/40 bg-out/10 px-3 py-2 text-sm text-[#ffb4b4]" role="alert">
            {error}
          </p>
        )}

        <button type="submit" className="btn btn-primary mt-5 w-full !py-3" disabled={busy}>
          {busy ? 'One moment…' : mode === 'signup' ? 'Create account' : 'Sign in'}
        </button>
        <p className="mt-4 text-center text-sm text-dim">
          {mode === 'signup' ? 'Already have an account?' : 'New here?'}{' '}
          <button
            type="button"
            className="font-semibold text-lime underline-offset-4 hover:underline"
            onClick={() => {
              setMode(mode === 'signup' ? 'signin' : 'signup');
              setError(null);
            }}
          >
            {mode === 'signup' ? 'Sign in' : 'Create an account'}
          </button>
        </p>
      </form>
    </dialog>
  );
}

function Field(props: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  autoComplete?: string;
  required?: boolean;
  minLength?: number;
  maxLength?: number;
  hint?: string;
}) {
  return (
    <div>
      <label htmlFor={props.id} className="mb-1.5 block text-[13px] font-medium text-dim">
        {props.label}
      </label>
      <input
        id={props.id}
        className="input"
        type={props.type ?? 'text'}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        autoComplete={props.autoComplete}
        required={props.required}
        minLength={props.minLength}
        maxLength={props.maxLength}
        aria-describedby={props.hint ? `${props.id}-hint` : undefined}
      />
      {props.hint && (
        <p id={`${props.id}-hint`} className="mt-1 text-xs text-faint">
          {props.hint}
        </p>
      )}
    </div>
  );
}
