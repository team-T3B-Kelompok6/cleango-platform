import { logoutAction } from '@/lib/api/logoutAction';
import { DialogBody } from '@/components/ui/DialogBody';
import { DialogTrigger } from '@/components/ui/DialogTrigger';
import { Button } from '@/components/ui/Button';
import { LOGIN_COPY } from '../data/authConstants';

export function LoginHelp({ session }: { session: boolean }) {
  const { help } = LOGIN_COPY;

  return (
    <DialogTrigger
      label={help.trigger}
      title={help.title}
      className="min-h-36 rounded-[20px] border border-transparent bg-surface px-15 text-base text-ink-muted transition-colors hover:border-accent-ring hover:text-success"
    >
      <DialogBody>
        <ol className="list-decimal space-y-2 pl-5">
          {help.steps.map((step) => <li key={step}>{step}</li>)}
        </ol>
        <div className="mt-4 space-y-2">
          <p>Jika masih terkendala, hubungi CS CleanGo.</p>
          <p>
            <a className="text-success underline break-all" href={help.whatsappUrl}>
              WhatsApp {help.phone}
            </a>
            {' · '}
            <a className="text-success underline break-all" href={`mailto:${help.email}`}>
              {help.email}
            </a>
          </p>
        </div>
        {session && (
          <form action={logoutAction}>
            <Button variant="ghost" type="submit">
              {help.logout}
            </Button>
          </form>
        )}
      </DialogBody>
    </DialogTrigger>
  );
}
