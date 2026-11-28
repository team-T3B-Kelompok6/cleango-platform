let previous = '';
export function poll(revision: string) {
  if (previous !== revision) router.refresh();
  previous = revision;
}
