import "vitest";

declare module "vitest" {
  export interface ProvidedContext {
    adminUrl: string;
    apiUrl: string;
    workerUrl: string;
    redisUrl: string;
  }
}
