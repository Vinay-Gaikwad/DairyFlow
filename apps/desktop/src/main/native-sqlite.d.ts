declare module 'better-sqlite3-multiple-ciphers' {
  export interface Statement {
    get(...parameters: unknown[]): unknown;
    all(...parameters: unknown[]): unknown[];
    run(...parameters: unknown[]): unknown;
  }

  export interface Database {
    pragma(source: string): unknown;
    prepare(source: string): Statement;
    exec(source: string): void;
    close(): void;
  }

  const Database: { new (path: string): Database };
  export default Database;
}
