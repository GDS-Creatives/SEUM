import { Request, Response, NextFunction } from 'express';
import * as agentService from '../services/agentService';
import * as agentPortalService from '../services/agentPortalService';
import { z } from 'zod';
import { agentPortalLoginSchema } from '../validators/agentPortal';
import { sendSuccess, sendPaginated } from '../utils/response';

const querySchema = z.object({
  search: z.string().optional(),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(100).default(50),
});

export async function listAgents(req: Request, res: Response, next: NextFunction) {
  try {
    const q = querySchema.parse(req.query);
    const result = await agentService.listAgents(req.user!.tenantId, q);
    return sendPaginated(res, result.data, result.meta.total, q.page, q.pageSize, 'Agents retrieved');
  } catch (err) {
    next(err);
  }
}

export async function provisionPortalLogin(req: Request, res: Response, next: NextFunction) {
  try {
    const input = agentPortalLoginSchema.parse(req.body);
    const result = await agentPortalService.provisionAgentLogin(
      req.user!.tenantId,
      req.params.id,
      input,
      {
        userId: req.user!.userId,
        ipAddress: req.ip || null,
        userAgent: req.headers['user-agent'] || null,
      },
    );
    return sendSuccess(
      res,
      result,
      result.created ? 'Agent portal login created' : 'Agent portal login reset',
      undefined,
      result.created ? 201 : 200,
    );
  } catch (err) {
    next(err);
  }
}
