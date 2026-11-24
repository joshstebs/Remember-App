import { default as app } from "vinext/server/fetch-handler";

interface Env {
  CRON_SECRET?: string;
  [key: string]: unknown;
}

interface WorkerContext {
  waitUntil(promise: Promise<unknown>): void;
}

interface ScheduledEvent {
  scheduledTime: number;
  cron: string;
}

export default {
  fetch(request: Request, env: Env, ctx: WorkerContext) {
    return app.fetch(request, env, ctx);
  },

  scheduled(_controller: ScheduledEvent, env: Env, ctx: WorkerContext) {
    const headers = new Headers();
    if (env.CRON_SECRET) headers.set("authorization", `Bearer ${env.CRON_SECRET}`);

    const request = new Request("https://remember.harbourandmain.com/api/push/check-due", { headers });
    ctx.waitUntil(
      app.fetch(request, env, ctx).then((response: Response) => {
        if (!response.ok) console.error(`Scheduled reminder check failed: ${response.status}`);
      }),
    );
  },
};
