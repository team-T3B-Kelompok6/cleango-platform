export interface UnitOfWorkPort<TScope> {
  run<TResult>(work: (scope: TScope) => Promise<TResult>): Promise<TResult>;
}