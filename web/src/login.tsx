import { useState, type FormEvent } from 'react';
import { supabase } from './supabase';

export function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setError('');
    const { error: err } = await supabase.auth.signInWithPassword({ email, password });
    setBusy(false);
    if (err) setError(/invalid/i.test(err.message) ? 'Wrong email or password.' : err.message);
  };

  return (
    <div className="login">
      <form className="panel" onSubmit={(e) => void submit(e)} aria-labelledby="login-h">
        <p className="eyebrow">Kinley Homestay</p>
        <h1 id="login-h">Billing</h1>
        <p className="muted">
          Sign in to bill guests and see every bill, from any phone or computer.
        </p>
        <div className="field">
          <label htmlFor="em">Email</label>
          <input
            id="em"
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="pw">Password</label>
          <input
            id="pw"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="btn primary block" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </div>
  );
}
