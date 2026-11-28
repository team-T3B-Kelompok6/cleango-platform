'use client';
import { RESET_COPY } from '../data/resetPassword';
import { useResetPassword } from '../hooks/useResetPassword';

export function ResetPasswordForm() {
  const state = useResetPassword();
  if (state.success)
    return (
      <section
        role="status"
        className="w-full max-w-[480px] rounded-card border border-line bg-surface p-24 shadow-sm"
      >
        <h1 className="font-display text-2xl font-bold text-accent">
          {RESET_COPY.success}
        </h1>
        <p className="mt-12 text-md leading-relaxed text-ink-muted">
          {RESET_COPY.returnToApp}
        </p>
      </section>
    );
  return (
    <section className="w-full max-w-[480px] rounded-card border border-line bg-surface p-24 shadow-sm">
      <h1 className="font-display text-2xl font-bold text-ink">
        {RESET_COPY.title}
      </h1>
      <p className="mt-8 text-md leading-relaxed text-ink-muted">
        {RESET_COPY.description}
      </p>
      {!state.ready ? (
        <p role="status" className="mt-20 text-ink-muted">
          {RESET_COPY.loading}
        </p>
      ) : !state.valid ? (
        <p
          role="alert"
          className="mt-20 rounded-control bg-surface-soft p-12 text-ink"
        >
          {RESET_COPY.invalid}
        </p>
      ) : (
        <form
          className="mt-24 flex flex-col gap-16"
          onSubmit={(event) => {
            event.preventDefault();
            void state.submit();
          }}
        >
          <label
            className="flex flex-col gap-8 font-semibold text-ink"
            htmlFor="new-password"
          >
            {RESET_COPY.password}
            <input
              id="new-password"
              name="newPassword"
              type={state.visible ? 'text' : 'password'}
              autoComplete="new-password"
              minLength={8}
              maxLength={32}
              required
              value={state.password}
              onChange={(event) => state.setPassword(event.target.value)}
              disabled={state.pending}
              className="min-h-44 rounded-control border border-line bg-surface px-12 font-normal outline-accent"
            />
          </label>
          <label
            className="flex flex-col gap-8 font-semibold text-ink"
            htmlFor="confirm-password"
          >
            {RESET_COPY.confirm}
            <input
              id="confirm-password"
              name="confirmPassword"
              type={state.visible ? 'text' : 'password'}
              autoComplete="new-password"
              minLength={8}
              maxLength={32}
              required
              value={state.confirm}
              onChange={(event) => state.setConfirm(event.target.value)}
              disabled={state.pending}
              className="min-h-44 rounded-control border border-line bg-surface px-12 font-normal outline-accent"
            />
          </label>
          <button
            type="button"
            className="self-start text-sm font-semibold text-accent"
            aria-pressed={state.visible}
            onClick={state.toggleVisible}
          >
            {state.visible ? RESET_COPY.hide : RESET_COPY.show}
          </button>
          <p className="text-sm leading-relaxed text-ink-muted">
            {RESET_COPY.helper}
          </p>
          {state.error && (
            <p role="alert" className="text-sm text-red-700">
              {state.error}
            </p>
          )}
          <button
            type="submit"
            disabled={state.pending}
            className="min-h-44 rounded-control bg-accent px-20 font-bold text-white hover:bg-accent-hover disabled:opacity-60"
          >
            {state.pending ? RESET_COPY.pending : RESET_COPY.submit}
          </button>
        </form>
      )}
    </section>
  );
}
