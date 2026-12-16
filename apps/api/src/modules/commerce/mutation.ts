import type { RequestHandler, Request } from 'express';
import { z } from 'zod';
import { actor, id } from '../../middleware/alpha.js';
import { command, sandboxOnly, type CommandResult, type Tx } from '../../services/ledger.js';

export const empty = z.object({}).strict();
export function mutation<Schema extends z.ZodTypeAny>(operation: string, schema: Schema,
  action: (tx: Tx, key: string, userId: string, input: z.output<Schema>, resource: string, req: Request) => Promise<CommandResult>): RequestHandler {
  return async (req, res) => {
    sandboxOnly();
    const input = schema.parse(req.body ?? {});
    const resource = req.params.id === undefined ? '' : id.parse(req.params.id);
    const result = await command(actor(req), operation, req.get('Idempotency-Key'), { resource, input },
      (tx, key) => action(tx, key, actor(req), input, resource, req));
    res.status(result.status).json(result.body);
  };
}
