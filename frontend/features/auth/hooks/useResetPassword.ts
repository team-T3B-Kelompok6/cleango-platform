'use client';
import { useEffect, useRef, useState } from 'react';
import { resetCustomerPassword } from '../api/resetPasswordApi';
import {
  RESET_COPY,
  tokenFromHash,
  validateResetPassword,
} from '../data/resetPassword';

export function useResetPassword() {
  const [token, setToken] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [pending, setPending] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const mounted = useRef(false);
  const lock = useRef(false);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    mounted.current = true;
    const read = () => {
      controller.current?.abort();
      controller.current = null;
      lock.current = false;
      setPending(false);
      setSuccess(false);
      setError(null);
      setPassword('');
      setConfirm('');
      setVisible(false);
      setToken(tokenFromHash(window.location.hash));
      setReady(true);
    };
    read();
    window.addEventListener('hashchange', read);
    return () => {
      mounted.current = false;
      controller.current?.abort();
      controller.current = null;
      window.removeEventListener('hashchange', read);
    };
  }, []);
  async function submit() {
    if (lock.current || success) return;
    const invalid = validateResetPassword(token, password, confirm);
    if (invalid) {
      setError(invalid);
      return;
    }
    lock.current = true;
    setPending(true);
    setError(null);
    const request = new AbortController();
    controller.current = request;
    const timer = window.setTimeout(() => request.abort(), 10000);
    try {
      await resetCustomerPassword(token!, password, confirm, request.signal);
      if (!mounted.current || controller.current !== request) return;
      setSuccess(true);
      setPassword('');
      setConfirm('');
      setToken(null);
      window.history.replaceState(
        window.history.state,
        '',
        window.location.pathname,
      );
    } catch (failure) {
      if (mounted.current && controller.current === request)
        setError(
          failure instanceof Error &&
            [
              RESET_COPY.invalid,
              RESET_COPY.unavailable,
              RESET_COPY.rateLimited,
            ].some((message) => message === failure.message)
            ? failure.message
            : RESET_COPY.unavailable,
        );
    } finally {
      window.clearTimeout(timer);
      if (controller.current === request) {
        controller.current = null;
        lock.current = false;
        if (mounted.current) setPending(false);
      }
    }
  }
  return {
    ready,
    valid: Boolean(token),
    password,
    setPassword,
    confirm,
    setConfirm,
    pending,
    success,
    error,
    submit,
    visible,
    toggleVisible: () => setVisible((value) => !value),
  };
}
