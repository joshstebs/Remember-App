import { default as app } from "vinext/server/fetch-handler";

interface Env {
  CRON_SECRET?: string;
  [key: string]: unknown;
}

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    return app.fetch(request, env, ctx);
  },

  scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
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
